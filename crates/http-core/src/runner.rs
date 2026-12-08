//! Batch runner (plan §7.8 G23).
//!
//! Executes every [`Request`] in a parsed file in order, wiring together the
//! pieces landed in earlier phases:
//!
//! 1. pre-request script (`< {% … %}` / `< file.js`) → variable writes applied
//! 2. JSONPath loop expansion ([`expand_iterations`])
//! 3. per-iteration dispatch ([`Dispatcher::send_prepared_with`])
//! 4. response handler (`> {% … %}` / `> file.js`) → tests / diagnostics
//! 5. `>>` output redirect and `<>` response ref persistence
//!
//! A single [`HandlerRuntime`] is reused for the whole file so `client.global`
//! state persists across requests, mirroring the JetBrains HTTP Client session.
//! `client.exit()` stops the run early.

use crate::dispatch::{DispatchResponse, Dispatcher, SendOptions};
use crate::env::{Environment, Layer, VarValue};
use crate::error::{CoreError, Diagnostic, ErrorKind, Result, Span};
use crate::execute::{expand_iterations, prepare_with, DiskResolver, PreparedRequest};
use crate::handler::{HandlerInput, HandlerRuntime};
use crate::model::{HeaderField, Request, RequestsFile, ResponseHandler};
use crate::run::{persist_outputs, request_info, GlobalStore, RequestInfo, SingleRun, TestResult};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Options for a batch run. The base [`Environment`] (env-file values, project
/// root) is supplied separately so callers control env loading.
#[derive(Debug, Clone, Default)]
pub struct RunOptions {
    /// Base directory for `< file` / `> file` references and relative output
    /// paths. Defaults to the `.http` file's parent directory.
    pub base_dir: Option<PathBuf>,
    /// Run only the request with this `### name` (or 1-based position).
    /// `None` runs every request in the file.
    pub request: Option<String>,
}

/// Outcome of a single loop iteration (one dispatch + handler run).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct IterationReport {
    pub index: usize,
    pub url: String,
    pub status: u16,
    pub elapsed_ms: u64,
    pub tests: Vec<TestResult>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub diagnostics: Vec<Diagnostic>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub logs: Vec<String>,
}

/// Outcome of one request (all its iterations).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RequestReport {
    pub name: Option<String>,
    pub iterations: Vec<IterationReport>,
}

/// Aggregate outcome of a whole file run.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct FileReport {
    pub requests: Vec<RequestReport>,
    pub tests_passed: usize,
    pub tests_failed: usize,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub logs: Vec<String>,
}

impl FileReport {
    /// `true` when every `client.test` assertion passed (and none failed).
    pub fn ok(&self) -> bool {
        self.tests_failed == 0
    }
}

/// Read, parse and run a `.http` file with a default [`Dispatcher`].
pub async fn run_file(path: &Path, env: Environment, opts: &RunOptions) -> Result<FileReport> {
    run_file_with(path, env, opts, &Dispatcher::new()).await
}

