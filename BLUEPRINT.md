# HTTP Client Pro — 项目蓝图与实现状态

> 更新日期：2026-12-12（代码在 v0.6.0 基础上，含尚未发版的界面规范与界面审查规则）
> 依据：[plan.md](./plan.md) 实施计划 + [TDD.md](./TDD.md) 测试清单 + 代码库实际状态

## 概览

HTTP Client Pro 是一个支持 HTTP Request in Editor 格式（`.http` / `.rest`）的 HTTP 客户端工具，采用"单核多端"架构：一个 Rust 核心库（`http-core`）同时覆盖 CLI、Web、MCP、桌面四种交付场景。

| 指标 | 数值 |
|---|---|
| Rust 测试 | 4 个核心 crate 405 tests / 26 suites + 桌面 crate 7 tests（全绿） |
| 前端测试 | 712 tests / 50 files（单元 + 界面静态规则 + 运行时审计）+ 浏览器规则 176 tests（全绿；`pnpm ui:check`） |
| Rust workspace 成员 | 5（http-core、http-cli、http-web、http-mcp、src-tauri） |
| 前端 | 13 组件（全部已挂载）+ 5 stores + 5 composables + 23 lib 模块 |
| 当前版本 | v0.6.0（Linux/Windows 安装包已通过 GitHub Release 分发；CI 未配置 macOS 构建） |
| Release 二进制 | `http-client-pro-web` ≈ 6.9 MB；桌面安装包 deb/rpm/AppImage/msi/nsis + Windows 绿色版 |
| 代码格式化 / Lint | `cargo clippy -D warnings` 全绿；`cargo fmt --check` 在 rustfmt 1.9.0 下对既有代码有格式差异（未处理）；前端经 `vue-tsc` 构建校验 + `vitest` |

> 版本沿革：v0.4.0 引入标签页系统；v0.4.1 补回安装包产物与 Windows 绿色版；v0.5.0 请求集合面板重构；v0.5.1 查找面板与分页修复；v0.6.0 spec.md 全量支持、请求脚本四端一致、JetBrains 脚本 API 对齐与侧栏重命名 / 删除同步修复。

---

## Phase 0 — 脚手架（基线）

| 项目 | 状态 | 说明 |
|---|---|---|
| Cargo workspace（resolver = "2"） | ✅ 已完成 | 5 个成员 crate |
| pnpm workspace | ✅ 已完成 | `apps/*`、`packages/*`（后者暂无实际包） |
| `http-core` crate 骨架 | ✅ 已完成 | lexer + parser + execute + dispatch + handler + env + runner |
| `apps/desktop` Vue 3 + Vite | ✅ 已完成 | Vue 3.5 + Vite 8 + TypeScript 6 |
| Release profile 体积优化 | ✅ 已完成 | `lto` + `strip` + `opt-level=s` + `codegen-units=1` |
| `src-tauri` Tauri v2 应用 | ✅ 已完成 | `apps/desktop/src-tauri`，含 updater 插件与 NSIS installer hooks |
| CI（lint/test/build + Release 发版） | ✅ 已完成 | `ci.yml`：push/PR 跑前端测试 + 构建 + clippy + cargo test（新增，尚未在 GitHub 上跑过）；`package.yml`：桌面打包 + v* tag 自动 Release + latest.json |

---

## Phase 1 — Parser（spec 第 2~3 章）

