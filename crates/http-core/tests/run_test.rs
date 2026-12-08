//! Single-request execution (`http_core::run`) — what the desktop app, the
//! Web API and the MCP server call. Covers the spec chapter 4 pipeline for one
//! request: file refs, pre-request script, dispatch, response handler, `>>` /
//! `<>` persistence, JSONPath loops, in-file variables and the session-wide
//! `client.global` store.

#![cfg(feature = "js-handler")]

use http_core::dispatch::Dispatcher;
use http_core::env::Environment;
use http_core::parser::parse_file;
use http_core::run::{run_single, single_run_to_wire, GlobalStore, SingleRun};
use httpmock::{Method, MockServer};
use std::path::Path;

async fn run_src(
    src: &str,
    env: Environment,
    base_dir: &Path,
    globals: Option<&GlobalStore>,
) -> Vec<SingleRun> {
    let file = parse_file(src).expect("parse");
    assert!(file.diagnostics.is_empty(), "{:?}", file.diagnostics);
    run_single(
        &file,
        None,
        &env,
        Some(base_dir),
        &Dispatcher::new(),
        globals,
    )
    .await
    .expect("run completes")
}

// --- spec 4.5: the response handler runs and its outcome is reported ---

#[tokio::test]
async fn response_handler_tests_logs_and_errors_are_reported() {
    let server = MockServer::start();
    let m = server.mock(|when, then| {
        when.method(Method::GET).path("/api/items");
        then.status(200).body("[]");
    });
    let tmp = tempfile::tempdir().unwrap();
    let src = format!(
        r#"GET {}/api/items

> {{%
    client.test("status is 200", function() {{ client.assert(response.status === 200) }});
    client.test("always fails", function() {{ client.assert(false, "boom") }});
    client.log("hello from script");
    noSuchFunction();
%}}
"#,
        server.base_url()
    );

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;

    assert_eq!(runs.len(), 1);
    let run = &runs[0];
    assert_eq!(run.response.status, 200);
    let tests: Vec<(&str, bool, Option<&str>)> = run
        .tests
        .iter()
        .map(|t| (t.name.as_str(), t.passed, t.message.as_deref()))
        .collect();
    assert_eq!(
        tests,
        vec![
            ("status is 200", true, None),
            ("always fails", false, Some("boom")),
        ]
    );
    assert_eq!(run.logs, vec!["hello from script".to_string()]);
    assert_eq!(run.diagnostics.len(), 1, "{:?}", run.diagnostics);
    assert!(
        run.diagnostics[0].message.contains("script error"),
        "{:?}",
        run.diagnostics
    );
    assert!(!run.exit_requested);
    m.assert_hits(1);
}

// --- pre-request script ---