/// Like [`run_file`] but with a caller-supplied dispatcher (e.g. one wrapping a
/// mock-server client for offline tests).
pub async fn run_file_with(
    path: &Path,
    env: Environment,
    opts: &RunOptions,
    dispatcher: &Dispatcher,
) -> Result<FileReport> {
    let src = std::fs::read_to_string(path).map_err(|e| {
        CoreError::new(
            ErrorKind::Io,
            Span::new(0, 0),
            format!("failed to read `{}`: {e}", path.display()),
        )
    })?;
    let file = crate::parser::parse_file(&src)?;
    let base_dir = opts
        .base_dir
        .clone()
        .or_else(|| path.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."));
    run_parsed(&file, env, &base_dir, opts.request.as_deref(), dispatcher).await
}

/// Run an already-parsed file. `base_env` carries env-file values; the runner
/// clones it per request and overlays the file's `@name = value` variables,
/// script globals set by earlier requests, and per-iteration bindings.
pub async fn run_parsed(
    file: &RequestsFile,
    base_env: Environment,
    base_dir: &Path,
    request_filter: Option<&str>,
    dispatcher: &Dispatcher,
) -> Result<FileReport> {
    let mut runtime = HandlerRuntime::new();
    let mut report = FileReport::default();

    for req in select_requests(&file.requests, request_filter) {
        // Fresh working env per request. The Request layer starts empty.
        let mut work = base_env.clone();
        work.set_project_root(base_dir);
        for (name, value) in &file.variables {
            work.set_value(Layer::File, name.clone(), VarValue::Str(value.clone()));
        }
        overlay_globals(&runtime, &mut work);

        let mut req_report = RequestReport {
            name: req.name.clone(),
            iterations: Vec::new(),
        };
        let flow = execute_request(
            req,
            &mut work,
            &mut runtime,
            base_dir,
            dispatcher,
            &mut |run| {
                for t in &run.tests {
                    if t.passed {
                        report.tests_passed += 1;
                    } else {
                        report.tests_failed += 1;
                    }
                }
                report.logs.extend(run.logs.iter().cloned());
                req_report.iterations.push(IterationReport {
                    index: run.index,
                    url: run.response.url.clone(),
                    status: run.response.status,
                    elapsed_ms: run.response.elapsed.as_millis() as u64,
                    tests: run.tests,
                    diagnostics: run.diagnostics,
                    logs: run.logs,
                });
                Ok(())
            },
        )
        .await?;
        report.requests.push(req_report);
        if flow.exit {
            break;
        }
    }

    Ok(report)
}

/// Pick the requests to run: all of them, or the one matching `filter` by name
/// or 1-based position. An unmatched filter yields an empty selection.
fn select_requests<'a>(all: &'a [Request], filter: Option<&str>) -> Vec<&'a Request> {
    match filter {
        None => all.iter().collect(),
        Some(_) => crate::run::select_request(all, filter)
            .into_iter()
            .collect(),
    }
}

/// What the scripts of one request decided about the rest of the run.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct RequestFlow {
    /// A pre-request script called `client.exit()`: nothing was sent.
    pub pre_request_exit: bool,
    /// `client.exit()` was called — no later iteration or request should run.
    pub exit: bool,
}

/// Run every loop iteration of `req`, handing each finished iteration to
/// `sink` as soon as its response handler has run. `work` is this request's
/// working environment; the scripts' `request.variables.set` writes land in
/// it, so `{{var}}` in the request resolves to them.
///
/// Shared by the whole-file runner and by single-request execution
/// ([`crate::run`]), so both run scripts exactly the same way.
pub(crate) async fn execute_request(
    req: &Request,
    work: &mut Environment,
    runtime: &mut HandlerRuntime,
    base_dir: &Path,
    dispatcher: &Dispatcher,
    sink: &mut (dyn FnMut(SingleRun) -> Result<()> + Send),
) -> Result<RequestFlow> {
    let resolver = DiskResolver::new(base_dir);

    // Initial prepare so the pre-request script sees a populated `request`.
    let mut prepared0 = prepare_with(req, work, &resolver)?;
    apply_global_headers(runtime, &mut prepared0);
    let info0 = request_info(&prepared0, 0, Vec::new());

    if let Some(prs) = &req.pre_request_script {
        run_handler(runtime, prs, None, &info0, work, base_dir)?;
        apply_writes(runtime, work);
        overlay_globals(runtime, work);
        // `client.exit()` before dispatch means "do not send this one" — and,
        // as with a response handler, nothing after it runs either.
        if runtime.exit_requested() {
            return Ok(RequestFlow {
                pre_request_exit: true,
                exit: true,
            });
        }
    }

    let iterations = expand_iterations(req, work);
    let mut exit = false;
    for it in iterations {
        // Bind this iteration's JSONPath template values into the Request
        // layer so `{{$.clients..id}}` substitutes to the bound value.
        for (key, value) in &it.bindings {
            work.set_value(Layer::Request, key.clone(), value.clone());
        }
        let mut prepared = prepare_with(req, work, &resolver)?;
        // Headers registered by this request's pre-request script, by an
        // earlier iteration's handler, or by an earlier request of the file.
        apply_global_headers(runtime, &mut prepared);
        let info = request_info(&prepared, it.index, it.template_values.clone());

        let opts = SendOptions::from_request(req);
        let resp = dispatcher.send_prepared_with(&prepared, &opts).await?;

        if let Some(rh) = &req.response_handler {
            run_handler(runtime, rh, Some(&resp), &info, work, base_dir)?;
        }

        let tests = runtime.take_tests();
        let diagnostics = runtime.take_diagnostics();
        let logs = runtime.take_logs();
        apply_writes(runtime, work);
        let files_written = persist_outputs(&resp, req, work, base_dir)?;
        exit = runtime.exit_requested();

        sink(SingleRun {
            index: it.index,
            response: resp,
            request: info,
            tests,
            logs,
            diagnostics,
            files_written,
            exit_requested: exit,
        })?;
        if exit {
            break;
        }
    }

    Ok(RequestFlow {
        pre_request_exit: false,
        exit,
    })
}

