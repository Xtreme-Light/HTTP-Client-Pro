//! Single-request execution — spec chapter 4 ("Execution": preprocessing,
//! variable substitution, execution, response handler) for the hosts that run
//! one request at a time: the desktop app, the Web API and the MCP server.
//!
//! [`run_single`] does for one request what the file runner does for a whole
//! file: applies the file's `@name = value` variables, resolves `< file`
//! references against `base_dir`, runs the pre-request script, dispatches every
//! loop iteration, runs the response handler (`client.test` / `client.log` /
//! diagnostics), then writes the `>>` / `>>!` and `<>` targets. Without the
//! `js-handler` feature the script steps are skipped and everything else still
//! runs.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

#[cfg(not(feature = "js-handler"))]
use crate::dispatch::SendOptions;
use crate::dispatch::{
    response_to_wire, write_output_redirect, write_response_ref, DispatchResponse, Dispatcher,
};
use crate::env::{Environment, Layer, VarValue};
use crate::error::{CoreError, Diagnostic, ErrorKind, Result, Span};
#[cfg(not(feature = "js-handler"))]
use crate::execute::{prepare_with, DiskResolver};
use crate::model::{Request, RequestsFile};

/// Error text for the hosts when a pre-request script called `client.exit()`
/// and the request was therefore never sent.
pub const EXITED_BEFORE_SEND: &str =
    "request not sent: client.exit() was called in the pre-request script";

/// Outcome of one `client.test(name, fn)` call.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TestResult {
    pub name: String,
    pub passed: bool,
    /// Failure message (assertion text or exception message), if any.
    pub message: Option<String>,
}

/// A variable write requested by a script (`request.variables.set`). The
/// runner applies these to the [`Environment`] after the script finishes.
#[derive(Debug, Clone, PartialEq)]
pub struct VarWrite {
    pub layer: Layer,
    pub key: String,
    pub value: VarValue,
}

/// Request-side data exposed to scripts as the `request` object.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct RequestInfo {
    pub method: String,
    /// Fully substituted request URL.
    pub url: String,
    pub headers: Vec<(String, String)>,
    /// Substituted body text (`request.body.tryGetSubstituted()`); `None` when
    /// there is no body or substitution failed.
    pub body: Option<String>,
    /// 0-based loop iteration index (`request.iteration()`).
    pub iteration: usize,
    /// Values bound for the request's `{{$.path}}` templates, in order of
    /// appearance (`request.templateValue(i)`).
    pub template_values: Vec<serde_json::Value>,
}

/// One fully executed loop iteration of a request.
#[derive(Debug, Clone)]
pub struct SingleRun {
    /// 0-based loop iteration index (always 0 without a JSONPath loop).
    pub index: usize,
    pub response: DispatchResponse,
    /// The request as it went out — after the pre-request script's
    /// `request.variables.set` writes.
    pub request: RequestInfo,
    pub tests: Vec<TestResult>,
    /// `client.log(...)` lines.
    pub logs: Vec<String>,
    /// Script errors and assertion failures.
    pub diagnostics: Vec<Diagnostic>,
    /// Files written by `>>` / `>>!` and `<>`, in that order.
    pub files_written: Vec<PathBuf>,
    /// The response handler called `client.exit()`: no further iteration or
    /// request is meant to run.
    pub exit_requested: bool,
}

/// The `client.global` store of one editing session — a desktop app window, a
/// Web API server process, an MCP server process. A value set by one
/// request's script is visible to `{{var}}` and `client.global.get` in every
/// later request of that session.
///
/// Cheap to clone; every clone shares the same store.
#[derive(Debug, Default, Clone)]
pub struct GlobalStore(Arc<Mutex<HashMap<String, String>>>);

impl GlobalStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// A copy of the current values.
    pub fn snapshot(&self) -> HashMap<String, String> {
        lock(&self.0).clone()
    }

    /// Remove every value.
    pub fn clear(&self) {
        lock(&self.0).clear();
    }

    /// Apply what one run changed relative to the `before` it started from:
    /// keys it added or rewrote are stored, keys it removed are dropped.
    #[cfg(feature = "js-handler")]
    pub(crate) fn reconcile(
        &self,
        before: &HashMap<String, String>,
        after: &HashMap<String, String>,
    ) {
        let mut store = lock(&self.0);
        for key in before.keys().filter(|k| !after.contains_key(*k)) {
            store.remove(key);
        }
        store.extend(
            after
                .iter()
                .filter(|(k, v)| before.get(*k) != Some(*v))
                .map(|(k, v)| (k.clone(), v.clone())),
        );
    }
}

fn lock(
    store: &Arc<Mutex<HashMap<String, String>>>,
) -> std::sync::MutexGuard<'_, HashMap<String, String>> {
    store.lock().unwrap_or_else(|e| e.into_inner())
}