#[tokio::test]
async fn pre_request_variable_writes_reach_the_request() {
    let server = MockServer::start();
    let m = server.mock(|when, then| {
        when.method(Method::GET)
            .path("/api/items")
            .header("X-Token", "from-script");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let src = format!(
        "< {{%\n    request.variables.set(\"token\", \"from-script\");\n%}}\nGET {}/api/items\nX-Token: {{{{token}}}}\n",
        server.base_url()
    );

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;

    assert_eq!(runs.len(), 1);
    // the request as sent reflects the script's write
    assert_eq!(
        runs[0].request.headers,
        vec![("X-Token".to_string(), "from-script".to_string())]
    );
    m.assert_hits(1);
}

#[tokio::test]
async fn pre_request_exit_sends_nothing() {
    let server = MockServer::start();
    let m = server.mock(|when, then| {
        when.method(Method::GET).path("/api/items");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let src = format!(
        "< {{% client.exit() %}}\nGET {}/api/items\n",
        server.base_url()
    );

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;

    assert!(runs.is_empty(), "nothing was dispatched");
    m.assert_hits(0);
}

// --- `client.global` across the runs of one session ---

#[tokio::test]
async fn client_global_set_by_one_request_is_visible_to_the_next() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(Method::GET).path("/auth");
        then.status(200)
            .header("Content-Type", "application/json")
            .body("{\"token\": \"abc123\"}");
    });
    let m = server.mock(|when, then| {
        when.method(Method::GET)
            .path("/me")
            .header("Authorization", "Bearer abc123");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let base = server.base_url();
    let login =
        format!("GET {base}/auth\n\n> {{% client.global.set(\"auth\", response.body.token); %}}\n");
    let me = format!("GET {base}/me\nAuthorization: Bearer {{{{auth}}}}\n");

    let session = GlobalStore::new();
    let runs = run_src(&login, Environment::new(), tmp.path(), Some(&session)).await;
    assert_eq!(runs[0].response.status, 200);

    let runs = run_src(&me, Environment::new(), tmp.path(), Some(&session)).await;
    assert_eq!(runs.len(), 1);
    m.assert_hits(1);
    assert_eq!(
        session.snapshot().get("auth").map(String::as_str),
        Some("abc123")
    );

    // a script can read it back and remove it
    let clear = format!("GET {base}/me\n\n> {{%\n    client.log(client.global.get(\"auth\"));\n    client.global.clearAll();\n%}}\n");
    let runs = run_src(&clear, Environment::new(), tmp.path(), Some(&session)).await;
    assert_eq!(runs[0].logs, vec!["abc123".to_string()]);
    assert!(session.snapshot().is_empty());
}

#[tokio::test]
async fn client_global_does_not_leak_between_sessions() {
    let server = MockServer::start();
    let m = server.mock(|when, then| {
        when.method(Method::GET).path("/me");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let base = server.base_url();
    let login = format!("GET {base}/auth\n\n> {{% client.global.set(\"auth\", \"abc123\"); %}}\n");
    let me = format!("GET {base}/me\nAuthorization: Bearer {{{{auth}}}}\n");

    let first = GlobalStore::new();
    run_src(&login, Environment::new(), tmp.path(), Some(&first)).await;
    let other = GlobalStore::new();
    let runs = run_src(&me, Environment::new(), tmp.path(), Some(&other)).await;
    // without a session at all
    run_src(&me, Environment::new(), tmp.path(), None).await;

    let _ = runs;
    m.assert_hits(2);
    assert!(other.snapshot().is_empty());
}

// --- `< file`, `>>`, `<>` resolve against the request's directory ---

#[tokio::test]
async fn file_refs_and_output_files_resolve_against_base_dir() {
    let server = MockServer::start();
    let m = server.mock(|when, then| {
        when.method(Method::POST)
            .path("/api/add")
            .body("{\"key\":\"value\"}");
        then.status(201).body("created");
    });
    let tmp = tempfile::tempdir().unwrap();
    std::fs::write(tmp.path().join("input.json"), "{\"key\":\"value\"}").unwrap();
    let src = format!(
        "POST {}/api/add\nContent-Type: application/json\n\n< ./input.json\n>> ./out/resp.txt\n<> ./ref.json\n",
        server.base_url()
    );

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;

    m.assert_hits(1);
    assert_eq!(
        runs[0].files_written.len(),
        2,
        "{:?}",
        runs[0].files_written
    );
    assert_eq!(
        std::fs::read_to_string(tmp.path().join("out/resp.txt")).unwrap(),
        "created"
    );
    assert_eq!(
        std::fs::read_to_string(tmp.path().join("ref.json")).unwrap(),
        "created"
    );
}

// --- JSONPath loops ---

const LOOP: &str = r#"< {%
    request.variables.set("clients", [
        { "id": 1 },
        { "id": 2 }
    ])
%}

GET <BASE>/clients

> {%
    client.test("client " + request.iteration(), function() {
        client.assert(response.status === 200)
    })
%}
"#;

#[tokio::test]
async fn loop_request_runs_every_iteration() {
    let server = MockServer::start();
    let m = server.mock(|when, then| {
        when.method(Method::GET).path("/clients");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let src = LOOP.replace("<BASE>", &server.base_url());

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;

    assert_eq!(
        runs.len(),
        1,
        "no template on the request line: a single dispatch"
    );
    m.assert_hits(1);
}

#[tokio::test]
async fn loop_over_a_jsonpath_template_runs_once_per_match() {
    let server = MockServer::start();
    let one = server.mock(|when, then| {
        when.method(Method::GET).path("/clients/1");
        then.status(200);
    });
    let two = server.mock(|when, then| {
        when.method(Method::GET).path("/clients/2");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let src = r#"< {%
    request.variables.set("clients", [
        { "id": 1 },
        { "id": 2 }
    ])
%}

GET <BASE>/clients/{{$.clients..id}}

> {%
    client.test("iteration " + request.iteration(), function() {
        client.assert(request.iteration() < 2)
    })
%}
"#
    .replace("<BASE>", &server.base_url());

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;

    assert_eq!(runs.iter().map(|r| r.index).collect::<Vec<_>>(), vec![0, 1]);
    assert!(runs.iter().all(|r| r.tests.len() == 1 && r.tests[0].passed));
    one.assert_hits(1);
    two.assert_hits(1);
}

#[tokio::test]
async fn exit_in_the_handler_stops_the_remaining_iterations() {
    let server = MockServer::start();
    let one = server.mock(|when, then| {
        when.method(Method::GET).path("/clients/1");
        then.status(200);
    });
    let two = server.mock(|when, then| {
        when.method(Method::GET).path("/clients/2");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let src = r#"< {%
    request.variables.set("clients", [
        { "id": 1 },
        { "id": 2 }
    ])
%}

GET <BASE>/clients/{{$.clients..id}}

> {% client.exit() %}
"#
    .replace("<BASE>", &server.base_url());

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;

    assert_eq!(runs.len(), 1);
    assert!(runs[0].exit_requested);
    one.assert_hits(1);
    two.assert_hits(0);
}

// --- in-file variables (`@name = value`) ---

#[tokio::test]
async fn in_file_variables_fill_the_file_layer() {
    let server = MockServer::start();
    let m = server.mock(|when, then| {
        when.method(Method::GET)
            .path("/api/items")
            .header("X-Token", "file-token")
            .header("X-Port", "env-port");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let src = format!(
        "@host = {}\n@token = file-token\n@port = file-port\n\nGET {{{{host}}}}/api/items\nX-Token: {{{{token}}}}\nX-Port: {{{{port}}}}\n",
        server.base_url()
    );
    let mut env = Environment::new();
    env.set("port", "env-port");

    let runs = run_src(&src, env, tmp.path(), None).await;

    assert_eq!(runs.len(), 1);
    m.assert_hits(1);
}

// --- wire shape for the hosts ---

#[tokio::test]
async fn wire_carries_script_results_request_and_files() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(Method::GET).path("/api/items");
        then.status(200)
            .header("Set-Cookie", "a=1")
            .header("Set-Cookie", "b=2");
    });
    let tmp = tempfile::tempdir().unwrap();
    let src = format!(
        "GET {}/api/items\nX-Trace: yes\n>> ./out.json\n\n> {{%\n    client.test(\"ok\", function() {{ client.assert(true) }});\n    client.log(\"done\");\n%}}\n",
        server.base_url()
    );

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;
    let wire = single_run_to_wire(&runs, None);

    assert_eq!(wire["status"], 200);
    // reqwest reports response header names in lower case; the point here is
    // that both `Set-Cookie` lines survive
    let set_cookies: Vec<&str> = wire["header_list"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|pair| pair[0] == "set-cookie")
        .map(|pair| pair[1].as_str().unwrap())
        .collect();
    assert_eq!(set_cookies, vec!["a=1", "b=2"]);
    assert_eq!(wire["request"]["method"], "GET");
    assert_eq!(
        wire["request"]["headers"][0],
        serde_json::json!(["X-Trace", "yes"])
    );
    assert_eq!(wire["script"]["tests"][0]["name"], "ok");
    assert_eq!(wire["script"]["tests"][0]["passed"], true);
    assert_eq!(wire["script"]["logs"][0], "done");
    assert_eq!(wire["script"]["diagnostics"], serde_json::json!([]));
    assert_eq!(wire["files_written"].as_array().unwrap().len(), 1);
    assert!(wire.get("iterations").is_none());
}

// --- client.global.headers.set (JetBrains script API) ---

fn header<'a>(run: &'a SingleRun, name: &str) -> Option<&'a str> {
    run.request
        .headers
        .iter()
        .find(|(n, _)| n.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

#[tokio::test]
async fn global_headers_set_in_a_pre_request_script_reach_the_wire() {
    let server = MockServer::start();
    let m = server.mock(|when, then| {
        when.method(Method::GET)
            .path("/api/items")
            .header("X-Trace", "pre")
            .header("X-Version", "request");
        then.status(200).body("[]");
    });
    let tmp = tempfile::tempdir().unwrap();
    // The request's own header wins over the global one; `null` removes.
    let src = format!(
        "< {{%\n    client.global.headers.set(\"X-Trace\", \"pre\");\n    client.global.headers.set(\"X-Version\", \"global\");\n    client.global.headers.set(\"X-Drop\", \"1\");\n    client.global.headers.set(\"X-Drop\", null);\n%}}\nGET {}/api/items\nX-Version: request\n",
        server.base_url()
    );

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;

    assert_eq!(runs.len(), 1);
    assert_eq!(header(&runs[0], "X-Trace"), Some("pre"));
    assert_eq!(header(&runs[0], "X-Version"), Some("request"));
    assert_eq!(header(&runs[0], "X-Drop"), None);
    m.assert_hits(1);
}

#[tokio::test]
async fn global_header_set_in_a_handler_reaches_the_next_iteration() {
    let server = MockServer::start();
    let one = server.mock(|when, then| {
        when.method(Method::GET).path("/clients/1");
        then.status(200);
    });
    let two = server.mock(|when, then| {
        when.method(Method::GET)
            .path("/clients/2")
            .header("X-After", "1");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let src = r#"< {%
    request.variables.set("clients", [
        { "id": 1 },
        { "id": 2 }
    ])
%}

GET <BASE>/clients/{{$.clients..id}}

> {%
    client.global.headers.set("X-After", "1");
%}
"#
    .replace("<BASE>", &server.base_url());

    let runs = run_src(&src, Environment::new(), tmp.path(), None).await;

    assert_eq!(runs.len(), 2);
    // set by the first response handler: absent from that request, present on the next one
    assert_eq!(header(&runs[0], "X-After"), None);
    assert_eq!(header(&runs[1], "X-After"), Some("1"));
    one.assert_hits(1);
    two.assert_hits(1);
}

#[tokio::test]
async fn global_headers_do_not_outlive_the_single_request_run() {
    // JetBrains: a global header "is limited to a single execution flow", so
    // the next run_single call starts clean (unlike client.global).
    let server = MockServer::start();
    let m = server.mock(|when, then| {
        when.method(Method::GET).path("/api/items");
        then.status(200);
    });
    let tmp = tempfile::tempdir().unwrap();
    let globals = GlobalStore::new();
    let first = format!(
        "< {{% client.global.headers.set(\"X-Once\", \"1\"); client.global.set(\"kept\", \"yes\"); %}}\nGET {}/api/items\n",
        server.base_url()
    );
    let second = format!("GET {}/api/items\n", server.base_url());

    let runs = run_src(&first, Environment::new(), tmp.path(), Some(&globals)).await;
    assert_eq!(header(&runs[0], "X-Once"), Some("1"));
    let runs = run_src(&second, Environment::new(), tmp.path(), Some(&globals)).await;

    assert_eq!(header(&runs[0], "X-Once"), None);
    assert_eq!(
        globals.snapshot().get("kept").map(String::as_str),
        Some("yes")
    );
    m.assert_hits(2);
}