/// Run one request with its scripts on behalf of [`crate::run::run_request`].
///
/// `globals` is the session's `client.global` store: its values are visible to
/// this request, and what the scripts changed is written back afterwards.
pub(crate) async fn run_request_with_scripts(
    req: &Request,
    env: &Environment,
    base_dir: Option<&Path>,
    dispatcher: &Dispatcher,
    globals: Option<&GlobalStore>,
) -> Result<Vec<SingleRun>> {
    let base_dir = base_dir.unwrap_or(Path::new("."));
    let mut runtime = HandlerRuntime::new();
    let before = globals.map(GlobalStore::snapshot).unwrap_or_default();
    runtime.set_globals(before.clone());

    let mut work = env.clone();
    work.set_project_root(base_dir);
    overlay_globals(&runtime, &mut work);

    let mut runs = Vec::new();
    execute_request(
        req,
        &mut work,
        &mut runtime,
        base_dir,
        dispatcher,
        &mut |run| {
            runs.push(run);
            Ok(())
        },
    )
    .await?;

    if let Some(store) = globals {
        store.reconcile(&before, &runtime.globals());
    }
    Ok(runs)
}

/// Mirror the handler runtime's `client.global.*` store into `env`'s Global
/// layer so later requests can substitute `{{key}}` references to them.
fn overlay_globals(runtime: &HandlerRuntime, env: &mut Environment) {
    for (k, v) in runtime.globals() {
        env.set_value(Layer::Global, k, VarValue::Str(v));
    }
}

/// Add the headers registered through `client.global.headers.set(...)` to a
/// prepared request. A header the request declares itself wins over the global
/// one of the same name.
fn apply_global_headers(runtime: &HandlerRuntime, prepared: &mut PreparedRequest) {
    for (name, value) in runtime.global_headers() {
        if !prepared
            .headers
            .iter()
            .any(|h| h.name.eq_ignore_ascii_case(&name))
        {
            prepared.headers.push(HeaderField { name, value });
        }
    }
}

/// Apply the variable writes a script requested (`request.variables.set`).
fn apply_writes(runtime: &mut HandlerRuntime, env: &mut Environment) {
    for w in runtime.take_var_writes() {
        env.set_value(w.layer, w.key, w.value);
    }
}

/// Run an inline or file-referenced handler script. `response` is `None` for
/// pre-request scripts. File refs resolve against `base_dir`; imports inside a
/// file handler resolve against the script's own directory.
fn run_handler(
    runtime: &mut HandlerRuntime,
    handler: &ResponseHandler,
    response: Option<&DispatchResponse>,
    info: &RequestInfo,
    env: &Environment,
    base_dir: &Path,
) -> Result<()> {
    match handler {
        ResponseHandler::Inline { script } => runtime.run_with(
            script,
            HandlerInput {
                response,
                request: info,
                env,
                base_dir: Some(base_dir),
            },
        ),
        ResponseHandler::FileRef { path } => {
            let resolved = resolve_path(base_dir, path);
            let script = std::fs::read_to_string(&resolved).map_err(|e| {
                CoreError::new(
                    ErrorKind::Io,
                    Span::new(0, 0),
                    format!("failed to read handler `{}`: {e}", resolved.display()),
                )
            })?;
            let script_dir = resolved
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| base_dir.to_path_buf());
            runtime.run_with(
                &script,
                HandlerInput {
                    response,
                    request: info,
                    env,
                    base_dir: Some(&script_dir),
                },
            )
        }
    }
}

/// Resolve a possibly-relative path against `base_dir`.
fn resolve_path(base_dir: &Path, path: &str) -> PathBuf {
    let p = PathBuf::from(path);
    if p.is_absolute() {
        p
    } else {
        base_dir.join(p)
    }
}