| 项目 | 状态 | 说明 |
|---|---|---|
| Lexer — token 流（spec 2.1~2.5） | ✅ 已完成 | `Separator`/`Comment`/`Content`/`Indented`/`Empty`，含 `//` 行注释 |
| 递归下降 Parser → AST | ✅ 已完成 | `RequestsFile { requests, diagnostics }` |
| Request line（method + target） | ✅ 已完成 | 支持 origin-form / absolute-form / asterisk-form |
| Headers（含续行） | ✅ 已完成 | `field-name ':' ows field-value ows` |
| Message body（in-place + `< file`） | ✅ 已完成 | 文件引用 + 内联 body，`< file` 不再被 header 吞掉；只有 `<` + 空白才算文件引用，`<root>` / `<!DOCTYPE` 等 XML/HTML body 正常解析；请求体内带缩进的注释行不会被发送（spec 2.4） |
| Multipart form-data | ✅ 已完成 | boundary 切分 + headers + body parts |
| Response handler `> {% ... %}` | ✅ 已完成 | 单行与多行脚本 + 文件引用两种来源 |
| 前置请求脚本 `< {% ... %}` 与 doc tags | ✅ 已完成 | `@no-redirect` / `@no-cookie-jar` / `@no-auto-encoding` / `@timeout` 等 |
| Response ref `<> file` 与输出重定向 `>> file` | ✅ 已完成 | 含 `>>!` 强制覆盖 |
| Environment variable `{{var}}` | ✅ 已完成 | 解析 + 替换 + 未定义诊断 |
| 请求命名（`### name`） | ✅ 已完成 | 分隔符注释 → `Request.name` |
| 文件内变量 `@name = value` | ✅ 已完成 | 普通行或 `#` / `//` 注释里均可；填充 `file` 层（低于环境变量与 `client.global`，高于 `request.variables.set`） |
| Insta 快照覆盖 | ✅ 已完成 | spec 所有 `__Example:` 用例 |
| 错误诊断 + 错误恢复 | ✅ 已完成 | 跳过 malformed 请求、记录 diagnostics |

---

## Phase 2 — Executor（spec 第 4.1~4.3）

| 项目 | 状态 | 说明 |
|---|---|---|
| 变量替换 `{{var}}` | ✅ 已完成 | path / header / body 全覆盖，含 JSON 自动加引号（G24） |
| 编码 — path/query 非 ASCII | ✅ 已完成 | percent-encode 非 ASCII，已编码 `%xx` 不二次编码 |
| 编码 — host | ✅ 已完成 | 变量内嵌 scheme（`{{host}}/get`，host=`https://…`）已支持，origin-form 的 `Host: {{host}}` 同样适用（线上 Host 头归一化为 authority）；非 ASCII 主机名交给 reqwest / url crate 做 IDNA（`例え.jp` → `xn--r8jz45g.jp`） |
| 空白修剪 | ✅ 已完成 | path/query 每行首尾 trim；body 整体首尾 trim |
| 请求体编码（spec 4.1.3） | ✅ 已完成 | 按 Content-Type 的 `charset` 编码（如 `iso-8859-1`），未声明或无法识别时用 UTF-8 |
| HTTP 版本 | ✅ 已完成 | `HTTP/1.0` / `HTTP/1.1` / `HTTP/2` 映射到线上版本；`HTTP/3` 稳定版 reqwest 不支持，退回协商结果 |
| Multipart 拼装 | ✅ 已完成 | boundary + headers + body parts |
| x-www-form-urlencoded 格式化 | ✅ 已完成 | `%+`/`%&`/`%=`/`%%` 转义还原 + 键值 percent-encode |
| Dispatch（reqwest） | ✅ 已完成 | status / headers / body / elapsed / url 捕获 |
| 差异化 client 策略 | ✅ 已完成 | 重定向 / cookie jar / timeout / HTTP 版本按请求 tags 切换，client 按 opts 缓存复用 |
| 流式响应捕获 | ✅ 已完成 | reqwest stream body |
| JSONPath 与迭代循环 | ✅ 已完成 | `{{$.…}}` 模板展开，多值请求循环执行 N 次 |
| 动态变量 | ✅ 已完成 | `$random.*` / `$uuid` / `$timestamp` / `$historyFolder` / `$projectRoot` 等 |

---

## Phase 3 — Response Handler（spec 第 4.5）

