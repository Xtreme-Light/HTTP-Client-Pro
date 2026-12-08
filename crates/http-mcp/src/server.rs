//! rmcp server wiring: wraps the tool handlers in `#[tool]`-annotated
//! methods and runs them over stdio transport.
//!
//! The server holds a [`PermissionTier`] (configured at startup) and a
//! working directory for `< file` references. The `list_requests` tool is
//! always available; `run_request` is gated by the tier.

use rmcp::handler::server::wrapper::Parameters;
use rmcp::schemars;
use rmcp::tool;
use rmcp::tool_handler;
use rmcp::tool_router;
use rmcp::transport::stdio;
use rmcp::ServerHandler;
use rmcp::ServiceExt;

use http_core::env::Environment;

use crate::permissions::PermissionTier;
use crate::tools::{self, ToolError};

/// Parameters for the `list_requests` tool.
#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct ListRequestsParams {
    /// The `.http` source text to parse.
    #[serde(rename = "source")]
    pub source: String,
}

/// Parameters for the `run_request` tool.
#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct RunRequestParams {
    /// The `.http` source text to parse.
    #[serde(rename = "source")]
    pub source: String,
    /// Optional request name (matching `### name`) or 1-based index. If
    /// omitted, the first request is used.
    #[serde(rename = "request", default)]
    pub request: Option<String>,
    /// Optional environment variables as `{"name":"value"}` pairs. These
    /// are applied for `{{var}}` substitution in the request.
    #[serde(rename = "env", default)]
    pub env: std::collections::BTreeMap<String, String>,
}

/// The MCP server. Holds configuration that applies to all tool calls.
#[derive(Clone)]
pub struct HttpMcpServer {
    tier: PermissionTier,
    /// This server's `client.global` store — a login handler's
    /// `client.global.set` feeds the requests run afterwards.
    globals: http_core::run::GlobalStore,
    /// One dispatcher for every call, so the requests of this server share
    /// a cookie jar (a login response's `Set-Cookie` reaches the next call).
    dispatcher: http_core::dispatch::Dispatcher,
}

impl HttpMcpServer {
    pub fn new(tier: PermissionTier) -> Self {
        Self {
            tier,
            globals: http_core::run::GlobalStore::new(),
            dispatcher: http_core::dispatch::Dispatcher::new(),
        }
    }
}

#[tool_router]
impl HttpMcpServer {
    #[tool(
        description = "List all HTTP requests defined in a .http file source. Returns each request's index, name, method, and target. Does not execute any request."
    )]
    fn list_requests(
        &self,
        Parameters(ListRequestsParams { source }): Parameters<ListRequestsParams>,
    ) -> Result<String, rmcp::model::ErrorData> {
        let list = tools::list_requests(&source).map_err(tool_err_to_mcp)?;
        Ok(serde_json::to_string_pretty(&list).unwrap_or_else(|e| format!("error: {e}")))
    }

    #[tool(
        description = "Execute a single HTTP request from a .http file source. The request is selected by name (matching the ### separator comment) or 1-based index. Environment variables for {{var}} substitution can be provided. Runs the request's pre-request and response handler scripts and every loop iteration. Returns, for each iteration, the response status, headers, body and elapsed time, followed by the handler's tests, logs and errors. client.global values set by a handler are visible to later run_request calls."
    )]
    async fn run_request(
        &self,
        Parameters(RunRequestParams {
            source,
            request,
            env,
        }): Parameters<RunRequestParams>,
    ) -> Result<String, rmcp::model::ErrorData> {
        // `#[tool]` accepts `async fn` (the macro boxes the body into a future),
        // so the request runs on rmcp's own runtime. Spawning a second runtime
        // here panics: tool handlers are already polled inside a runtime.
        let tier = self.tier;
        let mut env_obj = Environment::new();
        for (k, v) in env {
            env_obj.set(k, v);
        }
        // The full pipeline: pre-request script, every loop iteration, the
        // response handler and the `>>` / `<>` outputs — not a bare send.
        let runs = tools::run_request_with_session(
            &source,
            request.as_deref(),
            tier,
            &env_obj,
            None,
            Some(&self.globals),
            &self.dispatcher,
        )
        .await
        .map_err(tool_err_to_mcp)?;
        // Format as a human-readable string (MCP text content).
        Ok(tools::format_runs(&runs))
    }
}

#[tool_handler(
    name = "http-client-pro",
    version = "0.1.0",
    instructions = "HTTP Client Pro MCP server. Provides tools to list and execute HTTP requests defined in .http (HTTP Request in Editor) format files."
)]
impl ServerHandler for HttpMcpServer {}

/// Run the MCP server over stdio. Blocks until the client disconnects.
pub async fn serve_stdio(tier: PermissionTier) -> anyhow::Result<()> {
    let server = HttpMcpServer::new(tier);
    let service = server.serve(stdio()).await?;
    service.waiting().await?;
    Ok(())
}

