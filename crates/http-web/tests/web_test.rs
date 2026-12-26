//! http-web integration tests — TDD P5-1.
//!
//! Each test spins up a real `http-web` server bound to an ephemeral port,
//! plus (where relevant) an `httpmock` upstream server to dispatch against.
//! Tests cover the REST, SSE, OpenAPI, and auth layers end-to-end.

use http_web::Server;
use serde_json::Value;

/// Bind a server to an ephemeral port on localhost, returning the URL prefix.
async fn spawn(no_auth: bool) -> String {
    let server = if no_auth {
        Server::builder().build()
    } else {
        Server::builder()
            .with_token("secret-token".to_string())
            .build()
    };
    let addr = server
        .bind_ephemeral()
        .await
        .expect("bind ephemeral test server");
    format!("http://{addr}")
}

async fn spawn_no_auth() -> String {
    spawn(true).await
}

async fn spawn_auth() -> String {
    let server = Server::builder()
        .with_token("secret-token".to_string())
        .build();
    let addr = server
        .bind_ephemeral()
        .await
        .expect("bind ephemeral test server");
    format!("http://{addr}")
}

// --- P5-1: POST /execute returns DispatchResponse JSON ---

#[tokio::test]
async fn post_execute_returns_dispatch_response_json() {
    // Stand up a mock upstream the .http request will hit.
    let upstream = httpmock::MockServer::start();
    upstream.mock(|when, then| {
        when.method(httpmock::Method::GET).path("/api/get");
        then.status(200)
            .header("Content-Type", "text/plain")
            .body("hello");
    });

    let url = spawn_no_auth().await;
    let body = format!("GET {}\n", upstream.url("/api/get"));
    let client = reqwest::Client::new();
    let res = client
        .post(format!("{url}/execute"))
        .header("Content-Type", "text/plain")
        .body(body)
        .send()
        .await
        .expect("send");
    assert_eq!(res.status(), 200);
    let json: Value = res.json().await.expect("json");
    assert_eq!(json["status"], 200);
    assert_eq!(json["body"], "hello");
    assert_eq!(json["url"], upstream.url("/api/get"));
}

// --- P5-1: POST /execute captures HTTP errors as 4xx, not 500 ---

#[tokio::test]
async fn post_execute_returns_4xx_for_upstream_unreachable() {
    // Port 1 is reserved and will not bind. The short `@timeout` keeps the test
    // fast on hosts that black-hole loopback SYNs to closed ports instead of
    // refusing them (e.g. WSL2 mirrored networking with the firewall on).
    let url = spawn_no_auth().await;
    let client = reqwest::Client::new();
    let res = client
        .post(format!("{url}/execute"))
        .header("Content-Type", "text/plain")
        .body("# @timeout 1500\nGET http://127.0.0.1:1/api\n")
        .send()
        .await
        .expect("send");
    assert!(
        res.status().is_client_error(),
        "expected 4xx for unreachable upstream, got {}",
        res.status()
    );
    let json: Value = res.json().await.expect("json");
    // Refused connects report a connection error; black-holed ones time out.
    let err = json["error"].as_str().unwrap().to_lowercase();
    assert!(
        err.contains("connection") || err.contains("timed out"),
        "unexpected error: {err}"
    );
}

// --- UI variables are substituted server-side ---

#[tokio::test]
async fn post_execute_substitutes_variables_from_header() {
    use base64::Engine as _;

    let upstream = httpmock::MockServer::start();
    // 只有 host 与 token 都被正确替换，这次请求才会命中这个 mock
    upstream.mock(|when, then| {
        when.method(httpmock::Method::GET)
            .path("/api/get")
            .query_param("token", "s3cret");
        then.status(200).body("hello");
    });

    let url = spawn_no_auth().await;
    let vars = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(serde_json::json!({ "host": upstream.url(""), "token": "s3cret" }).to_string());
    let client = reqwest::Client::new();
    let res = client
        .post(format!("{url}/execute"))
        .header("Content-Type", "text/plain")
        .header("X-Variables", vars)
        .body("GET {{host}}/api/get?token={{token}}\n")
        .send()
        .await
        .expect("send");
    assert_eq!(res.status(), 200);
    let json: Value = res.json().await.expect("json");
    assert_eq!(json["status"], 200);
    assert_eq!(json["body"], "hello");
}