| 项目 | 状态 | 说明 |
|---|---|---|
| rquickjs 沙箱集成 | ✅ 已完成 | ES5.1+（含 ES6 `let`/箭头/反引号）脚本执行，feature `js-handler` |
| `client.global.set/get/clear/clearAll` | ✅ 已完成 | 跨请求持久化 |
| `client.test(name, fn)` / `client.assert(cond, msg)` | ✅ 已完成 | 测试结果汇总，失败不阻断后续请求 |
| `client.exit()` / `client.log` | ✅ 已完成 | 中断迭代 / 日志输出 |
| `response.status/body/headers` | ✅ 已完成 | `response.headers.valueOf/valuesOf`、`response.contentType`、`response.cookies()` |
| `request.*` 对象 | ✅ 已验证 | `method/url/body/headers/environment/variables/iteration/templateValue` |
| `crypto.sha256()` 等链式加密 API | ✅ 已完成 | `sha2/sha1/md5/hmac`，`.withTextSecret().updateWithText().digest().toHex()/.toBase64()` |
| 全局 `jsonPath(obj, expr)` | ✅ 已完成 | 复用 jsonpath.rs |
| ES 模块 `import ... from "./my-utils"` | ✅ 已完成 | rquickjs loader 接线，脚本以 module 方式求值 |
| 脚本内 `{{var}}` 替换 | ✅ 已完成 | 进入 QuickJS 前先跑 `scope.substitute()` |
| 文件引用脚本 `> script.js` | ✅ 已完成 | 从文件加载执行 |
| 脚本超时中断 | ✅ 已完成 | `Runtime::set_interrupt_handler` |
| 前置请求脚本 `< {% ... %}` | ✅ 已完成 | 与响应处理器共用注入器（前置脚本 `response` 为 `undefined`） |

---

## Phase 4 — 前端 MVP（桌面端，Tauri）

