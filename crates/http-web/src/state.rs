//! Server state and the public [`Server`] entrypoint.

use crate::router;
use http_core::dispatch::Dispatcher;
use http_core::run::GlobalStore;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

/// Shared application state available to every axum handler via
/// [`axum::extract::State`]. Cloning is cheap — the inner `Dispatcher`
/// is wrapped in an `Arc` (it already wraps a `reqwest::Client`, which
/// itself is cheap to clone).
#[derive(Clone)]
pub struct AppState {
    /// HTTP dispatcher (reqwest-backed). One is shared by all requests —
    /// reqwest manages its own connection pool internally.
    pub dispatcher: Arc<Dispatcher>,
    /// Optional bearer token. When `Some`, every request must carry
    /// `Authorization: Bearer <token>` (case-sensitive). When `None`,
    /// no auth is enforced.
    pub auth_token: Option<String>,
    /// Directory that `< file` bodies, `> file.js` handlers and the `>>` /
    /// `<>` output paths are relative to. `None` = the server's working
    /// directory.
    pub base_dir: Option<PathBuf>,
    /// This server's `client.global` store. It is shared by every
    /// `/execute` and `/sse/execute` call, so a login handler's
    /// `client.global.set` feeds the requests that follow it.
    pub globals: GlobalStore,
}

impl AppState {
    pub fn new(dispatcher: Dispatcher, auth_token: Option<String>) -> Self {
        Self {
            dispatcher: Arc::new(dispatcher),
            auth_token,
            base_dir: None,
            globals: GlobalStore::new(),
        }
    }
}

/// Builder for an [`AppState`] + the configured axum router.
///
/// ```
/// # use http_web::Server;
/// # async fn demo() {
/// let server = Server::builder()
///     .with_token("s3cret".to_string())
///     .build();
/// # }
/// ```
pub struct ServerBuilder {
    dispatcher: Dispatcher,
    auth_token: Option<String>,
    base_dir: Option<PathBuf>,
    static_dir: Option<PathBuf>,
}

impl Default for ServerBuilder {
    fn default() -> Self {
        Self::new()
    }
}

impl ServerBuilder {
    pub fn new() -> Self {
        Self {
            dispatcher: Dispatcher::new(),
            auth_token: None,
            base_dir: None,
            static_dir: None,
        }
    }

    /// Resolve `< file`, `> file.js`, `>>` and `<>` paths against `dir`
    /// instead of the server's working directory.
    pub fn with_base_dir(mut self, dir: impl Into<PathBuf>) -> Self {
        self.base_dir = Some(dir.into());
        self
    }

    /// Use a pre-configured dispatcher (custom TLS / timeout / proxy).
    pub fn with_dispatcher(mut self, d: Dispatcher) -> Self {
        self.dispatcher = d;
        self
    }

    /// Serve the Web UI (the built frontend `dist/`) from `dir` on the same
    /// origin as the API: `/` and asset paths fall through to static files,
    /// every API route keeps precedence. Unset (the default) = API-only
    /// server (Swagger UI still available).
    pub fn with_static_dir(mut self, dir: impl Into<PathBuf>) -> Self {
        self.static_dir = Some(dir.into());
        self
    }

    /// Require `Authorization: Bearer <token>` on every route.
    pub fn with_token(mut self, token: String) -> Self {
        self.auth_token = Some(token);
        self
    }

    pub fn build(self) -> Server {
        let state = AppState {
            dispatcher: Arc::new(self.dispatcher),
            auth_token: self.auth_token,
            base_dir: self.base_dir,
            globals: GlobalStore::new(),
        };
        let app = router(state, self.static_dir.as_deref());
        Server { app }
    }
}

/// A ready-to-serve axum app plus the original builder config.
///
/// Use [`Server::bind_ephemeral`] in tests to grab a random port.
pub struct Server {
    pub app: axum::Router,
}

impl Server {
    /// Convenience constructor — equivalent to `ServerBuilder::new().build()`.
    pub fn builder() -> ServerBuilder {
        ServerBuilder::new()
    }

    /// Bind to an ephemeral localhost port and return the bound address.
    /// Caller is responsible for spawning the server task; tests typically
    /// spawn `tokio::spawn(async move { serve().await })` immediately.
    pub async fn bind_ephemeral(&self) -> std::io::Result<SocketAddr> {
        use tokio::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let app = self.app.clone();
        tokio::spawn(async move {
            // A dead accept loop is reported, not panicked: this helper is
            // also part of the library surface.
            if let Err(e) = axum::serve(listener, app).await {
                tracing::error!("ephemeral server failed: {e}");
            }
        });
        Ok(addr)
    }

    /// Bind to a specific address (e.g. `0.0.0.0:8080`) and serve
    /// forever. Intended for the production binary (Docker / direct
    /// invocation). Logs go to stderr.
    pub async fn serve_addr(self, addr: &str) -> std::io::Result<()> {
        use tokio::net::TcpListener;
        let listener = TcpListener::bind(addr).await?;
        tracing::info!("http-web listening on {addr}");
        axum::serve(listener, self.app).await
    }
}