#[tokio::test]
async fn post_execute_rejects_malformed_variables_with_400() {
    let url = spawn_no_auth().await;
    let res = reqwest::Client::new()
        .post(format!("{url}/execute"))
        .header("Content-Type", "text/plain")
        .header("X-Variables", "%%%not-base64%%%")
        .body("GET http://127.0.0.1:1/api\n")
        .send()
        .await
        .expect("send");
    // 变量表非法是调用方的错 — 400 + 诊断，而不是把请求原样发出去
    assert_eq!(res.status(), 400);
    let json: Value = res.json().await.expect("json");
    assert!(json["error"].as_str().unwrap().contains("variables"));
}

// --- P5-1: OpenAPI spec is served ---

#[tokio::test]
async fn openapi_spec_served() {
    let url = spawn_no_auth().await;
    let res = reqwest::Client::new()
        .get(format!("{url}/openapi.json"))
        .send()
        .await
        .expect("send");
    assert_eq!(res.status(), 200);
    let spec: Value = res.json().await.expect("json");
    assert_eq!(spec["openapi"], "3.1.0");
    let paths = spec["paths"].as_object().expect("paths is object");
    assert!(paths.contains_key("/execute"), "spec lists /execute");
}

// --- P5-1: auth — missing token returns 401 ---

#[tokio::test]
async fn auth_missing_token_returns_401() {
    let url = spawn_auth().await;
    let res = reqwest::Client::new()
        .post(format!("{url}/execute"))
        .header("Content-Type", "text/plain")
        .body("GET http://example.com/\n")
        .send()
        .await
        .expect("send");
    assert_eq!(res.status(), 401);
}

// --- P5-1: auth — wrong token returns 401 ---

#[tokio::test]
async fn auth_wrong_token_returns_401() {
    let url = spawn_auth().await;
    let res = reqwest::Client::new()
        .post(format!("{url}/execute"))
        .header("Content-Type", "text/plain")
        .header("Authorization", "Bearer wrong-token")
        .body("GET http://example.com/\n")
        .send()
        .await
        .expect("send");
    assert_eq!(res.status(), 401);
}

// --- P5-1: auth — correct token passes ---

#[tokio::test]
async fn auth_correct_token_passes() {
    let upstream = httpmock::MockServer::start();
    upstream.mock(|when, then| {
        when.method(httpmock::Method::GET).path("/api");
        then.status(200).body("ok");
    });

    let url = spawn_auth().await;
    let body = format!("GET {}\n", upstream.url("/api"));
    let res = reqwest::Client::new()
        .post(format!("{url}/execute"))
        .header("Content-Type", "text/plain")
        .header("Authorization", "Bearer secret-token")
        .body(body)
        .send()
        .await
        .expect("send");
    assert_eq!(res.status(), 200);
    let json: Value = res.json().await.expect("json");
    assert_eq!(json["status"], 200);
}

// --- P5-1: GET /sse/execute streams events ---

#[tokio::test]
async fn sse_execute_streams_events() {
    let upstream = httpmock::MockServer::start();
    upstream.mock(|when, then| {
        when.method(httpmock::Method::GET).path("/api");
        then.status(200).body("ok");
    });

    let url = spawn_no_auth().await;
    let body = format!("GET {}\n", upstream.url("/api"));
    let res = reqwest::Client::new()
        .get(format!("{url}/sse/execute"))
        .query(&[("src", body.as_str())])
        .send()
        .await
        .expect("send");
    assert_eq!(res.status(), 200);
    assert_eq!(
        res.headers().get("content-type").unwrap(),
        "text/event-stream"
    );

    let text = res.text().await.expect("text");
    // SSE events are `event: <name>\ndata: <json>\n\n`. We expect at least
    // a final "done" event carrying the captured DispatchResponse.
    assert!(
        text.contains("event: done"),
        "expected done event, got: {text}"
    );
    assert!(
        text.contains("\"status\":200"),
        "done event carries status, got: {text}"
    );
}