| 项目 | 状态 | 说明 |
|---|---|---|
| CodeMirror 6 编辑器 | ✅ 已完成 | `lang-http.ts` 语法高亮 + 装饰（变量定义/未定义波浪线）+ 请求体区底色 |
| `###` 分隔符 token 化 | ✅ 已完成 | separator tag + 块名 |
| `#` / `//` 注释高亮 | ✅ 已完成 | comment tag |
| Method 高亮 | ✅ 已完成 | method tag + CSS class |
| `{{var}}` 装饰 | ✅ 已完成 | 已定义绿色 / 未定义红色波浪线 |
| Run 按钮 + `Cmd/Ctrl+Enter` | ✅ 已完成 | keymap + 行内 ▶ 按钮 |
| 响应面板 | ✅ 已完成 | Console（JetBrains 风格输出）+ Request 两个页签；JSON 树 / HTML 预览未实现（对应的未挂载遗留组件已删除） |
| Console 与二进制响应 | ✅ 已完成 | 二进制响应落盘 `.http-history/`，JetBrains 风格 Console 渲染 |
| 环境切换器 + 环境变量编辑器 | ✅ 已完成 | 顶栏右上角「环境变量」按钮打开成一个标签页（`EnvironmentPane.vue`，和「设置」同一种工具页）：页签切换环境，新建 / 重命名 / 删除环境，添加 / 改名 / 改值 / 删除变量；改动即时生效并自动保存。原先没有入口的遗留组件 `EnvironmentEditor.vue` 已按界面规范重写并删除 |
| Pinia stores | ✅ 已完成 | environment / request / requests / settings / workspace |
| Docker 部署（Web 版） | ✅ 已完成 | `Dockerfile` 多阶段构建（前端 dist + http-web），API 与 Web UI 同源一个容器；`docker-compose.yml`；CI 在 tag 推送时推送 `ghcr.io/xtreme-light/http-client-pro:<版本>` |
| 请求分享（Web 版） | ✅ 已完成 | 请求行「复制分享链接」：请求块源码 deflate+base64url 编码进链接 hash（不经服务器，容器重启不丢）；打开链接自动开标签页、定位到那条请求 |
| 平台适配 `lib/backend/` | ✅ 已完成 | `detectAdapter()`：Tauri IPC ↔ HTTP REST（`VITE_BACKEND_URL`） |
| 桌面端 Tauri IPC 打通 | ✅ 已完成 | TauriAdapter + fs 命令 |
| 请求面板表单（双向同步） | ✅ 已完成 | RequestPanel.vue 编辑回写编辑器 |
| 主题切换 | ✅ 已完成 | 8 个 UI 主题 + 9 个编辑器配色（含 follow 跟随） |
| 字体 / 字号设置 | ✅ 已完成 | 内置 Maple Mono 字体，全局字号缩放 |
| 请求集合 / 工作区侧栏 | ✅ 已完成 | WorkspaceSidebar + FileTreeNode，文件排序，右键菜单 |
| 标签页系统 | ✅ 已完成 | 右键菜单、位置/多行布局、最大数量淘汰、会话恢复 |
| 查找与替换 | ✅ 已完成 | Editor / Console / Request 页签内查找 |
| 自动补全 / 格式化 / cURL 转换 | ✅ 已完成 | `.http` 上下文补全、body JSON 格式化、<-> cURL 粘贴/复制 |
| 请求示例菜单 | ✅ 已完成 | examples.ts 内置示例 |
| 设计令牌 + 共享控件 | ✅ 已完成 | `src/styles/global.css`：间距 `--space-1..6`、圆角、阴影、层级 `--z-dropdown` / `--z-modal`、时长、控件高度 `--control-h-sm/md/lg`；主色角色 `--primary*` / `--link` / `--ring` 由 `applyThemeVars()` 从 `--accent` 推导。`src/styles/controls.css`：`.btn` / `.icon-btn` / `.menu` / `.modal-*` / `.chip` / `.tab` / `<kbd>` / `.field` / `.input` / `.check-row` / `.empty-state` / `.spinner` 等共享类 |
| 弹层与对话框 | ✅ 已完成 | `useContextMenu`（按实测尺寸钳制到窗口内、Esc、点击外部关闭、键盘唤出时焦点归还）、`useModal` + `BaseModal`（Esc、焦点圈定与归还、遮罩盖住整个窗口）、`useDialogs` + `AppDialogs`（取代全部 16 处系统 alert / confirm / prompt） |
| 键盘操作 | ✅ 已完成 | 标签页、目录树、请求行可键盘操作；全局 `:focus-visible` 焦点环；弹层关闭后焦点回到触发元素 |
| 界面审查规则 | ✅ 已完成 | 静态规则（`src/ui-rules`，16 条）+ 运行时审计（10 个 `*.audit.test.ts`）+ 真实浏览器规则（`*.browser.test.ts`，系统 Chrome）+ 真实环境点击审计（不替换文件系统，每个按钮含右键菜单真点一遍）；`pnpm ui:check`，CI 有独立一步。详见 [TDD.md](./TDD.md)「界面审查规则」 |
| 界面规范技能 | ✅ 已完成 | `.zcode/skills/ui-ux/`：`SKILL.md`（原则、流程、常见写法、反模式）+ `references/checklist.md`（审查清单）+ `references/design-tokens.md`（令牌与共享控件速查） |
| Tailwind CSS + shadcn-vue | ❌ 未实现 | 使用 scoped CSS + 设计令牌 + 共享控件类（`controls.css`），由静态规则约束 |
| ECharts 耗时图表 | ❌ 未实现 | |
| vue-virtual-scroller | ❌ 未实现 | 大响应体浏览未做 |
| i18n 中/英 | ❌ 未实现 | `vue-i18n` 未集成 |
| oxlint + husky | ❌ 未实现 | Lint 链用 clippy + vue-tsc 代替 |

---

## Phase 5 — 多端

