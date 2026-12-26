//! axum routes for the http-web API.
//!
//! Endpoints:
//! - `POST /execute` — body is a `.http` source for a single request;
//!   runs it end to end (pre-request script, response handler, `>>` / `<>`)
//!   and returns the response plus the script's tests / logs / diagnostics
//!   as JSON (`http_core::run::single_run_to_wire`).
//! - `GET /sse/execute?src=<http-source>` — same as POST but streams the
//!   response via Server-Sent Events for live UI updates.
//! - `GET /openapi.json` — OpenAPI 3.1 spec.
//! - `GET /docs/` — Swagger UI.
//!
//! `{{var}}` placeholders are substituted with the caller's variable table
//! (the environment selected in the UI), passed as `X-Variables` on POST or
//! `vars` in the SSE query string — both `base64url(JSON object)`.
//!
//! Auth: if `AppState.auth_token` is `Some`, every route requires
//! `Authorization: Bearer <token>`.

use crate::error::{ApiError, ApiResult};
use crate::state::AppState;
use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::Router;
use base64::Engine as _;
use futures_util::stream::Stream;
use http_core::env::Environment;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::convert::Infallible;

/// Build the production axum router. The state is cloned cheaply into
/// each request handler.
///
/// `static_dir`（可选）— 同源托管 Web UI（构建产物 `dist/`）：API 路由保持
/// 优先，其余 GET 落到静态文件（SPA 用 hash 路由，只有 `/` 一个入口，
/// 未知路径返回 404）。`None` = 纯 API 服务（行为与旧版一致）。
pub fn router(state: AppState, static_dir: Option<&std::path::Path>) -> Router {
    let api = Router::new()
        .route("/healthz", get(healthz))
        .route("/execute", post(execute).get(execute_via_sse))
        .route("/sse/execute", get(execute_via_sse))
        .route("/openapi.json", get(openapi_json))
        .route("/docs/", get(swagger_ui))
        .route("/docs/{path}", get(swagger_ui))
        .with_state(state);
    match static_dir {
        Some(dir) => api.fallback_service(tower_http::services::ServeDir::new(dir)),
        None => api,
    }
}

/// `GET /healthz` — liveness probe. Does NOT require authentication so
/// Docker / orchestrator health checks can hit it without a token.
async fn healthz() -> axum::Json<serde_json::Value> {
    axum::Json(json!({ "status": "ok" }))
}

/// Authenticate the incoming request against `AppState.auth_token` (if set).
/// Returns the caller's headers on success; returns an `ApiError::Unauthorized`
/// if a token is required but not supplied or wrong.
fn require_auth(state: &AppState, headers: &HeaderMap) -> ApiResult<()> {
    let Some(expected) = &state.auth_token else {
        return Ok(());
    };
    let header = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .ok_or(ApiError::Unauthorized)?;
    let supplied = header.strip_prefix("Bearer ").unwrap_or(header);
    if supplied == expected.as_str() {
        Ok(())
    } else {
        Err(ApiError::Unauthorized)
    }
}

/// Decode the caller's variable table — the environment selected in the UI —
/// from `base64url(JSON object of string → string)`. The encoding keeps the
/// payload pure ASCII, so it is valid as an HTTP header and in a query string
/// even when values contain non-ASCII text. Without a table the environment
/// is empty and `{{var}}` placeholders stay verbatim.
fn env_from_encoded(vars: Option<&str>) -> ApiResult<Environment> {
    let mut env = Environment::new();
    let Some(encoded) = vars.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(env);
    };
    let decoded = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(encoded.trim_end_matches('='))
        .map_err(|e| ApiError::BadRequest(format!("invalid variables encoding: {e}")))?;
    let map: HashMap<String, String> = serde_json::from_slice(&decoded)
        .map_err(|e| ApiError::BadRequest(format!("invalid variables: {e}")))?;
    for (key, value) in map {
        env.set(key, value);
    }
    Ok(env)
}

/// Run the first request of a parsed `.http` source through the full
/// pipeline (`http_core::run`): file references, pre-request script, every
/// loop iteration, response handler, `>>` / `<>` output. Shared by
/// `POST /execute` and the SSE endpoint.
async fn run_first_request(
    state: &AppState,
    source: &str,
    env: &Environment,
) -> ApiResult<Vec<http_core::run::SingleRun>> {
    let file = http_core::parser::parse_file(source).map_err(ApiError::Dispatch)?;
    if file.requests.is_empty() {
        return Err(ApiError::BadRequest(
            "source contains no request".to_string(),
        ));
    }
    let runs = http_core::run::run_single(
        &file,
        None,
        env,
        state.base_dir.as_deref(),
        &state.dispatcher,
        Some(&state.globals),
    )
    .await
    .map_err(ApiError::Dispatch)?;
    if runs.is_empty() {
        return Err(ApiError::BadRequest(
            http_core::run::EXITED_BEFORE_SEND.to_string(),
        ));
    }
    Ok(runs)
}