// --- P5-4: GET /healthz returns ok without auth ---

#[tokio::test]
async fn healthz_returns_ok_without_auth() {
    // Server configured WITH a token — healthz must still respond 200.
    let url = spawn_auth().await;
    let res = reqwest::Client::new()
        .get(format!("{url}/healthz"))
        .send()
        .await
        .expect("send");
    assert_eq!(res.status(), 200);
    let json: Value = res.json().await.expect("json");
    assert_eq!(json["status"], "ok");
}

#[tokio::test]
async fn healthz_openapi_lists_healthz() {
    let url = spawn_no_auth().await;
    let res = reqwest::Client::new()
        .get(format!("{url}/openapi.json"))
        .send()
        .await
        .expect("send");
    assert_eq!(res.status(), 200);
    let spec: Value = res.json().await.expect("json");
    let paths = spec["paths"].as_object().expect("paths is object");
    assert!(paths.contains_key("/healthz"), "spec lists /healthz");
}

// --- scripts in requests (spec chapter 4 / 4.5) on the Web API ---

async fn post_source(url: &str, body: &str) -> (u16, Value) {
    let res = reqwest::Client::new()
        .post(format!("{url}/execute"))
        .header("Content-Type", "text/plain")
        .body(body.to_string())
        .send()
        .await
        .expect("send");
    let status = res.status().as_u16();
    (status, res.json().await.expect("json"))
}

#[tokio::test]
async fn post_execute_runs_the_response_handler() {
    let upstream = httpmock::MockServer::start();
    let m = upstream.mock(|when, then| {
        when.method(httpmock::Method::GET).path("/api/items");
        then.status(200)
            .header("Content-Type", "application/json")
            .header("Set-Cookie", "a=1")
            .header("Set-Cookie", "b=2")
            .body("{\"ok\":true}");
    });
    let url = spawn_no_auth().await;
    let body = format!(
        "GET {}\n\n> {{%\n  client.test(\"ok\", function() {{ client.assert(response.body.ok === true, \"not ok\") }});\n  client.log(\"hi from script\");\n%}}\n",
        upstream.url("/api/items")
    );

    let (status, json) = post_source(&url, &body).await;

    assert_eq!(status, 200);
    assert_eq!(json["script"]["tests"][0]["name"], "ok");
    assert_eq!(json["script"]["tests"][0]["passed"], true);
    assert_eq!(json["script"]["logs"][0], "hi from script");
    assert_eq!(json["script"]["diagnostics"], serde_json::json!([]));
    assert_eq!(json["request"]["method"], "GET");
    assert_eq!(json["request"]["url"], upstream.url("/api/items"));
    // 重复的响应头不再丢失
    let cookies: Vec<&str> = json["header_list"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|pair| pair[0] == "set-cookie")
        .map(|pair| pair[1].as_str().unwrap())
        .collect();
    assert_eq!(cookies, vec!["a=1", "b=2"]);
    m.assert_hits(1);
}

#[tokio::test]
async fn client_global_persists_between_requests_of_one_server() {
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
    let url = spawn_no_auth().await;
    let base = upstream.url("");

    let (status, _) = post_source(
        &url,
        &format!(
            "GET {base}/auth\n\n> {{% client.global.set(\"auth\", response.body.token); %}}\n"
        ),
    )
    .await;
    assert_eq!(status, 200);
    let (status, json) = post_source(
        &url,
        &format!("GET {base}/me\nAuthorization: Bearer {{{{auth}}}}\n"),
    )
    .await;

    assert_eq!(status, 200, "{json}");
    me.assert_hits(1);
}

