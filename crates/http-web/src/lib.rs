//! http-web — axum REST + SSE Web backend for HTTP Request in Editor format
//! (plan §7 — Web/Docker end). Wraps `http-core`'s [`Dispatcher`] behind
//! an axum router exposing:
//!
//! - `POST /execute` — execute a `.http` request body, return JSON
//! - `GET /sse/execute?src=<http-source>` — stream execution events via SSE
//! - `GET /openapi.json` — OpenAPI 3.1 spec (utoipa)
//! - `GET /docs/` — Swagger UI
//!
//! Optional Bearer token auth (`with_token`) gates every API route when set
//! (static files stay reachable — the UI itself must load).
//!
//! `with_static_dir` — serve the built frontend on the same origin (Docker
//! 全量部署：API + Web UI 一个容器)，`HTTP_WEB_STATIC_DIR` 环境变量。

pub mod error;
pub mod routes;
pub mod state;

pub use error::{ApiError, ApiResult};
pub use routes::router;
pub use state::{AppState, Server, ServerBuilder};