| 项目 | 状态 | 说明 |
|---|---|---|
| `http-web` axum REST API | ✅ 已完成 | `POST /execute` + `GET /sse/execute` + `GET /healthz` |
| OpenAPI 生成 | ✅ 已完成 | 手写 `serde_json::Value`（未用 utoipa 派生） |
| Swagger UI | ✅ 已完成 | `/docs/` 路由 |
| Bearer token 鉴权 | ✅ 已完成 | `HTTP_WEB_TOKEN` 环境变量 |
| 前端 `lib/backend/http.ts` 适配 | ✅ 已完成 | fetch POST + SSE stream parser |
| `http-cli` 命令行工具 | ✅ 已完成 | `run` 子命令 + `--request` / `--env` / `--json` / `--all`；默认全文件执行 + 测试汇总 + 失败退出码 1 |
| `http-mcp` MCP server | ✅ 已完成 | rmcp 3.x + `list_requests` / `run_request` 工具（`run_request` 为 async 工具；此前在 tokio 运行时内再建 runtime，一调用即 panic） |
| 桌面 / Web / MCP 执行脚本 | ✅ 已完成 | 三条路径都走 `http_core::run::run_single`：`< file` 引用、前置脚本、JSONPath 循环的每次迭代、响应处理脚本、`>>` / `<>` 落盘；Console 显示 tests / logs / 错误，请求集合面板显示测试通过数；会话内共用 `client.global` 与 cookie 罐 |
| 脚本 API 与 JetBrains 对齐 | ✅ 已完成 | `console.log/info/debug/warn/error`、`client.global.isEmpty`、`client.global.headers.set(name, value \| null)`、`client.variables.{environment,global,file,request}`、脚本里直接使用动态变量（`$uuid` / `$random.*` / `$env.NAME` …）、`$random.float` / `alphabetic` / `alphanumeric` / `hexadecimal` / `email` 与 `{{$env.NAME}}`；变量优先级与官方文档一致（环境 > `client.global` > `@` 文件内 > `request.variables.set`） |
| MCP 权限分层 | ✅ 已完成 | `read_only` / `safe_write` / `high_risk_write`；`safe_write` 同时拒绝带方法覆盖头（`X-HTTP-Method-Override` 等）的请求 |
| Tauri 安装包 + CI 发版 | ✅ 已完成 | GitHub Actions 产出 deb/rpm/AppImage/msi/nsis + Windows 绿色版 + `*.sig`，v* tag 自动 Release 与 `latest.json` |
| 自动更新（Tauri updater） | ✅ 已完成 | GitHub / CNB 双源、minisign 签名，见 Phase 6 |
| Docker 镜像 | 🚧 进行中 | 仓库根 `Dockerfile` 已修复（补 `COPY apps/desktop/src-tauri/`、安装 libclang、只构建 `http-client-pro-web`），但**仅做过清单层面核对，未完整构建出镜像**；CI 无 Docker job |
| npm 包分发 | ❌ 未实现 | `packages/` 目录未创建 |

---

## Phase 6 — 打磨

| 项目 | 状态 | 说明 |
|---|---|---|
| 历史运行结果 | ✅ 已完成 | 请求集合保存每次运行，响应面板可"钉住"查看历史运行 |
| 一键重放历史请求 | ✅ 已完成 | 请求集合面板每条记录有「执行该请求」按钮（`rerun`）；块仍在编辑器中时用最新源码执行 |
| 响应 diff（`<> ref`） | ❌ 未实现 | |
| 配置加密导入/导出 | ❌ 未实现 | `config.rs` + `configCrypto.ts` 未做 |
| 自动更新（Tauri updater） | ✅ 已完成 | updater 插件 + UpdateDialog.vue，GitHub/CNB 双源 |
| 会话恢复 | ✅ 已完成 | 退出时恢复标签页与工作区，按分隔符去重 |
| i18n 中/英 | ❌ 未实现 | |
| 性能基准 | ❌ 未实现 | |

---

## Phase 7 — JetBrains 官方 example 全兼容

| 项目 | 状态 | 说明 |
|---|---|---|
| G1–G24 差距补齐 | ✅ 已完成 | doc tags / 裸 HTTP/2 / `>>` 重定向 / 前置脚本 / 多行 handler / 动态变量 / env 文件 / JSONPath 循环 / urlencoded / 差异化 client / client.test / crypto / ESM import / 全文件 runner 等全部落地 |
| 四个官方 example 端到端 | ✅ 已完成 | `example/` 下 GET / POST / RequestWithLoop / RequestWithScripts，含内嵌断言与测试汇总退出码 |
| 端点替换 | ✅ 已完成 | `examples.http-client.intellij.net` 已下线（503），按计划替换为 httpbin.org |
| 公网 smoke 测试 | ✅ 已完成 | `public_smoke_test.rs` 8 条 `#[ignore]`，直连 httpbin（含真实 HTTP/2 over TLS+ALPN）实测通过 |

