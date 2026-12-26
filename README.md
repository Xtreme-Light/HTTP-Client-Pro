# HTTP Client Pro

支持 [HTTP Request in Editor 格式](./spec.md)（`.http` / `.rest`）的 HTTP 客户端工具，对标 JetBrains HTTP Client / VS Code REST Client。采用"单核多端"架构，一个 Rust 核心库同时覆盖 CLI、Web、桌面、MCP 四种交付场景（Web 容器化部署尚未落地）。

## 功能特性

- 解析 `.http` 文件，支持多个请求以 `###` 分隔
- 全 HTTP method（GET/HEAD/POST/PUT/DELETE/CONNECT/PATCH/OPTIONS/TRACE）
- 环境变量 `{{var}}` 替换（path / header / body）；右上角「环境变量」按钮里切换环境、增删改变量，改动即时生效并自动保存
- 自签证书的测试环境：请求写 `# @insecure` 跳过证书校验，curl 的 `-k` 导入自动映射、「复制为 cURL」带 `-k`
- 请求分享（Web 版）：请求行上的「复制分享链接」把请求块源码压缩编码进链接 hash（不经服务器），同事打开直接落地到那条请求
- 消息体文件引用 `< ./body.json` 与响应引用 `<> response.json`
- Multipart `form-data` 自动拼装
- 响应处理脚本 `> {% ... %}` 与前置脚本 `< {% ... %}`（QuickJS 沙箱执行，API 与 JetBrains HTTP Client 对齐：`client.test` / `client.global` / `client.global.headers` / `console.log`，桌面、CLI、Web、MCP 四端一致）
- JSONPath 循环（`{{$.clients..id}}`）、`>> file` / `<> file` 输出、文件内变量 `@name = value`
- 动态变量 `{{$uuid}}` / `{{$timestamp}}` / `{{$random.*}}` / `{{$env.NAME}}`
- 请求命名（`### 登录`）与按名选择执行
- lenient 解析：单请求出错不阻断后续请求

## 架构

```
http_client_pro/
├── crates/
│   ├── http-core/   # 共享核心：lexer + parser + executor + runner + JS handler
│   ├── http-cli/    # 命令行工具
│   ├── http-web/    # axum Web 服务（REST + SSE + OpenAPI）
│   └── http-mcp/    # MCP server（rmcp，权限分层）
├── apps/desktop/    # Vue 3 + Tauri 2 桌面端
│   ├── src/         # Vue 3 前端源码
│   └── src-tauri/   # Tauri Rust 后端（Cargo workspace 成员）
├── example/         # Phase 7 官方示例 fixtures（端点已替换为 httpbin）
├── .github/workflows/  # CI：测试 + clippy（ci.yml）、桌面打包与 Release 发版（package.yml）
├── spec.md          # 格式规范
├── plan.md          # 实施计划
├── TDD.md           # 测试清单
└── Dockerfile       # Web 端镜像（已修复，尚未完整构建验证，见后文说明）
```

## 快速开始

### 前置要求

- Rust 1.88+（`rustup`）