/// Pick the request [`run_single`] should execute: the first one, or the one
/// matching `selection` by `### name` or 1-based position.
pub fn select_request<'a>(requests: &'a [Request], selection: Option<&str>) -> Result<&'a Request> {
    let not_found = |what: &str| {
        CoreError::new(
            ErrorKind::Parse,
            Span::new(0, 0),
            format!("request not found: {what}"),
        )
    };
    match selection {
        None => requests
            .first()
            .ok_or_else(|| not_found("(the file has no request)")),
        Some(s) => {
            if let Some(req) = requests.iter().find(|r| r.name.as_deref() == Some(s)) {
                return Ok(req);
            }
            match s.parse::<usize>() {
                Ok(idx) if idx >= 1 && idx <= requests.len() => Ok(&requests[idx - 1]),
                _ => Err(not_found(s)),
            }
        }
    }
}

/// Execute one request of `file` end to end and return every loop iteration.
///
/// `selection` names the request (`### name` or 1-based position); `None`
/// takes the first. `base_dir` is where `< file`, `> file.js`, `>>` and `<>`
/// paths resolve — normally the `.http` file's directory; `None` uses the
/// process working directory. `globals`, when given, carries `client.global`
/// across runs.
pub async fn run_single(
    file: &RequestsFile,
    selection: Option<&str>,
    env: &Environment,
    base_dir: Option<&Path>,
    dispatcher: &Dispatcher,
    globals: Option<&GlobalStore>,
) -> Result<Vec<SingleRun>> {
    let req = select_request(&file.requests, selection)?;
    run_request(file, req, env, base_dir, dispatcher, globals).await
}

/// Like [`run_single`] for a request the caller has already chosen from
/// `file` (e.g. after checking it against a permission policy).
pub async fn run_request(
    file: &RequestsFile,
    req: &Request,
    env: &Environment,
    base_dir: Option<&Path>,
    dispatcher: &Dispatcher,
    globals: Option<&GlobalStore>,
) -> Result<Vec<SingleRun>> {
    let mut env = env.clone();
    for (name, value) in &file.variables {
        env.set_value(Layer::File, name.clone(), VarValue::Str(value.clone()));
    }

    #[cfg(feature = "js-handler")]
    {
        crate::runner::run_request_with_scripts(req, &env, base_dir, dispatcher, globals).await
    }
    #[cfg(not(feature = "js-handler"))]
    {
        let _ = globals;
        run_without_scripts(req, &env, base_dir, dispatcher).await
    }
}

#[cfg(not(feature = "js-handler"))]
async fn run_without_scripts(
    req: &Request,
    env: &Environment,
    base_dir: Option<&Path>,
    dispatcher: &Dispatcher,
) -> Result<Vec<SingleRun>> {
    let base_dir = base_dir.unwrap_or(Path::new("."));
    let mut work = env.clone();
    work.set_project_root(base_dir);
    let prepared = prepare_with(req, &work, &DiskResolver::new(base_dir))?;
    let info = request_info(&prepared, 0, Vec::new());
    let response = dispatcher
        .send_prepared_with(&prepared, &SendOptions::from_request(req))
        .await?;
    let files_written = persist_outputs(&response, req, &work, base_dir)?;
    Ok(vec![SingleRun {
        index: 0,
        response,
        request: info,
        tests: Vec::new(),
        logs: Vec::new(),
        diagnostics: Vec::new(),
        files_written,
        exit_requested: false,
    }])
}

/// Build the `request` object exposed to scripts from a prepared request.
pub(crate) fn request_info(
    prepared: &crate::execute::PreparedRequest,
    iteration: usize,
    template_values: Vec<serde_json::Value>,
) -> RequestInfo {
    RequestInfo {
        method: prepared.method.as_str().to_string(),
        url: prepared.url.clone(),
        headers: prepared
            .headers
            .iter()
            .map(|h| (h.name.clone(), h.value.clone()))
            .collect(),
        body: prepared
            .body
            .as_ref()
            .map(|b| String::from_utf8_lossy(b).into_owned()),
        iteration,
        template_values,
    }
}

/// Write the request's `>>` / `>>!` and `<>` targets; returns the files
/// written, in that order.
pub(crate) fn persist_outputs(
    response: &DispatchResponse,
    req: &Request,
    env: &Environment,
    base_dir: &Path,
) -> Result<Vec<PathBuf>> {
    let mut written = Vec::new();
    if let Some(redirect) = &req.output_redirect {
        written.push(write_output_redirect(
            response,
            redirect,
            env,
            Some(base_dir),
        )?);
    }
    if let Some(response_ref) = &req.response_ref {
        written.push(write_response_ref(response, response_ref, Some(base_dir))?);
    }
    Ok(written)
}