---

## crate 模块清单

### http-core（共享核心）

| 文件 | 职责 |
|---|---|
| `src/lexer.rs` | 词法分析：line 分类（含 `//` 注释） |
| `src/parser.rs` | 递归下降 → AST + 错误恢复 + doc tags + 前置/响应脚本 + `>>` + 文件内变量 `@name = value` |
| `src/model.rs` | AST 类型定义 |
| `src/execute.rs` | 变量替换 + URL/body 编码（含 Content-Type 的 charset）+ 空白 + multipart + urlencoded + 迭代展开 |
| `src/dispatch.rs` | reqwest 发送 + 差异化 client + `HTTP/1.0` / `HTTP/1.1` / `HTTP/2` 版本 + `>>` / `<>` 落盘 |
| `src/env.rs` | 环境变量（分层 Scope + env 文件 + 优先级） |
| `src/dynamic.rs` | 内置动态变量：`$uuid` / `$timestamp` / `$isoTimestamp` / `$randomInt` / `$random.integer|float|alphabetic|alphanumeric|hexadecimal|email` / `$env.NAME` / `$projectRoot` / `$historyFolder` |
| `src/jsonpath.rs` | 最小 JSONPath 求值器 |
| `src/handler.rs` | QuickJS 沙箱（client.test/global/variables、client.global.headers、console、response、request、动态变量、crypto、jsonPath、ESM import） |
| `src/runner.rs` | 全文件顺序执行 + 测试汇总 |
| `src/run.rs` | 单请求完整执行（桌面 / Web / MCP 共用）+ 会话级 `client.global` + wire JSON |
| `src/error.rs` | 错误类型 |

测试文件（`tests/`）：`lexer_test` 28、`parser_test` 46、`execute_test` 28、`dispatch_test` 33、`handler_test` 38、`handler_env_recovery_test` 19、`headers_body_test` 27、`multipart_test` 7、`runner_test` 13、`run_test` 14、`example_files_test` 9、`public_smoke_test` 8（`#[ignore]`，不计入上述总数）+ 单元 62。

### http-web（axum Web 后端）

| 文件 | 职责 | 测试 |
|---|---|---|
| `src/routes.rs` | REST + SSE + OpenAPI + Swagger（`X-Variables` / `vars` 传入环境变量） | 单元 4 + `web_test` 17 |
| `src/state.rs` | AppState + ServerBuilder（共用 `Dispatcher`、会话 `GlobalStore`、`HTTP_WEB_BASE_DIR`） | |
| `src/error.rs` | ApiError → HTTP 映射 | |
| `src/main.rs` | 生产二进制入口 | |

### http-mcp（MCP server）

| 文件 | 职责 | 测试 |
|---|---|---|
| `src/permissions.rs` | 三层权限：ReadOnly / SafeWrite / HighRiskWrite | 单元 29（含 `server.rs` 的工具级测试）+ `mcp_test` 11 |
| `src/tools.rs` | `list_requests` + `run_request` 工具（走 `http_core::run::run_single`，执行前置/响应脚本；`format_runs` 输出每次迭代的响应、tests、logs、脚本错误与写出的文件） | |
| `src/server.rs` | rmcp `#[tool_router]` + stdio（`run_request` 为 async 工具） | |
| `src/main.rs` | MCP 二进制入口 | |

### http-cli（命令行工具）

| 文件 | 职责 | 测试 |
|---|---|---|
| `src/lib.rs` | `run` 子命令 + 参数解析 + 环境加载 + 全文件执行/测试汇总 | `cli_test` 19 |
| `src/main.rs` | CLI 二进制入口 | |

### apps/desktop（Vue 3 + Tauri 2 桌面端）