#[tokio::test]
async fn file_refs_resolve_against_the_configured_base_dir() {
    let upstream = httpmock::MockServer::start();
    let m = upstream.mock(|when, then| {
        when.method(httpmock::Method::POST)
            .path("/api/add")
            .body("from-file");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("input.txt"), "from-file").unwrap();
    let server = http_web::Server::builder()
        .with_base_dir(tmp.path().to_path_buf())
        .build();
    let addr = server
        .bind_ephemeral()
        .await
        .expect("bind ephemeral test server");

    let (status, json) = post_source(
        &format!("http://{addr}"),
        &format!("POST {}\n\n< ./input.txt\n", upstream.url("/api/add")),
    )
    .await;

    assert_eq!(status, 200, "{json}");
    m.assert_hits(1);
}

#[tokio::test]
async fn pre_request_exit_is_reported_as_a_client_error() {
    let url = spawn_no_auth().await;

    let (status, json) =
        post_source(&url, "< {% client.exit() %}\nGET http://127.0.0.1:1/\n").await;

    assert_eq!(status, 400);
    assert!(
        json["error"].as_str().unwrap().contains("client.exit()"),
        "{json}"
    );
}

#[tokio::test]
async fn sse_done_event_carries_script_results() {
    let upstream = httpmock::MockServer::start();
    upstream.mock(|when, then| {
        when.method(httpmock::Method::GET).path("/api/items");
        then.status(200);
    });
    let url = spawn_no_auth().await;
    let src = format!(
        "GET {}\n\n> {{% client.log(\"via sse\"); %}}\n",
        upstream.url("/api/items")
    );
    let res = reqwest::Client::new()
        .get(format!("{url}/sse/execute"))
        .query(&[("src", src.as_str())])
        .send()
        .await
        .expect("send");
    let text = res.text().await.expect("sse body");

    assert!(text.contains("event: done"), "{text}");
    assert!(text.contains("via sse"), "{text}");
}

#[tokio::test]
async fn cookies_are_shared_by_the_requests_of_one_server() {
    // 与桌面端 / MCP 一致：一次会话里的请求共用一个 cookie 罐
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
    let url = spawn_no_auth().await;
    let base = upstream.url("");

    let (status, _) = post_source(&url, &format!("GET {base}/login\n")).await;
    assert_eq!(status, 200);
    let (status, json) = post_source(&url, &format!("GET {base}/me\n")).await;

    assert_eq!(status, 200, "{json}");
    me.assert_hits(1);
}

// --- 同源托管 Web UI：HTTP_WEB_STATIC_DIR（Docker 全量部署） ---

#[tokio::test]
async fn serves_the_web_ui_from_the_static_dir_with_api_routes_taking_precedence() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("index.html"), "<!doctype html><title>ui</title>").unwrap();
    std::fs::create_dir(dir.path().join("assets")).unwrap();
    std::fs::write(dir.path().join("assets/app.js"), "console.log(1)").unwrap();

    let server = Server::builder().with_static_dir(dir.path()).build();
    let addr = server.bind_ephemeral().await.unwrap();
    let base = format!("http://{addr}");

    // `/` → index.html
    let index = reqwest::get(format!("{base}/")).await.unwrap();
    assert!(index.status().is_success());
    assert_eq!(
        index.headers().get("content-type").unwrap().to_str().unwrap(),
        "text/html"
    );
    assert_eq!(index.text().await.unwrap(), "<!doctype html><title>ui</title>");

    // 资产文件按路径服务
    let js = reqwest::get(format!("{base}/assets/app.js")).await.unwrap();
    assert!(js.status().is_success());
    assert_eq!(js.text().await.unwrap(), "console.log(1)");

    // 未知路径 404（SPA 用 hash 路由，只有 `/` 一个入口）
    assert_eq!(reqwest::get(format!("{base}/nope")).await.unwrap().status(), 404);

    // API 路由优先于静态目录
    let openapi = reqwest::get(format!("{base}/openapi.json")).await.unwrap();
    assert!(openapi.status().is_success());
    assert!(openapi.text().await.unwrap().contains("openapi"));

    // 健康检查不受影响
    assert!(reqwest::get(format!("{base}/healthz")).await.unwrap().status().is_success());
}

#[tokio::test]
async fn without_a_static_dir_the_server_stays_api_only() {
    let server = Server::builder().build();
    let addr = server.bind_ephemeral().await.unwrap();
    // 根路径不再落静态文件：没有配置时纯 API 服务保持旧行为
    let res = reqwest::get(format!("http://{addr}/")).await.unwrap();
    assert_eq!(res.status(), 404);
}