Web 端目前以二进制或源码方式运行，容器化部署尚未落地（见下文 [Docker 部署](#docker-部署待验证)）。

### 构建

```bash
# 构建 workspace 全部 crate
cargo build --workspace

# 构建 release 二进制（启用 LTO + strip，单二进制约 6.6 MB）
cargo build --release
```

### 运行测试

```bash
cargo test --workspace          # 全部测试（4 个核心 crate：405 tests / 26 suites；
                                # 桌面 crate 另有 7 个，需要完整的 Tauri 链接环境）
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --check
```

## CLI 用法

```bash
# 执行 .http 文件中的第一个请求
cargo run -p http-cli -- run req.http

# 按名称或 1-based 索引选择请求
cargo run -p http-cli -- run req.http --request login
cargo run -p http-cli -- run req.http --request 2

# 切换环境（加载 http-client.env.json）
cargo run -p http-cli -- run req.http --env staging

# JSON 输出（便于脚本消费）
cargo run -p http-cli -- run req.http --json
```

环境文件格式（`http-client.env.json`，兼容 JetBrains HTTP Client）：

```json
{
  "staging": { "host": "staging.example.com", "token": "abc" },
  "prod":    { "host": "api.example.com",    "token": "xyz" }
}
```

`.http` 文件示例：

```http
### 登录
POST http://{{host}}/auth/login
Content-Type: application/json

{ "user": "admin", "pass": "{{token}}" }

### 获取用户
GET http://{{host}}/api/v1/users/me
Authorization: Bearer {{token}}
```

## 桌面端（Tauri）

Vue 3 + CodeMirror 6 + Tauri 2 桌面应用：三栏布局（编辑器 | 请求集合 | 响应）、行内执行按钮、工作区文件树与多标签页、
JetBrains 风格 Console 输出、8 套主题、应用内更新。

### 前置要求

- Rust 1.88+（`rustup`）
- Node.js 20+ 与 pnpm（`npm install -g pnpm`）
- Tauri 2 系统依赖（Linux: `webkit2gtk-4.1`, `libgtk-3-dev`, `librsvg2-dev` 等）

### Docker 部署（Web 版，多人使用）

```bash
docker compose up -d --build     # 或：docker build -t http-client-pro-web .
# 打开 http://<host>:8080 — Web UI 与 API 同源
```

- 环境变量：`HTTP_WEB_TOKEN`（API 鉴权，静态页面不鉴权）、`HTTP_WEB_BASE_DIR`（`< file` 等相对路径基准）、
  `HTTP_WEB_STATIC_DIR`（Web UI 静态目录，镜像内默认 `/app/public`）
- CI 在 tag 推送时构建并推送镜像：`ghcr.io/xtreme-light/http-client-pro:<版本>`（另有 `latest`）

### 请求分享

多人共用一个部署时，请求行上点「复制分享链接」：链接的 hash 段里携带着该请求块的源码
（deflate + base64url，**不经过服务器**——源码里的 token 不会落到服务端日志）。同事打开链接：
应用加载后自动开一个「分享：请求名」标签页，光标定位到那条请求，可以直接执行或改完再执行。
同一链接重开复用同一个标签页；链接损坏会明确报错。

## 开发模式

```bash
cd apps/desktop

# 安装前端依赖
pnpm install

# 启动 Tauri 开发模式（自动启动 Vite + Tauri 窗口）
pnpm tauri:dev
# 或
pnpm tauri dev
```

### 纯前端开发模式（不需要 Tauri）

```bash
cd apps/desktop
pnpm install
pnpm dev          # 仅启动 Vite 开发服务器（http://localhost:5173）
```

> 纯前端模式下，HTTP 请求通过 `HttpAdapter` 经 Vite 代理转发到 `http://localhost:8080/execute`，需同时启动 Web 服务：
> ```bash
> cargo run -p http-web --bin http-client-pro-web
> ```

### 构建生产包

```bash
cd apps/desktop
pnpm install
pnpm tauri:build    # 输出到仓库根目录 target/release/bundle/（src-tauri 为 Cargo workspace 成员）
```

> 发版（更新包签名）构建用 `pnpm tauri:build:release`：额外合并 `src-tauri/tauri.release.conf.json`
> 打开 `createUpdaterArtifacts`，需要环境变量 `TAURI_SIGNING_PRIVATE_KEY`（`.key` 文件**原文两行**，
> 含 `untrusted comment:` 行，不要 base64）与 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`（生成时未设密码则为空串），
> 产出 `*.sig` 供 `latest.json` 使用。
> CI 仅在推送 `v*` tag 时走这条路径，普通构建不依赖签名密钥。

### 前端测试与界面规则

```bash
cd apps/desktop
pnpm test           # 单元测试 + 界面静态规则 + 运行时审计（712 tests / 50 files）
pnpm test:ui        # 界面规则 · 真实浏览器：布局、遮挡、点击目标、键盘焦点（176 tests，需要本机 Chrome）
pnpm ui:check       # 界面规则全套：静态规则 + 运行时审计 + 浏览器（CI 跑的就是它）
```

界面问题不靠人盯，也不靠 AI。`pnpm ui:check` 会检查：按钮有没有绑事件、点了有没有效果、元素是否重叠或被裁切、
点击目标是否够大、是否被挡住、console 是否报错、Esc 能否关闭弹层并把焦点还给触发元素。
「点了有没有效果」除了在组件里逐个点，还会像 `pnpm dev` 一样在真实浏览器里、不替换文件系统地把整个应用的所有按钮
（含右键菜单）真点一遍——按钮依赖的能力不存在时必须给出提示，不能没反应。规则说明见
[TDD.md 的「界面审查规则」](./TDD.md#界面审查规则不依赖-ai)。

### 界面规范

界面的写法只有一种：外观用 `src/styles/controls.css` 里的共享控件类（按钮、图标按钮、菜单、徽标、输入框、空状态…），
其余样式只用 `src/styles/global.css` 里的设计令牌（间距、圆角、阴影、层级、时长、控件高度），颜色全部来自主题变量，
所以 8 套主题和字体缩放能一起生效。改界面前先读项目技能
[`.zcode/skills/ui-ux/SKILL.md`](./.zcode/skills/ui-ux/SKILL.md)——里面有设计原则、改界面的流程、审查清单和令牌速查。

## Web 服务

启动 axum Web 服务，提供 REST API 与 SSE 流式响应：

```bash
# 开发模式
cargo run -p http-web --bin http-client-pro-web

# 生产模式
HTTP_WEB_ADDR=0.0.0.0:8080 HTTP_WEB_TOKEN=s3cret \
  ./target/release/http-client-pro-web
```

### API 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/healthz` | 健康检查（无需 auth） |
| `POST` | `/execute` | 执行 `.http` 请求，返回 JSON |
| `GET` | `/sse/execute?src=<http-source>` | SSE 流式执行 |
| `GET` | `/openapi.json` | OpenAPI 3.1 规范 |
| `GET` | `/docs/` | Swagger UI |

`/execute`（及 `/sse/execute`）接受 `X-Variables` 头：环境变量表 `{ "name": "value" }` 的 JSON，
经 base64url（无填充）编码后传入，用于 `{{var}}` 替换；缺省时未定义的变量原样发送。

请求走完整的执行流程：`< file` 请求体、前置脚本 `< {% … %}`、JSONPath 循环的每次迭代、响应处理脚本
`> {% … %}` / `> file.js`、`>>` / `<>` 输出。返回的 JSON 在响应本身（`status` / `headers` / `body` …）之外还有：

| 字段 | 内容 |
|---|---|
| `header_list` | `[[名称, 值], …]`，保持线上顺序并保留重复的响应头（`headers` 对象里重名只留最后一个） |
| `request` | 实际发出的请求（`method` / `url` / `headers` / `body`） |
| `script` | 响应脚本的 `tests`（`client.test` 结果）/ `logs`（`client.log`）/ `diagnostics`（脚本错误与断言失败） |
| `files_written` | `>>` / `>>!` / `<>` 写出的文件 |
| `iterations` | 循环请求里更早的各次迭代（顶层字段是最后一次） |

同一个服务进程内的请求共用 `client.global` 与 cookie 罐：登录接口的响应脚本里
`client.global.set("token", …)` 或 `Set-Cookie` 会被后续请求带上。

环境变量 `HTTP_WEB_BASE_DIR` 指定 `< file` / `> file.js` / `>>` / `<>` 相对路径的基准目录（默认进程工作目录）。
⚠️ 因此 `/execute` 能读写服务端文件、读取服务进程的环境变量（`{{$env.NAME}}`）、执行请求里附带的脚本 —— 与 `< file` 读取本地文件一样，
这个服务只应暴露给可信调用方（本机或带 token 的内网），不要直接暴露到公网。

配置 `HTTP_WEB_TOKEN` 后，除 `/healthz` 外的所有路由需携带 `Authorization: Bearer <token>`。

### 调用示例

```bash
curl -X POST http://localhost:8080/execute \
  -H "Content-Type: text/plain" \
  -H "Authorization: Bearer s3cret" \
  --data-binary $'GET http://example.com/api\n'
```

## Docker 部署（待验证）

仓库根目录的 [Dockerfile](./Dockerfile) 此前不可构建，已修复三处问题：

- 补 `COPY apps/desktop/src-tauri/`：它是 Cargo workspace 成员，缺少时 `cargo build` 阶段即报 `failed to load manifest for workspace member apps/desktop/src-tauri`；
- builder 镜像安装 `clang libclang-dev`：rquickjs `bindgen` 构建需要 libclang；
- 构建命令限定为 `cargo build --release --locked --bin http-client-pro-web`，不再连带编译桌面 crate。

⚠️ 修复只做过清单层面的核对，**尚未完整构建出镜像**；CI（[ci.yml](./.github/workflows/ci.yml) / [package.yml](./.github/workflows/package.yml)）也仍没有 Docker 构建或发布任务。

Web 端直接以二进制方式运行即可：

```bash
cargo run -p http-web --bin http-client-pro-web    # 或 ./target/release/http-client-pro-web
```

## MCP Server

供 Claude Code / Cursor / Windsurf 等 AI agent 调用：

```bash
# 默认 safe_write 权限（GET/HEAD/OPTIONS）
cargo run -p http-mcp --bin http-client-pro-mcp

# 完全权限（任意 method）
HTTP_MCP_TIER=high_risk_write cargo run -p http-mcp --bin http-client-pro-mcp
```

权限分层：

| Tier | 允许操作 |
|---|---|
| `read_only` | 仅 `list_requests`，不执行任何请求 |
| `safe_write` | `list_requests` + 执行 GET/HEAD/OPTIONS（拒绝带 `X-HTTP-Method-Override` / `X-Method-Override` / `X-HTTP-Method` 头的请求） |
| `high_risk_write` | 全部 HTTP method |

MCP 工具：

- **`list_requests`** — 解析 `.http` 源码，返回请求列表（index / name / method / target）
- **`run_request`** — 执行指定请求（`request` 参数为 `### name` 或 1-based 索引，缺省为第一个），
  `env` 参数注入环境变量做 `{{var}}` 替换。请求里的前置脚本 `< {% … %}`、响应处理脚本 `> {% … %}` / `> file.js`、
  `>>` / `<>` 输出与 JSONPath 循环都会执行。返回文本按迭代给出：

  ```text
  === Iteration 1 of 3 ===            # 仅循环请求出现
  Status: 200
  URL: https://api.example.com/items
  Elapsed: 123 ms
  Headers:
  Content-Type: application/json

  Body:
  {"ok": true}

  Tests:
  PASS login ok
  FAIL has items: expected a non-empty list

  Script output:
  hi from script
  Script errors:
  - ReferenceError: foo is not defined
  Files written:
  - /work/responses/items-1.json
  ```

  前置脚本调用 `client.exit()` 时请求不会发出，工具返回错误。同一 MCP 进程内的调用共用 `client.global` 与 cookie 罐
  （登录接口的响应脚本里 `client.global.set("token", …)`，之后的请求即可使用 `{{token}}`）。

### 客户端配置

以 Claude Code 为例，在 `~/.claude/claude_desktop_config.json` 中添加：

```json
{
  "mcpServers": {
    "http-client-pro": {
      "command": "/path/to/http-client-pro-mcp",
      "env": { "HTTP_MCP_TIER": "safe_write" }
    }
  }
}
```

## 技术栈

| 关注点 | 选型 |
|---|---|
| 工作区 | Cargo workspace（resolver = "2"） |
| 异步运行时 | tokio |
| HTTP 客户端 | reqwest（rustls-tls） |
| URL 处理 | percent-encoding（非 ASCII 编码、已编码不二次编码） |
| JSON | serde / serde_json |
| JS 引擎 | rquickjs（QuickJS 绑定，前置 / 响应脚本沙箱） |
| Web 框架 | axum 0.8 + tower-http |
| MCP SDK | rmcp 3.x |
| 前端框架 | Vue 3.5 + Pinia + TypeScript |
| 编辑器 | CodeMirror 6（ViewPlugin / Decoration / Gutter） |
| 桌面端 | Tauri 2 |
| 前端测试 | Vitest 4 + happy-dom |

## 模块说明

### http-core

共享核心库，包含：

- **lexer** — 词法分析（spec 第 2 章）：`Separator`、`Comment`、`Content`、`Indented`
- **parser** — 递归下降文法分析（spec 第 3 章），产出 `RequestsFile` AST，带错误恢复
- **execute** — 执行管线（spec 第 4 章）：变量替换 → 编码 → 空白修剪 → multipart 拼装 → URL 构建
- **dispatch** — reqwest 发送 + 响应捕获（status / headers / body / 耗时 / HTTP 版本）
- **handler** — QuickJS 沙箱执行前置脚本 `< {% ... %}` 与响应脚本 `> {% ... %}`，暴露 `client.test` / `client.global` / `client.variables` / `console` / `request.*` / `response.*` / `crypto` / `assert` API
- **dynamic** — 内置动态变量（`$uuid` / `$timestamp` / `$random.*` / `$env.NAME` …），请求替换与脚本共用
- **runner** — 全文件顺序执行 + 测试汇总（CLI）
- **run** — 单请求的完整执行（`< file` → 前置脚本 → 循环 → 响应脚本 → `>>` / `<>`），桌面 / Web / MCP 共用；`GlobalStore` 保存会话级 `client.global`
- **env** — 环境变量替换 `{{var}}`，保留未定义变量原文 + 诊断

### 请求脚本 API

前置脚本（`< {% ... %}`，请求发出前执行）与响应处理脚本（`> {% ... %}`，收到响应后执行）在桌面、CLI、Web、MCP
使用同一个 QuickJS 沙箱与同一套对象，API 与 JetBrains HTTP Client 对齐（spec 标注为 ES5.1，引擎本身支持
`const` / 箭头函数 / 模板字符串等 ES6 语法）：

```http
< {%
  // 只作用于本次请求的变量。替换在脚本执行之后进行，所以请求里的 {{nonce}} 会被改写
  request.variables.set("nonce", String(Date.now()));
  var id = request.templateValue(0);           // {{$.clients..id}} 本次迭代取到的值
  console.log("about to send", request.method, request.url, request.headers["Content-Type"]);
  // 给当前请求及其后的请求加一个头（值为 null 表示移除；请求自己声明的同名头优先）
  client.global.headers.set("X-Client", "pro");
  // client.exit();                            // 中止：本次请求不再发出
%}

POST http://{{host}}/api/items?nonce={{nonce}}

{ "id": "{{id}}" }

> {%
  const token = response.body.token;
  client.global.set("token", token);

  // response 对象
  response.status;                          // number
  response.body;                            // JSON（Content-Type 含 json 时自动解析）或 string
  response.contentType.mimeType;            // 还有 .charset / .boundary
  response.headers.value("Content-Type");   // 大小写不敏感，取不到返回 undefined；valueOf 是别名
  response.headers.valuesOf("Set-Cookie");  // 重复的响应头逐个取出

  // 测试：结果汇总到 CLI 输出、桌面 Console 与请求面板、Web / MCP 返回值
  client.test("login ok", function () {
    client.assert(response.status === 200, "status " + response.status);
    client.assert(token, "no token");
  });
  // 不属于某个测试的断言：失败计入脚本错误
  assert(response.status === 200, "auth failed");
%}
```

| 类别 | API |
|---|---|
| 变量（四个作用域） | 同名时优先级从高到低：环境变量 > `client.global.set(name, value)`（另有 `get` / `isEmpty` / `clear` / `clearAll` / `all`）> 文件内变量 `@name = value` > `request.variables.set(name, value)`。统一入口 `client.variables.environment` / `.global` / `.file` / `.request`，均可 `get(name)`；`.global`、`.request` 就是 `client.global`、`request.variables` |
| 请求 | `request.method` / `url` / `headers[...]`（普通对象）/ `body.tryGetSubstituted()` / `iteration()` / `templateValue(i)` / `environment.get(name)` / `variables.get(name)` |
| 动态变量 | 与请求里一样直接当 JS 值用，每次读取生成新值：`$uuid`、`$timestamp`、`$isoTimestamp`、`$randomInt`、`$random.uuid`、`$random.email`、`$random.integer(from, to)`、`$random.float(from, to)`、`$random.alphabetic(n)`、`$random.alphanumeric(n)`、`$random.hexadecimal(n)`、`$env.NAME`（进程环境变量）、`$projectRoot`、`$historyFolder` |
| 输出与测试 | `client.log(...)`、`console.log / info / debug / warn / error(...)`（同一个输出通道）、`client.test(name, fn)`、`client.assert(cond, msg)`、`assert(cond, msg)` |
| 全局 header | `client.global.headers.set(name, value)`：前置脚本里设置时作用于当前请求及其后的请求，响应脚本里设置时作用于其后的请求；只在同一次运行内有效 |
| 流程 | `client.exit()`：前置脚本里调用则请求不发出；响应脚本里调用则结束本次运行（剩余迭代与请求不再执行） |
| 工具 | `crypto.md5() / sha1() / sha256() / sha512()` 与 `crypto.hmac.<algo>().withTextSecret(s)` 的链式哈希：`.updateWithText(t)` / `.updateWithBase64(b)` → `.digest().toHex()` / `.toBase64()`；`jsonPath(obj, expr)` |
| 外部脚本 | `> ./handler.js` 引用外部脚本；脚本里可 `import { … } from "./util.js"`（内嵌脚本相对于 `.http` 文件所在目录，外部脚本相对于其自身目录） |

动态变量在请求里的写法是 `{{$uuid}}`、`{{$random.integer(1, 6)}}`、`{{$env.HOME}}`。
`client.global` 的作用范围：CLI 为一次 `run` 调用（全文件），桌面 App 与 MCP 为当前进程（会话），Web 为服务进程。

## 文档

- [spec.md](./spec.md) — HTTP Request in Editor 格式规范
- [plan.md](./plan.md) — 实施计划与架构决策
- [TDD.md](./TDD.md) — 测试驱动开发清单（含「界面审查规则」一节）
- [BLUEPRINT.md](./BLUEPRINT.md) — 项目蓝图与实现状态（哪些做完了、哪些缺失）
- [`.zcode/skills/ui-ux/`](./.zcode/skills/ui-ux/SKILL.md) — 界面规范技能：设计原则、令牌与共享控件速查、界面审查清单

## License

双许可：[MIT](./LICENSE-MIT) OR [Apache-2.0](./LICENSE-APACHE)，可任选其一使用。