fn tool_err_to_mcp(e: ToolError) -> rmcp::model::ErrorData {
    rmcp::model::ErrorData::internal_error(e.to_string(), None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get_params(source: String) -> Parameters<RunRequestParams> {
        Parameters(RunRequestParams {
            source,
            request: None,
            env: Default::default(),
        })
    }

    #[test]
    fn list_requests_tool_returns_text() {
        let server = HttpMcpServer::new(PermissionTier::ReadOnly);
        let out = server
            .list_requests(Parameters(ListRequestsParams {
                source: "### login\nPOST /auth\n".to_string(),
            }))
            .unwrap();
        assert!(out.contains("\"name\": \"login\""), "{out}");
    }

    #[tokio::test]
    async fn run_request_tool_runs_inside_the_server_runtime() {
        // 回归：工具处理器本身跑在 rmcp 的 tokio 运行时里，旧实现在这里再
        // `Runtime::new()` + `block_on`，直接 panic（不能在运行时里再启动运行时）。
        let upstream = httpmock::MockServer::start();
        let m = upstream.mock(|when, then| {
            when.method(httpmock::Method::GET).path("/api/items");
            then.status(200).body("[]");
        });
        let server = HttpMcpServer::new(PermissionTier::SafeWrite);
        let out = server
            .run_request(get_params(format!("GET {}\n", upstream.url("/api/items"))))
            .await
            .unwrap();
        assert!(out.contains("Status: 200"), "{out}");
        m.assert_hits(1);
    }

    fn params(
        source: String,
        env: std::collections::BTreeMap<String, String>,
    ) -> Parameters<RunRequestParams> {
        Parameters(RunRequestParams {
            source,
            request: None,
            env,
        })
    }

    #[tokio::test]
    async fn run_request_tool_reports_handler_tests_logs_and_errors() {
        // 回归：以前这里只调 Dispatcher::send，响应处理脚本根本不执行
        let upstream = httpmock::MockServer::start();
        upstream.mock(|when, then| {
            when.method(httpmock::Method::GET).path("/api/items");
            then.status(200)
                .header("Content-Type", "application/json")
                .body("{\"ok\":true}");
        });
        let server = HttpMcpServer::new(PermissionTier::SafeWrite);
        let out = server
            .run_request(params(
                format!(
                    "GET {}\n\n> {{%\n  client.test(\"is ok\", function() {{ client.assert(response.body.ok === true) }});\n  client.test(\"always fails\", function() {{ client.assert(false, \"boom\") }});\n  client.log(\"hi from handler\");\n%}}\n",
                    upstream.url("/api/items")
                ),
                Default::default(),
            ))
            .await
            .unwrap();

        assert!(out.contains("Status: 200"), "{out}");
        assert!(out.contains("Tests:"), "{out}");
        assert!(out.contains("PASS is ok"), "{out}");
        assert!(out.contains("FAIL always fails: boom"), "{out}");
        assert!(out.contains("hi from handler"), "{out}");
    }

    #[tokio::test]
    async fn cookies_are_shared_by_the_calls_of_one_server() {
        // 回归：以前每次调用都新建 Dispatcher，登录拿到的会话 cookie 不会带到下一个请求
        let upstream = httpmock::MockServer::start();
        upstream.mock(|when, then| {
            when.method(httpmock::Method::GET).path("/login");
            then.status(200).header("Set-Cookie", "session=abc; Path=/");
        });
        let me = upstream.mock(|when, then| {
            when.method(httpmock::Method::GET)
                .path("/me")
                .header("Cookie", "session=abc");
            then.status(200);
        });
        let server = HttpMcpServer::new(PermissionTier::SafeWrite);
        let base = upstream.url("");
        let out = server
            .run_request(params(format!("GET {base}/login\n"), Default::default()))
            .await
            .unwrap();
        assert!(out.contains("Status: 200"), "{out}");

        let out = server
            .run_request(params(format!("GET {base}/me\n"), Default::default()))
            .await
            .unwrap();

        assert!(out.contains("Status: 200"), "{out}");
        me.assert_hits(1);
    }

    #[tokio::test]
    async fn client_global_is_shared_by_the_calls_of_one_server() {
        let upstream = httpmock::MockServer::start();
        upstream.mock(|when, then| {
            when.method(httpmock::Method::GET).path("/auth");
            then.status(200)
                .header("Content-Type", "application/json")
                .body("{\"token\":\"abc123\"}");
        });
        let me = upstream.mock(|when, then| {
            when.method(httpmock::Method::GET)
                .path("/me")
                .header("Authorization", "Bearer abc123");
            then.status(200);
        });
        let server = HttpMcpServer::new(PermissionTier::SafeWrite);
        let base = upstream.url("");
        server
            .run_request(params(
                format!("GET {base}/auth\n\n> {{% client.global.set(\"auth\", response.body.token); %}}\n"),
                Default::default(),
            ))
            .await
            .unwrap();
        let out = server
            .run_request(params(
                format!("GET {base}/me\nAuthorization: Bearer {{{{auth}}}}\n"),
                Default::default(),
            ))
            .await
            .unwrap();

        assert!(out.contains("Status: 200"), "{out}");
        me.assert_hits(1);
    }
}