/// `POST /execute` body: a `.http` source. We run the FIRST request in the
/// source — multi-request execution is a UI concern that uses the SSE
/// endpoint for streaming progress.
async fn execute(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: String,
) -> ApiResult<axum::Json<serde_json::Value>> {
    require_auth(&state, &headers)?;
    let env = env_from_encoded(headers.get("x-variables").and_then(|h| h.to_str().ok()))?;
    let runs = run_first_request(&state, &body, &env).await?;
    // Optional download directory for binary responses; defaults to
    // `.http-history` in the server CWD (see `response_to_wire`).
    let save_dir = headers
        .get("x-save-dir")
        .and_then(|h| h.to_str().ok())
        .map(std::path::Path::new);
    Ok(axum::Json(http_core::run::single_run_to_wire(
        &runs, save_dir,
    )))
}

#[derive(Deserialize)]
struct SseQuery {
    src: String,
    /// Optional download directory for binary responses.
    #[serde(default)]
    save_dir: Option<String>,
    /// Optional variable table (`base64url(JSON)`) — same payload as the
    /// `X-Variables` header on `POST /execute`.
    #[serde(default)]
    vars: Option<String>,
}

/// `json_data` only fails when serialization fails. The SSE stream element is
/// `Result<Event, Infallible>` — there is no way to surface an error — so a
/// serialization failure degrades to a plain-text error event instead of
/// panicking.
fn sse_json_event<T: serde::Serialize>(name: &'static str, payload: T) -> Event {
    Event::default()
        .event(name)
        .json_data(payload)
        .unwrap_or_else(|e| Event::default().event("error").data(e.to_string()))
}

/// `GET /sse/execute?src=<http-source>` — stream execution as SSE events.
/// Currently emits a single `done` event with the captured DispatchResponse
/// (no intermediate progress because http-core's dispatcher is synchronous
/// w.r.t. capturing — the body is read fully before returning). The SSE
/// transport still lets the UI show a progress indicator before the body
/// arrives.
async fn execute_via_sse(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<SseQuery>,
) -> ApiResult<Sse<impl Stream<Item = std::result::Result<Event, Infallible>>>> {
    require_auth(&state, &headers)?;
    let env = env_from_encoded(query.vars.as_deref())?;
    let src = query.src.clone();

    // Execute inside the stream so the SSE handler returns immediately
    // and pushes events as they happen. For now, a single `done` event
    // wraps the result JSON (the response plus the script's tests / logs
    // / diagnostics, and every loop iteration). A future revision can push
    // `preparing` / `dispatching` / `done` events when the dispatcher
    // learns to surface intermediate progress.
    let stream = async_stream::stream! {
        let save_dir = query.save_dir.as_deref().map(std::path::Path::new);
        match run_first_request(&state, &src, &env).await {
            Ok(runs) => {
                yield Ok(sse_json_event(
                    "done",
                    http_core::run::single_run_to_wire(&runs, save_dir),
                ));
            }
            Err(e) => {
                yield Ok(sse_json_event("error", serde_json::json!({ "error": e.to_string() })));
            }
        }
    };

    Ok(Sse::new(stream).keep_alive(KeepAlive::default()))
}