/// JSON for the desktop / Web / MCP hosts.
///
/// The top level is the *last* iteration in [`response_to_wire`] shape, plus:
/// - `header_list`: `[[name, value], …]` in wire order — unlike the `headers`
///   object it keeps repeated headers (`Set-Cookie`).
/// - `request`: what went out (`method`, `url`, `headers`, `body`).
/// - `script`: `{ tests, logs, diagnostics }` of the response handler.
/// - `files_written`: paths produced by `>>` / `>>!` / `<>`.
/// - `iterations`: the same shape for each earlier loop iteration, oldest
///   first (absent when the request did not loop).
pub fn single_run_to_wire(runs: &[SingleRun], save_dir: Option<&Path>) -> serde_json::Value {
    let wire_one = |run: &SingleRun| {
        let mut value = response_to_wire(&run.response, save_dir);
        // response_to_wire always returns an object; degrade instead of
        // panicking if that invariant is ever broken.
        let obj = match value.as_object_mut() {
            Some(obj) => obj,
            None => return value,
        };
        obj.insert(
            "header_list".into(),
            serde_json::json!(run.response.headers),
        );
        obj.insert(
            "request".into(),
            serde_json::to_value(&run.request).unwrap_or(serde_json::Value::Null),
        );
        obj.insert(
            "script".into(),
            serde_json::json!({
                "tests": run.tests,
                "logs": run.logs,
                "diagnostics": run.diagnostics.iter().map(|d| &d.message).collect::<Vec<_>>(),
            }),
        );
        obj.insert("files_written".into(), serde_json::json!(run.files_written));
        value
    };

    let (last, earlier) = match runs.split_last() {
        Some(split) => split,
        None => return serde_json::Value::Null,
    };
    let mut wire = wire_one(last);
    if !earlier.is_empty() {
        if let Some(obj) = wire.as_object_mut() {
            obj.insert(
                "iterations".into(),
                serde_json::Value::Array(earlier.iter().map(wire_one).collect()),
            );
        }
    }
    wire
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn select_request_by_nothing_name_and_index() {
        let file = crate::parser::parse_file("GET /a\n\n### login\nPOST /b\n").unwrap();
        assert_eq!(select_request(&file.requests, None).unwrap().name, None);
        assert_eq!(
            select_request(&file.requests, Some("login"))
                .unwrap()
                .line
                .method,
            crate::model::Method::Post
        );
        assert_eq!(
            select_request(&file.requests, Some("2"))
                .unwrap()
                .line
                .method,
            crate::model::Method::Post
        );
        assert!(select_request(&file.requests, Some("9")).is_err());
        assert!(select_request(&file.requests, Some("nope")).is_err());
    }

    #[cfg(feature = "js-handler")]
    #[test]
    fn global_store_reconciles_a_run() {
        let store = GlobalStore::new();
        let mut before = HashMap::new();
        before.insert("old".to_string(), "1".to_string());
        before.insert("kept".to_string(), "k".to_string());
        // an earlier run stored exactly `before`
        store.reconcile(&HashMap::new(), &before);
        assert_eq!(store.snapshot(), before);

        // the run removed `old`, changed nothing else, added `new`
        let mut after = HashMap::new();
        after.insert("kept".to_string(), "k".to_string());
        after.insert("new".to_string(), "2".to_string());
        store.reconcile(&before, &after);

        let mut expected = HashMap::new();
        expected.insert("kept".to_string(), "k".to_string());
        expected.insert("new".to_string(), "2".to_string());
        assert_eq!(store.snapshot(), expected);

        // clones share the store
        assert_eq!(store.clone().snapshot(), expected);
        store.clear();
        assert!(store.snapshot().is_empty());
    }

    #[test]
    fn wire_keeps_repeated_headers_and_earlier_iterations() {
        let response = |status: u16| DispatchResponse {
            status,
            headers: vec![
                ("Set-Cookie".to_string(), "a=1".to_string()),
                ("Set-Cookie".to_string(), "b=2".to_string()),
            ],
            body: Vec::new(),
            elapsed: std::time::Duration::default(),
            url: "http://example.com".to_string(),
            http_version: "HTTP/1.1".to_string(),
        };
        let run = |index: usize, status: u16| SingleRun {
            index,
            response: response(status),
            request: RequestInfo::default(),
            tests: vec![],
            logs: vec![],
            diagnostics: vec![],
            files_written: vec![],
            exit_requested: false,
        };

        let one = single_run_to_wire(&[run(0, 200)], None);
        assert_eq!(one["header_list"][0][0], "Set-Cookie");
        assert_eq!(one["header_list"][1][1], "b=2");
        assert!(one.get("iterations").is_none());

        let two = single_run_to_wire(&[run(0, 200), run(1, 201)], None);
        assert_eq!(two["status"], 201);
        assert_eq!(two["iterations"][0]["status"], 200);
        assert_eq!(single_run_to_wire(&[], None), serde_json::Value::Null);
    }
}