| 目录 | 职责 |
|---|---|
| `src/components/` | 已挂载的 13 个：AppDialogs / BaseModal / EditorPane / EditorTabBar / EnvironmentPane（环境变量）/ FileTreeNode / TreeNodeRow / RequestPanel / ResponsePane / SettingsPane / TitleBar / UpdateDialog / WorkspaceSidebar。未挂载的遗留组件（RequestToolbar / RequestPane / JsonTreeViewer(+Node) / HtmlTreeViewer）已删除 |
| `src/composables/` | useRunCurrent（执行）、useContextMenu（右键 / 下拉菜单）、useModal（对话框行为）、useDialogs（全局提示 / 确认 / 输入）、useFileSystem（`requireFs` / `saveWithFeedback`：要用文件系统的用户操作统一入口，没有桌面壳时给出提示） |
| `src/styles/` | `global.css`（主题变量 + 设计令牌 + 全局基础规则）、`controls.css`（共享控件类） |
| `src/ui-rules/` | 界面静态规则引擎 + 自检 |
| `src/test/` | 测试夹具（mount / vfs / dialogs / events / clipboard）、运行时审计器（audit.ts）、例外清单（ui-allowlist.ts）、浏览器规则（browser/） |
| `src/stores/` | environment / request / requests / settings / workspace |
| `src/lib/backend/` | http.ts / tauri.ts / fs.ts + detectAdapter |
| `src/lib/codemirror/` | lang-http / extensions / editor-theme / completions / commands / format / curl-to-http / http-to-curl / run-status |
| `src/lib/` | themes / fonts / keymaps / updates / examples / parse / console-format / fileSort / path / smoke 等 |
| `src-tauri/` | tauri.conf.json（updater 双源）、caps、NSIS hooks、icons |

---

## 未实现功能优先级排序

### 高优先级（交付与体验缺口）

1. **npm 包分发** — `packages/cli` + `packages/mcp-server`
2. **i18n 中/英** — `vue-i18n`
3. **响应 diff** — `<> ref` 历史对比
4. **配置加密** — `config.rs` + `configCrypto.ts`

### 中优先级（用户体验增强）

5. **ECharts 耗时图表** — 响应耗时直方图
6. **vue-virtual-scroller** — 大响应体浏览
7. **Tailwind CSS + shadcn-vue** — 当前 scoped CSS + 设计令牌 + 共享控件类够用，且有静态规则约束
8. **oxlint + husky** — 前端 Lint 链

### 低优先级（打磨）

9. **性能基准** — 大 `.http` 文件、大响应体
10. **文件监听** — 磁盘文件被外部修改后不会自动刷新（`notify` 未集成）
11. **curl 导入的边角** — 已支持 `-F` / `-d @file`；`--data-urlencode` 等少数选项仍未转换
12. **弱色文字的对比度** — `--fg-muted` 在 dracula / solarized-light / nord / one-dark-pro 四套主题下不到 4.5:1；
    界面审查规则目前查不了对比度（机器规则只量结构与行为）

---

## 启动方式

```bash
# Rust 测试（全量）
cargo test --workspace           # 412 tests / 26 suites（桌面 crate 的 7 个需要完整的 Tauri 链接环境）
# 缺 Tauri 链接环境时只跑 4 个核心 crate：
cargo test -p http-core -p http-cli -p http-web -p http-mcp --all-features   # 405 tests / 26 suites

# 前端测试（单元 + 界面静态规则 + 运行时审计）
cd apps/desktop && pnpm test     # 712 tests / 50 files
# 界面规则全套（含真实浏览器里的布局 / 键盘焦点检查，需要本机 Chrome）
cd apps/desktop && pnpm ui:check # 122 + 176 tests

# Web 后端
cargo run -p http-web --bin http-client-pro-web  # :8080

# 前端 dev server（浏览器模式，请求经 VITE_BACKEND_URL 转发）
cd apps/desktop && pnpm dev      # :5173

# 桌面开发模式
pnpm tauri:dev

# CLI（全文件执行 + 测试汇总）
cargo run -p http-cli -- run example/GET.http --env dev

# MCP server
HTTP_MCP_TIER=safe_write cargo run -p http-mcp --bin http-client-pro-mcp

# Docker（⚠️ Dockerfile 已修复但尚未完整构建验证，见 Phase 5）
# docker build -t http-client-pro .
```