/// `GET /openapi.json` — serve the OpenAPI 3.1 spec.
async fn openapi_json(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<axum::Json<serde_json::Value>> {
    require_auth(&state, &headers)?;
    Ok(axum::Json(openapi_spec()))
}

/// `GET /docs/` — serve the Swagger UI at `/docs/`. The HTML is built
/// in-memory from the OpenAPI spec; no external assets needed.
async fn swagger_ui(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<impl IntoResponse> {
    require_auth(&state, &headers)?;
    let html = r#"<!DOCTYPE html>
<html>
  <head>
    <title>HTTP Client Pro — API</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css">
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      SwaggerUIBundle({ url: '/openapi.json', dom_id: '#swagger-ui' });
    </script>
  </body>
</html>"#;
    Ok((
        axum::http::StatusCode::OK,
        [(axum::http::header::CONTENT_TYPE, "text/html; charset=utf-8")],
        html,
    ))
}

/// Build the static OpenAPI 3.1 spec.
///
/// Spec generation is kept simple (a hand-written `serde_json::Value`)
/// rather than pulling in utoipa's derive machinery: the API surface
/// is tiny, the project already uses serde_json everywhere, and
/// hand-writing avoids compile-time coupling between types and utoipa.
pub fn openapi_spec() -> serde_json::Value {
    json!({
        "openapi": "3.1.0",
        "info": {
            "title": "HTTP Client Pro Web API",
            "version": "0.1.0",
            "description": "Execute HTTP Request in Editor format (.http) sources and stream responses."
        },
        "paths": {
            "/healthz": {
                "get": {
                    "summary": "Liveness probe",
                    "description": "Returns `{\"status\":\"ok\"}`. Does not require authentication.",
                    "responses": {
                        "200": {
                            "description": "Server is alive",
                            "content": {
                                "application/json": {
                                    "schema": {
                                        "type": "object",
                                        "properties": { "status": { "type": "string" } }
                                    }
                                }
                            }
                        }
                    }
                }
            },
            "/execute": {
                "post": {
                    "summary": "Execute a single .http request",
                    "description": "Body is a `.http` source for one request. It runs end to end: `< file` bodies, the pre-request script, JSONPath loop iterations, the response handler (`client.test` / `client.log` / assertion failures) and `>>` / `<>` outputs. Returns the response as JSON (`status`, `headers`, `body`, …) plus `header_list`, `request`, `script` (`tests` / `logs` / `diagnostics`), `files_written` and, for loops, `iterations`. `{{var}}` placeholders are substituted with the variables sent in the `X-Variables` header. `client.global` is shared by all requests sent to this server.",
                    "parameters": [
                        {
                            "name": "X-Variables",
                            "in": "header",
                            "required": false,
                            "description": "Variable table for `{{var}}` substitution: base64url(JSON object of string → string), no padding. Omit for an empty environment (placeholders stay verbatim).",
                            "schema": { "type": "string" }
                        },
                        {
                            "name": "X-Save-Dir",
                            "in": "header",
                            "required": false,
                            "description": "Directory where binary (download) responses are saved. Defaults to `.http-history` in the server CWD.",
                            "schema": { "type": "string" }
                        }
                    ],
                    "requestBody": {
                        "required": true,
                        "content": {
                            "text/plain": {
                                "schema": { "type": "string" }
                            }
                        }
                    },
                    "responses": {
                        "200": {
                            "description": "DispatchResponse",
                            "content": {
                                "application/json": {
                                    "schema": { "$ref": "#/components/schemas/DispatchResponse" }
                                }
                            }
                        },
                        "400": { "description": "Bad request — see error field" },
                        "401": { "description": "Unauthorized — missing/wrong bearer token" }
                    }
                }
            },
            "/sse/execute": {
                "get": {
                    "summary": "Execute a .http request via Server-Sent Events",
                    "parameters": [
                        {
                            "name": "src",
                            "in": "query",
                            "required": true,
                            "schema": { "type": "string" }
                        },
                        {
                            "name": "vars",
                            "in": "query",
                            "required": false,
                            "description": "Variable table for `{{var}}` substitution: base64url(JSON object of string → string), no padding — same payload as `X-Variables` on `POST /execute`.",
                            "schema": { "type": "string" }
                        }
                    ],
                    "responses": {
                        "200": {
                            "description": "text/event-stream of execution events",
                            "content": {
                                "text/event-stream": {}
                            }
                        },
                        "401": { "description": "Unauthorized — missing/wrong bearer token" }
                    }
                }
            },
            "/openapi.json": {
                "get": { "summary": "OpenAPI 3.1 spec" }
            },
            "/docs/": {
                "get": { "summary": "Swagger UI" }
            }
        },
        "components": {
            "schemas": {
                "DispatchResponse": {
                    "type": "object",
                    "properties": {
                        "status": { "type": "integer" },
                        "headers": { "type": "object" },
                        "body": { "type": "string" },
                        "elapsed_ms": { "type": "integer" },
                        "url": { "type": "string" },
                        "http_version": { "type": "string" },
                        "content_length": { "type": "integer" },
                        "binary": { "type": "boolean" },
                        "file_name": { "type": ["string", "null"] },
                        "saved_path": { "type": ["string", "null"] }
                    },
                    "required": ["status", "headers", "body", "elapsed_ms", "url", "http_version", "content_length", "binary"]
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;

    /// 与前端 `encodeVariables` 相同的编码：base64url(JSON)，无填充
    fn encode(vars: serde_json::Value) -> String {
        URL_SAFE_NO_PAD.encode(vars.to_string())
    }

    #[test]
    fn variables_build_the_substitution_environment() {
        let env = env_from_encoded(Some(&encode(json!({
            "host": "https://api.example.com",
            "token": "s3cret"
        }))))
        .unwrap();

        assert_eq!(
            http_core::env::substitute("{{host}}/x {{token}} {{missing}}", &env),
            "https://api.example.com/x s3cret {{missing}}"
        );
    }

    #[test]
    fn non_ascii_variable_values_survive_the_round_trip() {
        let env = env_from_encoded(Some(&encode(json!({ "name": "张三 🚀" })))).unwrap();
        assert_eq!(env.get("name").as_deref(), Some("张三 🚀"));
    }

    #[test]
    fn missing_or_empty_variables_yield_an_empty_environment() {
        for vars in [None, Some(""), Some("   ")] {
            let env = env_from_encoded(vars).unwrap();
            assert_eq!(http_core::env::substitute("{{host}}/x", &env), "{{host}}/x");
        }
    }

    #[test]
    fn malformed_variables_are_a_bad_request_not_a_500() {
        // 不是 base64url
        assert!(env_from_encoded(Some("not base64!!")).is_err());
        // 不是「字符串 → 字符串」的对象
        assert!(env_from_encoded(Some(&encode(json!([1, 2])))).is_err());
        assert!(env_from_encoded(Some(&encode(json!({ "k": 1 })))).is_err());
    }
}
