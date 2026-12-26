# TDD.md — 测试驱动开发清单

> 依据：[plan.md](./plan.md)、[spec.md](./spec.md)
> 原则：每写一行实现，先写一个失败测试；红 → 绿 → 重构。
> 测试栈：Rust 侧 `cargo test` + `insta` 快照；前端 Vitest + happy-dom，界面规则另加一层真实浏览器（Vitest browser 模式 + 系统 Chrome）。

## 测试分层

| 层级 | 范围 | 工具 |
|---|---|---|
| 单元 | lexer / parser / executor / handler 各函数 | `cargo test`、insta |
| 文法用例 | spec 中所有 `__Example:__` 与反例 | insta 快照 + 数据驱动 |
| 集成 | AST → 执行 → 响应 端到端 | `cargo test` + mock server（`httpmock`） |
| 前端单元 | store / composable / 工具函数 | Vitest |
| 前端组件 | 编辑器、请求/响应面板 | Vitest + @vue/test-utils |
| 端到端 | Tauri 命令、Web 路由、MCP 工具 | Vitest 集成 + Tauri mock |
| 前端界面规则 · 静态 | 模板与样式源码（按钮没绑事件、处理函数名写错、字面量颜色…） | Vitest（`src/ui-rules/`，`vue/compiler-sfc` 解析） |
| 前端界面规则 · 运行时 | 每个已挂载组件的每个按钮、console | Vitest + happy-dom（`*.audit.test.ts`） |
| 前端界面规则 · 浏览器 | 布局、遮挡、点击目标、键盘焦点、真实引擎 console | Vitest browser 模式 + 系统 Chrome（`*.browser.test.ts`） |

---

## Phase 0 — 脚手架（基线测试）

### P0-1 工作区可构建
- [ ] `cargo build --workspace` 成功
- [ ] `cargo test --workspace` 通过（占位 `tests it_works`）
- [ ] `pnpm install` 成功
- [ ] `pnpm build` 成功（desktop bundle 可生成）
- [ ] `cargo fmt --check` 与 `cargo clippy -- -D warnings` 通过

### P0-2 crate 骨架
- [ ] `http-core` lib 可被 `http-cli`、`http-web`、`http-mcp`、`src-tauri` 依赖
- [ ] release profile 配置生效（`opt-level=s`、`lto=true`）

---

## Phase 1 — Parser（spec 第 2~3 章）

### P1-1 Lexer token（spec 2.1~2.3）
- [ ] `alpha`：识别 A-Z / a-z
- [ ] `digit`：识别 0-9
- [ ] `identifier`：含 `alpha`、`digit`、`-`、`_`
- [ ] `input-character`：接受任意 unicode（中文、emoji）非 new-line
- [ ] `new-line`：分别识别 LF / CR / CRLF 三种
- [ ] `new-line-with-indent`：new-line 后跟 required-whitespace
- [ ] `whitespace`：SP / HT / FF
- [ ] `optional-whitespace` / `required-whitespace`

### P1-2 Lexer comment & separator（spec 2.4~2.5）
- [ ] `line-comment`：`#` 开头至行尾
- [ ] `line-comment`：`//` 开头至行尾
- [ ] `request-separator`：`###` 至行尾
- [ ] `request-separator`：`###` 带尾部注释 `### request comment`

### P1-3 Requests file（spec 3.1）
- [ ] 单请求无分隔符
- [ ] 多请求以 `###` 分隔
- [ ] 文件首尾允许多个 `###`
- [ ] 空/纯注释文件返回空 `RequestsFile`
- [ ] 连续多个 `###` 视为单分隔符

### P1-4 Request line（spec 3.2.1）
- [ ] 缺省 method 默认 `GET`
- [ ] 全部 9 个 method 识别：GET/HEAD/POST/PUT/DELETE/CONNECT/PATCH/OPTIONS/TRACE
- [ ] 缺省 http-version
- [ ] `HTTP/1.1` / `HTTP/2.0` 识别
- [ ] 非法 method（如 `FOO`）报错带位置

### P1-5 Request target（spec 3.2.1.1~3.2.1.4）
- [ ] `origin-form`：`/api/get` + 必须有 `Host` 头
- [ ] `absolute-form`：`http://example.com/api/get`
- [ ] scheme 缺省 `http`
- [ ] `https` scheme 识别
- [ ] `asterisk-form`：`*`
- [ ] authority：`host`、`host:port`、`[::1]`、`[::1]:8080`、`127.0.0.1:8080`
- [ ] `absolute-path` 多行续行（new-line-with-indent）拼接
- [ ] `query`：`?id=42` + 多行续行
- [ ] `fragment`：`#q=hello+world`
- [ ] unicode path / query / fragment（中文）

### P1-6 Headers（spec 3.2.2）
- [ ] 单 header：`From: user@example.com`
- [ ] 多 header
- [ ] field-value 前后 optional-whitespace 被 trim
- [ ] field-value 多行续行（new-line-with-indent）拼接
- [ ] field-name 含任意字符（除 `:`）
- [ ] 大小写不敏感（保存原值，比较时小写）

### P1-7 Message body（spec 3.2.3）
- [ ] in-place JSON body
- [ ] body 与 headers 之间必须空行
- [ ] in-place body 首尾空白被 trim（spec 4.2.2）
- [ ] `input-file-ref`：`< ./input.json` 引用外部文件
- [ ] file body 不 trim
- [ ] body 终止于 `<`、`<> `、`###`

### P1-8 Multipart form-data（spec 3.2.3.1）
- [ ] 单 multipart-field 含 headers + body
- [ ] 多 field 用 boundary 切分
- [ ] 结尾 boundary `--abcd--`
- [ ] field body 可为 `input-file-ref`
- [ ] 缺 `Content-Type: multipart/form-data; boundary=...` 报错

### P1-9 Response handler（spec 3.2.4）
- [ ] in-place：`> {% client.global.set("auth", response.body.token); %}`
- [ ] file ref：`> ./handler.js`
- [ ] in-place 不允许含 `%}`
- [ ] in-place 不允许含 `###`

### P1-10 Response ref（spec 3.2.5）
- [ ] `<> previous-response.200.json` 识别为 ResponseRef

### P1-11 Environment variables（spec 3.2.6）
- [ ] `{{host}}` 识别
- [ ] `{{ host }}` 带空白
- [ ] `{{ element-id }}` identifier 含 `-`
- [ ] 大小写敏感
- [ ] 出现在 path / header / body
- [ ] 未闭合 `{{host` 报错

### P1-12 Parser 错误恢复
- [ ] 单个请求解析失败不阻断后续请求
- [ ] 诊断含 line/col 与错误类别
- [ ] 全部 spec `__Example:__` 通过 insta 快照

---

## Phase 2 — Executor（spec 第 4.1~4.3 章）

### P2-1 变量替换（spec 4.4）
- [ ] `{{host}}` 替换为环境值
- [ ] 优先级：请求级 > 环境级 > 全局级
- [ ] 未定义变量保留原文 + 警告
- [ ] 变量值不二次编码
- [ ] 替换范围限于 path / header / body

### P2-2 编码（spec 4.1）
- [ ] path 非 ASCII percent-encode（`中文` → `%E4%B8%AD%E6%96%87`）
- [ ] query 非 ASCII 编码
- [ ] 已编码 `%20` 不二次编码
- [ ] 用户写 `%2520` 发出为 `%20`
- [ ] body 按 `Content-Type` 编码，缺省 UTF-8
- [ ] host 非 ASCII：IDNA/punycode 处理

### P2-3 空白修剪（spec 4.2）
- [ ] path 多行续行首尾 trim → `http://example.com/api/get`
- [ ] path 含 `%20api%20` 保留编码空格
- [ ] in-place body 整体首尾 trim → 仅 `message-body`
- [ ] file body 不 trim → `\nmessage-body\n` 完整发送

### P2-4 Multipart dispatch（spec 4.3）
- [x] 无 `filename` 的 part 作 string 发送
- [x] 有 `filename` 的 part 作 file 发送
- [x] boundary 正确拼装

### P2-5 执行集成（httpmock）
- [x] GET 200 → status/headers/body 捕获
- [x] POST JSON body 透传
- [x] multipart body 透传
- [x] 流式响应（chunked）捕获
- [x] 超时 / 连接错误 → 错误诊断
- [x] 请求耗时记录

### P2-6 Response ref 落盘
- [x] `<> path` 写入响应文件
- [x] 已存在文件可覆盖（按策略）

---

## Phase 3 — Response Handler（spec 第 4.5）

### P3-1 JS 沙箱
- [x] rquickjs 引擎初始化（feature `js-handler`）
- [x] 执行 `client.global.set("k","v")` 不抛错
- [x] 脚本运行超时终止
- [x] 脚本异常捕获为诊断

### P3-2 client API
- [x] `client.global.set` / `get` 跨请求持久化
- [x] `client.log` 输出捕获到日志
- [x] `client.assert(condition, msg)` 失败转诊断

### P3-3 response API
- [x] `response.status` 数字
- [x] `response.body` string（无 Content-Type）
- [x] `response.body` object（JSON 自动解析）
- [x] `response.headers.value(name)` 字符串
- [x] `response.headers.valueOf` 大小写不敏感

### P3-4 assert
- [x] `assert(status === 200, "ok")` 通过
- [x] assert 失败生成失败诊断 + 不阻断后续请求

### P3-5 file handler
- [x] `> ./handler.js` 从文件加载脚本
- [x] 文件不存在报错

### P3-6 集成
- [x] auth 请求 set token → 后续请求 header 引用 `{{token}}`
- [x] handler 修改后续请求行为

---

## Phase 4 — 前端 MVP

### P4-1 CodeMirror 语言包
- [x] `###` 分隔符 token 化（StreamLanguage `separator` tag）
- [x] `#` / `//` 注释 token（`comment` tag）
- [x] method 高亮（`method` tag + CSS class）
- [x] `{{var}}` 装饰（ViewPlugin + 已定义/未定义 CSS class）
- [x] 语法高亮快照（Vitest — 8 suites / 51 tests 全绿）

### P4-2 store
- [x] environment store 切换环境（dev/staging 默认 + addEnv/renameEnv/setVar/renameVar/resolve）
- [x] request store 解析 `.http` 文本 → blocks（splitRequests + currentBlock getter）
- [x] response store 接收执行结果（start/ok/fail/reset）
- [x] history store 持久化（localStorage + serialize/deserialize 可独立测试）

### P4-3 组件
- [x] 编辑器组件渲染文本（EditorPane.vue — CodeMirror 6 宿主）
- [x] Run 按钮触发当前请求执行（EditorPane 行内 ▶ 按钮，以及请求集合 / 响应面板里的执行按钮；`useRunCurrent.run()`)
  — MVP 时期的 `RequestToolbar.vue` 是从未被挂载的遗留组件，已删除
- [x] `Cmd+Enter` 快捷键（CodeMirror keymap.of Mod-Enter → useRunCurrent.run()）
- [x] 响应面板渲染 status/headers/body（ResponsePane.vue — Console / Request 两个页签）
- [x] 应用内对话框取代系统的 alert / confirm / prompt（`useDialogs` + `AppDialogs.vue`，16 处调用全部替换）
- [x] 环境变量编辑器 — 顶栏右上角「环境变量」按钮打开成一个标签页（`EnvironmentPane.vue`，和「设置」同一种工具页）：
      页签切换环境，新建 / 重命名 / 删除环境，添加 / 改名 / 改值 / 删除变量。原先没有入口的遗留组件
      `EnvironmentEditor.vue` 已按界面规范重写并删除（它曾经在例外清单里豁免全部静态规则）

### P4-4 平台适配
- [x] `tauri.ts` 调用 `invoke`（动态 import @tauri-apps/api/core + 可注入 mock invoke）
- [x] `http.ts` 调用 fetch + SSE（POST /execute + SSE stream parser + Bearer auth）
- [x] 接口签名一致（BackendAdapter 接口 + detectAdapter 工厂 + 类型测试）

---

## Phase 5 — 多端

### P5-1 http-web（axum）
- [x] `POST /execute` 执行请求
- [x] `GET /sse/execute` 流式响应
- [x] OpenAPI 生成（utoipa）— 手写 `serde_json::Value`，避免 utoipa 派生耦合
- [x] 鉴权（密码 / token）

### P5-2 http-cli
- [x] `http-client-pro run file.http` 执行首个请求
- [x] `--request <name>` 指定请求（按 `### name` 分隔符匹配，或 1-based 索引）
- [x] `--env staging` 切换环境（JetBrains `http-client.env.json` 格式）
- [x] `--json` 输出 JSON 结果（默认人类可读）

### P5-3 http-mcp（rmcp）
- [x] `list_requests` 工具列出文件请求
- [x] `run_request` 工具执行
- [x] `read_only` 模式禁止写方法
- [x] `safe_write` 允许 GET/HEAD/OPTIONS
- [x] `high_risk_write` 允许全方法

### P5-4 Docker
- [x] 镜像构建（多阶段 Dockerfile，release profile，最终 `debian:bookworm-slim`）
- [x] 健康检查端点（`GET /healthz`，无需 auth）

---

## Phase 6 — 打磨

### P6-1 历史
- [ ] 执行后入历史
- [ ] 重放恢复请求
- [ ] 历史搜索

### P6-2 响应 diff
- [ ] `<> ref` 命中时展示 diff
- [ ] JSON body 结构 diff

### P6-3 配置加密
- [ ] 导出加密配置
- [ ] 导入解密配置
- [ ] 桌面 safeStorage 路径

### P6-4 性能
- [ ] 大 `.http` 文件（10k 请求）解析 < 1s
- [ ] 大响应体（100MB）流式渲染不卡顿

---

## Phase 7 — JetBrains 官方 example 全兼容

> 差距编号 G1~G24 见 [plan.md](./plan.md) §7.0。测试文件位于 `crates/http-core/tests/`。
> 离线用例用 `httpmock`；公网用例集中在 `public_smoke_test.rs` 并标 `#[ignore]`。

### P7-1 Lexer：`//` 注释（G1）— `lexer_test.rs`（已落地，28 测试全绿）
- [x] `//TIP <p>...</p>` 识别为 `Line::Comment` — `slash_comment_without_space_is_still_a_comment`（+ 既有 `slash_slash_comment_line`）
- [x] `//` 后无空格（`//TIP`）同样识别 — `slash_comment_without_space_is_still_a_comment`
- [x] `###` 优先级高于 `//`（`### //x` 仍是 separator）— `separator_beats_slash_comment`
- [x] 缩进的 `//` 行按 `Line::Indented` 原样保留（Scripts example `{% %}` 块内的 JS 注释不丢行、不被当作文档注释吃掉）— `indented_slash_line_is_indented_not_comment`

### P7-2 Parser：doc tags（G2）— `parser_test.rs`（已落地）
- [x] `# @no-redirect` → `DocTag::NoRedirect`
- [x] `# @no-cookie-jar` → `DocTag::NoCookieJar`
- [x] `# @no-auto-encoding` → `DocTag::NoAutoEncoding`
- [x] `# @no-log` → `DocTag::NoLog`
- [x] `# @insecure` → `DocTag::Insecure`（curl 的 `-k`；`SendOptions::insecure_tls` →
      `danger_accept_invalid_certs`，自签证书的测试环境用）
- [x] Web 版请求分享 — 请求行「复制分享链接」把块源码 deflate+base64url 编码进链接 hash
      （不经服务器，容器重启不丢），打开链接开「分享：请求名」标签页、光标定位到该请求
      （`lib/share.ts` + `App.vue::openSharedRequest` + `EditorPane::share:goto`）；
      http-web 支持 `HTTP_WEB_STATIC_DIR` 同源托管 Web UI（API 路由优先，`serves_the_web_ui_…`）
- [x] `# @timeout 5000` → `DocTag::Timeout{millis:5000}`
- [x] `# @connection-timeout 1000` → `DocTag::ConnectionTimeout{millis:1000}`
  （以上六项集中在 `doc_tags_are_harvested_from_hash_comments`）
- [x] `// @no-redirect`（`//` 风格）同样识别 — `doc_tags_accept_slash_slash_comments`
- [x] tag 作用于其后紧邻的那个请求，不泄漏到下一个 `###` 块 — `doc_tags_apply_only_to_the_request_they_precede`
- [x] 普通注释（`# hello`）不产生 tag — `prose_comments_produce_no_tags`
- [x] `@name My Request` → `DocTag::Name`，并与既有 `### name` 语义一致 — `name_tag_becomes_the_request_name`（`@name` 优先于 `### name`）

### P7-3 Parser：裸 HTTP 版本（G3）— `parser_test.rs`（已落地）
- [x] `GET https://x/y HTTP/2` 解析成功，`http_version == Some("HTTP/2")` — `bare_http_version_forms_are_accepted`
- [x] `HTTP/1.1` / `HTTP/2.0` / `HTTP/3` 均接受 — `bare_http_version_forms_are_accepted`
- [x] `HTTP/x` 仍报错 — `malformed_http_version_is_a_diagnostic`（1 条 Parse 诊断、requests 为空）
- [x] `execute`：`HTTP/2` → `reqwest::Version::HTTP_2` — `dispatch_test.rs::send_options_from_tags_and_http2_version`；公网协商 `smoke_http2_is_negotiated_over_tls`

### P7-4 Parser：输出重定向（G4）— `parser_test.rs` + `dispatch_test.rs`（已落地）
- [x] `>> path.json` → `OutputRedirect{path, force:false}` — `output_redirect_keeps_the_path_verbatim`（镜像 GET.http `>> {{$historyFolder}}/my-response.json`）
- [x] `>>! path.json` → `OutputRedirect{path, force:true}` — `forced_output_redirect_sets_the_force_flag`
- [x] `>>` 行不再被吞入 message body（body 为 `None`）— `output_redirect_keeps_the_path_verbatim`
- [x] `>>` 与 `> {% %}` handler 可共存于同一请求 — `output_redirect_coexists_with_a_response_handler`
- [x] `>>` 与 `<> response-ref` / `< file` 可共存（无空行也不被吞）— `body_and_trailer_lines_survive_a_missing_blank_line`
- [x] 路径中的 `{{$historyFolder}}` 保持原文（替换发生在执行期）— `output_redirect_keeps_the_path_verbatim` + `runner_test.rs::history_folder_redirect_is_rooted_at_the_base_dir`
- [x] 落盘：`force=false` 且文件存在 → 写入 `name-1.json` — `dispatch_test.rs::output_redirect_non_force_appends_numeric_suffix`
- [x] 落盘：`force=true` 且文件存在 → 覆盖原文件 — `dispatch_test.rs::output_redirect_force_overwrites_existing_file`
- [x] 落盘：父目录不存在 → 自动创建 — `dispatch_test.rs::output_redirect_substitutes_env_and_creates_dirs`

### P7-5 Parser：前置请求脚本（G5）— `parser_test.rs`（已落地）
- [x] `< {% ... %}` 单行 → `pre_request_script = Some(Inline{..})` — `single_line_pre_request_script_is_inline`
- [x] `< {%` + 多行 + `%}` → 完整脚本被收集（含空行与缩进）— `multiline_pre_request_script_collects_every_line`（镜像 Loop/Scripts example）
- [x] `< {% ... %}` 不再被误判为 `MessageBody::FileRef` — `single_line_pre_request_script_is_inline`（body == None）
- [x] `< ./body.json` 仍是 `MessageBody::FileRef`（回归）— `angle_bracket_file_ref_is_still_a_body_reference`
- [x] 前置脚本 + 请求行 + body + 响应处理器 四段共存 — `body_and_trailer_lines_survive_a_missing_blank_line` + `example_files_test.rs::script_and_loop_examples_carry_their_pre_and_post_scripts`
- [x] 脚本内 `//` 注释行不被 lexer 提前吃掉（`{% %}` 区块内原样保留）— `multiline_pre_request_script_collects_every_line`（含 `// test data`）+ `lexer_test.rs::indented_slash_line_is_indented_not_comment`

### P7-6 Parser：多行响应处理器（G6）— `parser_test.rs`（已落地）
- [x] `> {%` ⏎ 多行 ⏎ `%}` → `ResponseHandler::Inline{script}` 含全部行 — `multiline_response_handler_collects_every_line`
- [x] 单行 `> {% ... %}` 回归不破 — `single_line_response_handler_is_still_inline`
- [x] 脚本体内的 `%` 与 `{` 不导致提前终止（仅行尾 `%}` 终止）— `multiline_response_handler_collects_every_line`（体含 `100 % 7`、`{a: 1}`）
- [x] `> ./handler.js` 文件引用回归不破 — `handler_file_ref_regression`
- [x] Loop/Scripts 两个 example 的 AST 用直接断言锁定（替代 insta 快照，见 P7-16）— `example_files_test.rs::script_and_loop_examples_carry_their_pre_and_post_scripts`

> 实施中修复的解析器缺口：`consume_headers` 原先只在行首为 `> ` / `<> ` / `>>` / `> {%` 时才停止收集 header，
> 导致紧随请求行、与请求行之间没有空行的 `< ./body.json`（无冒号）被当作非法 header 静默丢弃（`parse_header_field` 返回 `None`），body 变成 `None`。
> 修复：break 条件放宽为 `text.starts_with('>') || text.starts_with('<')`（header 不可能以这两个字符开头，安全），
> 使 `< file` body 起始行与各类 trailer 行都能正确交给 `parse_simple_body` / `parse_trailers`。
> 回归测试 `body_and_trailer_lines_survive_a_missing_blank_line` 锁定「无空行时 FileRef + Inline handler + `>>` redirect 三者均不被吞」。

### P7-7 动态变量（G7/G8）— `src/dynamic.rs` 内联单测（已落地）
- [x] `{{$uuid}}` → 合法 UUID v4 — `uuid_shape`
- [x] `{{$random.uuid}}` → 与 `$uuid` 等价 — `uuid_shape`
- [x] `{{$timestamp}}` → 10 位 unix 秒 — `timestamp_is_number`
- [x] `{{$isoTimestamp}}` → RFC3339（`2026-09-07T12:00:00Z` 形态）— `iso_timestamp_shape`
- [x] `{{$randomInt}}` / `{{$random.integer()}}` → `[0,1000)` 整数 — `random_integer_range`
- [x] `{{$random.integer(5,9)}}` → `[5,9]` 闭区间整数 — `random_integer_range`
- [x] `{{$historyFolder}}` → `<projectRoot>/.http-history`，目录被创建 — `history_folder_created`
- [x] `{{$projectRoot}}` → 绝对路径 — `history_folder_created`（断言以 project_root 为基）
- [x] 同一请求内两次 `{{$uuid}}` 产生**不同**值 — `uuid_shape`
- [x] 标识符含 `.` / `(` / `)` / `,` 时 `scan_env_var` 正确闭合 — `env.rs::dynamic_variable_scan`
- [x] 未闭合 `{{$uuid` 仍报错带位置 — `env.rs::substitute_undefined_preserved`（未定义/未闭合保留原文 + 警告）
- [x] `$jsonpath` 不当作动态变量 — `jsonpath_not_dynamic`；非 `$` 前缀不当作动态变量 — `non_dollar_not_dynamic`

### P7-8 变量作用域与 env 文件（G11/G21/G22）— `src/env.rs` 内联单测（已落地）
- [x] `load_env_files` 读 `http-client.env.json`（JetBrains `{"env":{"k":"v"}}` 格式）— `load_env_files_merges_private_and_shared`
- [x] `http-client.private.env.json` 覆盖同名键（私有优先）— `load_env_files_private_overrides_base`
- [x] 私有文件缺失时不报错 — `load_env_files_missing_base_errors_but_private_is_optional`、`private_sibling_naming`
- [x] `--env staging` 只取对应环境块 — `load_env_files_unknown_environment_errors` + `runner_test.rs`
- [x] 优先级：environment > global > file > request — `layer_precedence`
- [x] `VarValue::Json`：`request.variables.set("clients", [...])` 后 `get` 返回数组 — `handler_test.rs::glue_request_variables_set_captured_as_var_write`
- [x] JSON 值替换进文本：字符串直出、数字直出、对象/数组紧凑序列化 — `json_autoquote_string_value`、`json_number_bare`
- [x] 未定义变量保留 `{{name}}` 原文 + 警告诊断（回归）— `substitute_undefined_preserved`、`substitute_undefined_with_whitespace_preserved_verbatim`
- [x] 标识符含 `-`（`{{my-temp-variable}}`）可解析（回归）— `substitute_simple`、`substitute_with_internal_whitespace`

### P7-9 JSON 上下文自动引号（G24）— `src/env.rs` + `src/execute.rs` 内联单测（已落地）
- [x] `{"id": {{$random.uuid}}}` + `Content-Type: application/json` → `{"id": "…"}`（合法 JSON）— `execute.rs::prepare_json_body_autoquotes_string_dynamic_variable`
- [x] `{"id": "{{$random.uuid}}"}` → 不重复加引号 — `env.rs::json_string_value_inside_quotes_is_not_double_quoted`
- [x] `{"price": {{$random.integer()}}}` → 数字裸插，无引号 — `env.rs::json_number_bare`
- [x] `{"ts": {{$timestamp}}}` → 数字裸插 — `env.rs::json_number_bare`
- [x] 非 JSON Content-Type → 不加引号 — `env.rs::json_autoquote_string_value`（仅 JSON 上下文触发）
- [x] 字符串值内含 `"` / 换行 → 正确 JSON 转义 — `env.rs::json_autoquote_string_value`

### P7-10 JSONPath 与循环（G9/G10/G16）— `src/jsonpath.rs` + `src/execute.rs` 内联 + `runner_test.rs`（已落地）
- [x] `$.a.b` 单值 — `jsonpath.rs::child_path`
- [x] `$.arr[0]` 索引 — `jsonpath.rs::index_and_negative`
- [x] `$.clients..id` 递归下降 → `[1,2,3]` — `jsonpath.rs::recursive_descent_collects_all`、`descend_all`
- [x] `$.clients..firstName` → `["George","John","Eduardo"]` — `jsonpath.rs::recursive_descent_collects_all`
- [x] 路径不存在 → 空结果 + 警告诊断（不 panic）— `jsonpath.rs::no_match_empty`
- [x] `expand_iterations`：3 个多值模板 → 3 次迭代 — `execute.rs::expand_iterations_descendant_ids_produce_three_iterations`
- [x] 迭代 0 的 body 含 `"clientId": 1`，迭代 2 含 `"clientId": 3` — `execute.rs::expand_iterations_descendant_ids_produce_three_iterations`
- [x] 模板长度不一致 → 取最大值，短者取模循环 — `execute.rs::expand_iterations_multiple_templates_wrap_modulo`
- [x] 无 JSONPath 模板 → 恰好 1 次迭代 — `execute.rs::expand_iterations_no_jsonpath_template_is_single_empty`
- [x] `request.iteration()` 在 handler 中返回 0/1/2 — `handler_test.rs::glue_request_iteration_and_template_value`
- [x] `request.templateValue(0)` 返回当前迭代的 `clientId` — `handler_test.rs::glue_request_iteration_and_template_value`
- [x] httpmock 收到 3 次 POST，body 各不相同 — `runner_test.rs::loop_request_dispatches_once_per_jsonpath_match` + `example_files_test.rs::loop_example_runs_three_iterations_per_request`

### P7-11 x-www-form-urlencoded（G12）— `src/execute.rs` 内联单测（已落地）
- [x] 多行 `id = 999 &` ⏎ `value = content` → `id=999&value=content` — `format_urlencoded_multiline_pairs`
- [x] `%+` → `+`、`%=` → `=`、`%&` → `&`、`%%` → `%` — `format_urlencoded_escaped_ampersand_and_percent`
- [x] `fact = IntelliJ %+ HTTP Client %= <3` → `fact=IntelliJ+%2B+HTTP+Client+%3D+%3C3` — `format_urlencoded_escaped_ampersand_and_percent`
- [x] 空格编码为 `+`（form 规则），非 `%20` — `format_urlencoded_multiline_pairs`
- [x] key/value 两侧空白被 trim — `format_urlencoded_multiline_pairs`
- [x] 值内含 `&`（未转义）时按字面切分（与 JetBrains 一致）— `format_urlencoded_newline_separates_without_ampersand`
- [x] 非 urlencoded Content-Type 的 body 不受影响（回归）— `prepare_urlencoded_body_is_formatted`（仅 urlencoded 触发）
- [x] httpmock 断言收到的 `content-type` 与 body 字节 — `example_files_test.rs::post_example_runs_against_a_fake_httpbin`

### P7-12 Dispatch 差异化（G13）— `dispatch_test.rs` + `src/execute.rs` 内联（已落地）
- [x] 默认（无 tag）：3xx 被跟随（`Policy::limited`）— `redirect_followed_by_default_but_not_with_tag`
- [x] `@no-redirect`：301 原样返回，`Location` 头保留 — `redirect_followed_by_default_but_not_with_tag` + `example_files_test.rs::get_example_runs_against_a_fake_httpbin`（状态序列含 301）
- [x] `@no-cookie-jar`：`Set-Cookie` 不写入共享 jar — `no_cookie_jar_never_stores_or_replays_cookies`
- [x] 无 `@no-cookie-jar`：第二个请求自动带上第一个响应的 cookie — `cookies_shared_across_requests_in_jar`
- [ ] `@timeout 50` + 慢响应 → 超时错误诊断 —（**非 example 范围**：四个 example 均未使用 `@timeout`；tag 解析已由 `doc_tags_are_harvested_from_hash_comments` 锁定，离线超时用例从略）
- [x] `@no-auto-encoding`：非 ASCII target 原样上线 — `execute.rs::no_auto_encoding_tag_sends_target_verbatim`（`€uro` → 默认 `%E2%82%ACuro`、带 tag 原样）
- [x] 默认：非 ASCII query 被 percent-encode（回归）— `execute.rs::no_auto_encoding_tag_sends_target_verbatim`、`encode_path_basic`
- [x] `HTTP/2` 请求在 h2 mock/公网上协商成功 — `send_options_from_tags_and_http2_version` + `public_smoke_test.rs::smoke_http2_is_negotiated_over_tls`
- [x] client 按 opts 指纹复用（同 opts 两请求不重建 client）— `send_options_defaults_follow_redirects_and_cookie_jar`（SendOptions 指纹相等性）

### P7-13 JS 引擎 API（G14~G20）— `handler_test.rs` + `src/handler.rs` 内联（已落地）
- [x] `client.test("name", fn)` 通过 → `TestResult{passed:true}` — `glue_client_test_records_pass_and_fail`
- [x] `client.test` 内 `client.assert(false,"msg")` → `passed:false` + message — `glue_client_test_records_pass_and_fail`
- [x] `client.test` 内抛异常 → 捕获为失败，不中断后续 test — `glue_client_test_records_pass_and_fail`
- [x] 一个 handler 内多个 `client.test` 全部执行并各自记录 — `glue_client_test_records_pass_and_fail` + `example_files_test.rs`（Scripts 6 passed / 1 failed）
- [x] `client.assert(cond)` 无 message 时给出默认文案 — `glue_client_assert_outside_test_records_diagnostic`
- [x] 顶层 `assert(cond,msg)` 回归不破 — `handler_assert_pass_does_not_record_diagnostic`、`handler_assert_fail_records_diagnostic_continues_execution`
- [x] `client.global.clearAll()` 清空全部全局变量 — `glue_client_global_all_and_clear_all`
- [x] `client.global.clear("k")` 只清空指定键 — `glue_client_global_all_and_clear_all`
- [x] `client.global` 跨请求持久（headers 同理走 global 存储）— `handler_globals_persist_across_run_calls`、`runner_test.rs::globals_set_by_one_request_are_visible_to_the_next`
- [x] `client.exit()` 中断后续迭代 — `glue_client_exit_marks_runtime_without_error_diagnostic` + `runner_test.rs::client_exit_stops_remaining_requests`
- [x] `response.contentType.mimeType` == `application/json` — `glue_response_content_type_mimetype` + `handler.rs::content_type_parsing`
- [x] `response.contentType.charset` 解析 `; charset=utf-8` — `glue_response_content_type_mimetype` + `handler.rs::content_type_parsing`
- [x] `response.headers.valueOf("content-type")` 大小写不敏感 — `glue_response_headers_valueof_alias`、`handler_response_headers_value_case_insensitive`
- [x] `response.headers.valuesOf(name)` 返回数组 —（实现于 `handler.rs:789`；**非 example 范围**，无专用断言）
- [x] `response.body.hasOwnProperty("headers")` 可用（JSON 对象）— `handler_response_body_object_when_json` + Scripts example line 38 实跑
- [ ] `response.cookies()` 返回 cookie 列表 —（**未实现，非 example 范围**：四个 example 仅访问 `httpbin.org/cookies` URL，未调用该 JS API）
- [x] `request.method` / `request.url()` / `request.headers.valueOf()` — `glue_request_environment_and_body`
- [x] `request.body.tryGetSubstituted()` 返回替换后的 body 文本 — `glue_request_environment_and_body`
- [x] `request.environment.get("secret")` 读到私有 env 值 — `glue_request_environment_and_body`
- [x] `request.variables.set/get` 在前置脚本中生效并影响本次请求 — `glue_request_variables_set_captured_as_var_write` + `runner_test.rs::pre_request_script_variables_reach_the_wire`
- [x] `crypto.sha256().updateWithText("abc").digest().toHex()` == 已知向量 — `glue_crypto_sha256_chain_matches_vector` + `handler.rs::hash_and_hmac_vectors`
- [x] `crypto.hmac.sha256().withTextSecret("k").updateWithText("m").digest().toHex()` == 已知向量 — `glue_crypto_hmac_sha256_chain_matches_vector` + `handler.rs::hash_and_hmac_vectors`（RFC 4231）
- [x] `.toBase64()` 输出正确 —（实现于 `handler.rs:1091 __native.hexToBase64`；**非 example 范围**）
- [x] `sha512` / `sha1` / `md5` 各一条已知向量 — `handler.rs::hash_and_hmac_vectors`
- [x] 全局 `jsonPath(response.body, "$.json.balance")` 返回值 — `glue_jsonpath_extracts_nested_value`
- [x] `jsonPath` 多值 → JS 数组 — `glue_jsonpath_extracts_nested_value`
- [x] ESM：`import {makeSignature} from "./my-utils"` 在前置脚本中可用 — `glue_esm_import_resolves_and_calls_module_function` + `handler.rs::import_specifier_recognition`、`resolve_module_finds_js_sibling` + Scripts example 实跑
- [x] ESM：`import {findSignature} from "./my-utils"` 在响应处理器中可用 — `glue_esm_import_resolves_and_calls_module_function` + Scripts example 实跑
- [x] 省略 `.js` 扩展名可解析；模块文件缺失 → 诊断 — `handler.rs::resolve_module_finds_js_sibling`、`glue_esm_import_resolves_and_calls_module_function`
- [x] 脚本内 `{{var}}` 被替换后再求值 — `handler_test.rs` 各 glue 用例（脚本经 env 替换后执行）
- [x] ES6：`let`/`const`/箭头函数/模板字符串/解构 均可用 — 全部 `glue_*` 用例均以 ES6 书写
- [x] 脚本运行超时仍被中断（回归）— `handler_script_timeout_terminates_infinite_loop`

### P7-14 Runner 批量执行（G23）— `runner_test.rs`（11 测试全绿）
- [x] `run_file` 顺序执行文件内全部请求 — `runs_every_request_in_file_in_order`
- [x] `client.global` 跨请求持久（请求 A set → 请求 B `{{k}}` 可读）— `globals_set_by_one_request_are_visible_to_the_next`
- [x] `FileReport.tests_passed` / `tests_failed` 统计正确 — `failed_test_is_counted_and_later_requests_still_run`
- [x] 单请求失败不阻断后续请求 — 同上
- [x] 每个请求的 `>>` / `<>` 各自落盘 — `output_redirects_are_written_for_each_request`、`history_folder_redirect_is_rooted_at_the_base_dir`
- [x] 前置脚本 → 迭代展开 → dispatch → handler 的调用顺序正确 — `pre_request_script_variables_reach_the_wire`、`loop_request_dispatches_once_per_jsonpath_match`
- [x] `client.exit()` 中止后续请求 — `client_exit_stops_remaining_requests`
- [x] `RunOptions.request` 过滤（名称 / 1-based 序号）— `request_filter_selects_by_name_or_position`
- [x] `<>` handler 的相对路径按 `.http` 文件所在目录解析 — `run_file_resolves_handler_refs_next_to_the_http_file`
- [x] 循环变量的 JSON 值可来自 env 文件的 File 层 — `loop_reads_json_values_from_the_environment_file_layer`

### P7-15 CLI 接线 — `crates/http-cli/tests/cli_test.rs`（19 测试全绿）
- [x] `run file.http` 默认跑全文件（不再是首个请求）— `run_executes_every_request_in_the_file_by_default`
- [x] `--request <name|index>` 过滤仍生效（回归）— `run_with_request_name_selects_named_request` + `select_*` 单测
- [x] 输出含每条 test 的 `✓/✗` 与汇总行 — `print_report_human`（stdout 不便在进程内捕获，靠 example 实跑人工核对）
- [x] `tests_failed > 0` → 退出码 1；全通过 → 0 — `run_exits_non_zero_when_a_client_test_fails`
- [x] `--json` 输出可反序列化的 `FileReport` — `FileReport`/`IterationReport` 均 `#[derive(Serialize, Deserialize)]`
- [x] `--env dev` 加载 example 目录下的 env 文件 — `run_with_env_substitutes_variables` + `load_env_*` 单测

### P7-16 四个 example 端到端（离线）— `example_files_test.rs`（9 测试全绿）
- [x] `example/GET.http`：12 个请求全部解析成功、0 诊断错误
- [x] `example/POST.http`：4 个请求全部解析成功（含 multipart `< ./request-form-data.json`）
- [x] `example/RequestWithLoop.http`：2 个请求 → 分别展开 3 次迭代
- [x] `example/RequestWithScripts.http`：9 个请求全部解析成功（末尾裸 `###` 不产生请求）
- [x] 用 httpmock 替换 host 后逐请求执行，内嵌断言全部通过（Scripts 的"Failed test"用例**预期失败**：`tests_passed == 6 / tests_failed == 1` 且 `!report.ok()`）
- [x] fixtures 存在：`http-client.env.json`、`http-client.private.env.json`、`request-form-data.json`、`my-utils.js`
- [x] AST 关键字段用直接断言锁定（名称/标签/续行 query/`>>`+`>>!`/HTTP/2/multipart FileRef/前后置脚本计数）替代 insta 快照 —— 快照对 12+9 个请求噪声过大，改为可读断言：`get_example_keeps_names_tags_continuations_and_redirects`、`post_example_keeps_the_multipart_file_part`、`script_and_loop_examples_carry_their_pre_and_post_scripts`
- [x] 运行级：`get_example_runs_against_a_fake_httpbin`（状态序列 `[200×4, 301, 200×7]`，`@no-redirect` 生效，`.http-history/` 两个落盘文件）、`post_example_runs_against_a_fake_httpbin`、`loop_example_runs_three_iterations_per_request`（6 迭代 / 6 tests / 6 logs）

> 离线跑发现的真实缺口：JetBrains 惯例把 scheme 一并放进变量（`GET {{host}}/get`，`host = "https://httpbin.org"`）。
> 原实现先拼默认 `http://` 再替换，得到 `http://http://127.0.0.1:PORT/get`。
> 修复：`execute.rs::build_url` 在替换后对 authority 做 `split_once("://")`，前缀通过 `is_scheme`（RFC 3986）校验时内嵌 scheme 优先；
> 单测 `host_variable_may_carry_its_own_scheme` 覆盖「变量自带 scheme / 裸 host 用默认 scheme / 请求行显式 scheme 不被覆盖」三种情形。

### P7-17 公网 smoke（`#[ignore]`）— `public_smoke_test.rs`（8 测试，实连 httpbin.org 全绿，16.43s）
运行方式：`cargo test -p http-core --features js-handler --test public_smoke_test -- --ignored --test-threads 1`
- [x] `httpbin.org/get` 200 + `Content-Type: application/json` — `smoke_http2_is_negotiated_over_tls`
- [x] `httpbin.org/post` JSON → `.json` 字段回显 — `smoke_json_post_is_echoed`
- [x] `httpbin.org/post` form / multipart → 由 `smoke_post_example` 全文件覆盖（含 `< ./request-form-data.json`）
- [x] `httpbin.org/status/301` + `@no-redirect` → 301 — `smoke_no_redirect_tag_keeps_the_3xx`
- [x] `httpbin.org/cookies` + Cookie 头 → `.cookies` 回显 — `smoke_cookies_are_echoed_from_the_header`
- [x] `httpbin.org/get HTTP/2` → TLS+ALPN 协商为 h2 — `smoke_http2_is_negotiated_over_tls`
- [x] `run_file(example/GET.http)` 全绿（12 请求 + `.http-history` 落盘）— `smoke_get_example`
- [x] `run_file(example/POST.http)` 全绿 — `smoke_post_example`
- [x] `run_file(example/RequestWithLoop.http)` 全绿（6 次迭代 / 6 tests passed）— `smoke_loop_example`
- [x] `run_file(example/RequestWithScripts.http)`：6 passed / 1 failed（"Failed test"），`!report.ok()` — `smoke_scripts_example`

---

## 界面审查规则（不依赖 AI）

界面问题——按钮没绑事件或点了没反应、元素重叠、被裁切、点不到、console 报错、键盘焦点丢失——不靠人盯，
也不靠 AI：四层规则在 `pnpm test`、`pnpm ui:check` 和 CI 里跑。怎么写界面才过得了这些规则，见项目技能
[`.zcode/skills/ui-ux/SKILL.md`](./.zcode/skills/ui-ux/SKILL.md)。

### 入口

| 命令（在 `apps/desktop` 下） | 跑什么 | 用时 |
|---|---|---|
| `pnpm test` | 单元测试 + 界面静态规则 + 运行时审计（712 tests / 50 files） | 约 20 秒 |
| `pnpm test:ui` | 界面规则 · 真实浏览器（176 tests） | 约 45 秒，需要本机 Chrome |
| `pnpm ui:check` | 界面规则全套：静态规则 + 运行时审计 + 浏览器 | 约 55 秒 |

CI（`.github/workflows/ci.yml`）在 `pnpm --filter desktop test` 之后跑 `pnpm --filter desktop ui:check`，
浏览器用 runner 自带的 Google Chrome（不下载 Chromium；可用环境变量 `UI_BROWSER_CHANNEL` 换成 `chromium` / `msedge`）。

### 第一层：静态规则 — `src/ui-rules/`

用 `vue/compiler-sfc` 解析所有 `.vue` / `.css` / `.ts`，不启动应用。16 条规则，每一条都在 `rules.test.ts` 里
用一段明知有问题的源码验证过「它抓得住」，并对真实源码断言零违规。

| 规则 id | 查什么 |
|---|---|
| `button-has-click` | `<button>` 没有绑定 `@click` |
| `handler-exists` | `@x="expr"` 里的处理函数在 `<script setup>` 里不存在（拼写错误） |
| `unresolved-component` | 模板里用了没有导入的组件 |
| `icon-button-name` | 图标按钮没有 `aria-label` / `title` |
| `clickable-keyboard` | 可点击的非按钮元素不能键盘操作 |
| `button-shared-class` | 按钮没有用共享类（`.btn` / `.icon-btn` / `.menu-item` / `.link-btn`） |
| `form-label` | 表单控件没有标签 |
| `css-color-literal` | 样式里写了字面量颜色（`global.css` 是定义处，不受限） |
| `css-transition-all` | `transition: all` |
| `css-z-index-token` | `z-index` 不是 `var(--z-dropdown)` / `var(--z-modal)` |
| `css-fixed-position` | 组件里写了 `position: fixed`（浮层统一走 `.menu` / `BaseModal`） |
| `css-focus-outline` | 在 `:focus` / `:focus-visible` 上写 `outline: none` |
| `css-shared-redefine` | 在组件里改共享类的外观 |
| `css-undefined-token` | 用了没有定义的 `var(--x)` |
| `native-dialog` | 调用系统的 `alert` / `confirm` / `prompt` |

### 第二层：运行时审计 — `src/**/*.audit.test.ts`

审计器在 `src/test/audit.ts`。把一个组件挂到 happy-dom，走到某个状态，然后对**每个可用的按钮**：
记一份快照（DOM、Pinia 状态、localStorage、发出的事件、焦点、观察点）→ 点它 → 再记一份 → 断言至少一样东西变了。
按钮打开的新弹层（菜单、对话框）里的按钮会递归审计。全程捕获 `console.error` / `console.warn`、`window` 的 `error`、
`unhandledrejection` 和 Vue 的 `warnHandler` / `errorHandler`，要求一片安静。

11 个审计文件（`TitleBar` / `EditorTabBar` / `WorkspaceSidebar` / `RequestPanel` / `ResponsePane` / `UpdateDialog` /
`AppDialogs` / `SettingsPane` / `EditorPane` / `EnvironmentPane` / `App`）共 90 个用例，覆盖这些组件的默认、空、有数据、弹层打开等状态；
审计器自己有 12 条自检（`src/test/audit.test.ts`）。

### 第三层：浏览器规则 — `src/**/*.browser.test.ts`

happy-dom 没有布局引擎，量不了东西。这一层把整个 `App` 挂进真实 Chrome（Vitest browser 模式 + Playwright 驱动系统 Chrome），
对每个界面状态跑 `src/test/browser/audit.ts` 的 `auditLayout()`：

| 问题类型 | 含义 |
|---|---|
| `overlap` | 文字、按钮、原生控件两两之间有交集（超过 1px 且不小于较小面积的 2%） |
| `clipped` | 可点的元素被视口或 `overflow: hidden` 的容器切掉一块 |
| `out-of-view` | 菜单、对话框没有完整落在视口里 |
| `text-clip` | 文字被裁切却没有省略号 |
| `overflow` | 整页出现横向滚动 |
| `small-target` | 可点的元素实际可点范围小于 24×24 |
| `unreachable` | 可点元素的中心点被别的东西挡住；对话框的遮罩没盖住整个窗口 |
| `console` | 真实引擎里的报错（含页面异常、资源加载失败） |

「看得见的范围」= 祖先裁切之后，再扣掉盖在上面的**钉住的条**（`position: sticky` 的吸顶表头、吸底操作栏）：
被它盖住的那部分等同于滚出了可视区，滚一下就露出来，不算重叠也不算点不到。这份容忍有底线——条必须给同一滚动区
至少留出三行高的可见地方，盖得更多的不是条而是一堵墙，照常报。`App.browser.test.ts` 里有一条规则自检守着这两条边界
（留够地方不报、盖住大半要报、根本不是钉住的板子要报）。

另有一组键盘场景用真实的键盘事件确认：Esc 关闭菜单和对话框并把焦点还给触发元素、Tab 走得到标题栏 / 侧栏 / 目录树 / 标签页、
对话框开着时焦点出不去、回车能打开对话框和菜单。

覆盖面（`src/App.browser.test.ts`，167 个用例）：深色 / 浅色 × 1200×800 / 800×600 × 标签栏在上 / 左 / 右 ×
空白 / 打开文件 / 执行过请求（36 种组合）；17 个对话框状态；4 种右键菜单分别贴着窗口四角弹出；设置页 5 个分区；
环境变量页 8 种状态（空环境、长名称和长值、名称重复、环境很多、没有环境、变量很多、两个对话框）；9 个键盘场景；
以上在字号调到最大（18px）时再跑一遍主界面、设置页、对话框和环境变量页（写死高度的容器这时最容易装不下随字号变大的控件）。

### 第四层：真实环境点击审计 — `src/App.plain.browser.test.ts`

前两层里的「按钮点了有效果」都跑在替身上：文件系统永远可用、永远成功。于是有一类问题它们天生看不见——
**按钮依赖的能力在当前环境里根本不存在**。真实出过的事：「工作区」右上的加号（引入文件夹）在浏览器调试模式（`pnpm dev`）下
点了没反应，因为那里没有文件系统，处理函数开头一句 `if (!fs) return;` 就回来了；用户手点才发现。

这一层像 `pnpm dev` 一样运行：把整个 App 挂进真实 Chrome，**不替换文件系统和更新检查**（它们自己会探测有没有桌面壳），
只替换需要后端和 Tauri IPC 的最底层，然后对每个可用的按钮真的点一下。环境变量页不依赖文件系统和后端，在这里被整页点到。7 种状态：

| 状态 | 审计什么 |
|---|---|
| 首次启动、打开了一个请求示例 | 整页所有按钮，往下追两层（标题栏、示例菜单、设置页、环境变量页、编辑器里的行内运行按钮…） |
| 示例标签页 / 未命名标签页的右键菜单 | 菜单里的每一项，以及它们点开的东西（「保存」「另存为…」「关闭」…） |
| 标签栏空白处、目录树空白处的右键菜单 | 「新建标签页」「标签页设置…」「引入文件夹」 |
| 编辑器里的右键菜单 | 「复制」「复制为 cURL」（复制成功时界面上没有变化，用透传的剪贴板观察点确认） |

规则和第二层相同：点了必须至少有一样东西变化；在弹层里，「只把弹层关掉」不算效果。右键菜单靠点击走不到，所以单独准备「菜单开着」的状态。
这一层建好之后报出来并已修掉的静默按钮：「引入文件夹」（加号和菜单项）、「另存为…」、「打开文件」（Ctrl+O）、
五个「保存」入口（两处快捷键处理、标签页右键菜单、「未保存的更改」和「标签页数量已达上限」两个对话框里的「保存」——
对话框里这两个原本还会把「没保存」当成「保存成功」，接着把标签页关掉）。现在它们在没有桌面壳时会弹出说明，
保存失败时会弹出原因和下一步（见下面约定的第 16、17 条）。

文件里还有两条**防空转**的断言，和审计本身一样重要：

- **审计器自检**：挂一个明知「绑了处理函数却不生效」的按钮，审计器必须把它报出来。审计器自己失效时，这一条先红。
- **非空转**：每个状态必须断言「确实审计到了按钮」（限定菜单的状态还必须审计到的全是菜单项）。
  右键点在注释行上时菜单不会弹，状态就会「一个条目都没查却通过」。

这一层做出来时顺带查出审计器自身两个会让整套检查空转的缺陷（都已修，并各有一条自检守着）：

| 缺陷 | 后果 | 修法与守着它的自检 |
|---|---|---|
| 审计器按事件名区分「原生点击事件」和「组件自己发出的事件」，名单里没有真实浏览器点击时带出的遗留事件 `DOMActivate` | 在浏览器里**每个**按钮都被判成「点了有效果」 | 改成按「第一个参数是不是 `Event` 实例」判断，不再维护名单；`App.plain.browser.test.ts` 的审计器自检 |
| CodeMirror 的样式类名是挂载时按全局计数器生成的（ͼp、ͼq…），快照原样带着它 | 「点击后的界面」和「按 Esc 关掉后的参照」永远不相等，「只把弹层关掉不算效果」这条规则从不触发（happy-dom 里也一样） | 比较快照前抹掉这类类名；`AuditHost.vue` 里带一个每挂一次都变的类名，由 `audit.test.ts` 的弹层用例守着 |

这两个缺陷加上前面说的空转状态，共同点是：**规则失效时测试不会红，只会永远绿**。所以约定第 18 条要求每个审计状态都带上
「确实审计到了按钮」的断言，审计器的每次改动都要过它自己的自检。


### 约定（规则按这些判断，写界面时照着来）

1. `<button>` 必须绑定 `@click`，处理函数必须真实存在；图标按钮必须有 `aria-label`。
2. 外观用共享控件类（`src/styles/controls.css`），其余样式只用设计令牌（`src/styles/global.css`）：
   不写字面量颜色、`transition: all`、字面量 `z-index`。
3. 菜单只走 `useContextMenu()`，对话框只走 `BaseModal`；全局的提示 / 确认 / 输入用 `showAlert` / `showConfirm` / `showPrompt`。
   组件里不写 `position: fixed`，不用系统的 `alert` / `confirm` / `prompt`。
4. 对话框里只做「关掉它」这一件事的按钮，只允许是「取消」、查看类的「关闭」「确定」。会做事的按钮必须真的做事——
   审计会把它和「直接按 Esc 关掉」的结果做比较。破坏性操作用 `.btn-danger` / `danger: true`。
5. 「现在不能做」用 `:disabled` 表达，不要让按钮可点但没反应。
6. 「当前选中」用 `aria-selected` / `aria-current` / `aria-checked`（不要用 `aria-pressed`）；
   审计据此跳过「点当前项本来就不该有反应」。
7. 点击目标不小于 24×24。视觉上更小的按钮用伪元素把命中区域撑回去。
8. 固定定位的浮层不会被祖先的 `overflow: hidden` 裁掉，普通元素会：可点的东西不要放在 `overflow: hidden` 容器的边缘。
9. 菜单项要打开对话框时先收起菜单，否则菜单会留在对话框后面，对话框关掉后焦点也回不到那一行。
10. 效果不在界面上的按钮（复制到剪贴板、调用后端），在审计里用 `probes` 给出观察点；确实没有效果的按钮登记在 `inert` 里
    并写明原因（它哪天有了效果，审计会反过来提醒删掉这条登记）；预期中的 `console.error` 用 `expectedOutput` 逐条写明。
    「只是把弹层关掉」也算正确的按钮（提示框里唯一的「确定」、查看类的「关闭」）用 `dismiss` 登记并写明原因，
    能用 `when` 限定就限定（`onlyButtonOfDialog`：整个对话框只有这一个按钮）——确认框里的「确定」必须真的做事。
11. 例外一律写进 `src/test/ui-allowlist.ts`（或元素上的 `data-ui-allow-overlap` / `data-ui-allow-clip` / `data-ui-small-target`），
    每条带原因。**每条例外都必须仍然挡住某个问题**：静态清单由 `rules.test.ts` 检查，浏览器清单由 `App.browser.test.ts`
    末尾的过期自检检查。问题修好了要同时删掉例外。
12. 每条规则都要有自检：新增规则时，先写一段「明知有问题」的源码或夹具，证明它抓得住，再对真实源码跑。
    整套规则做过十七项变异验证，每一项都被对应的层报了出来。最初的五项：去掉某个按钮的 `@click`、把处理函数名写错、
    加一个重叠的绝对定位元素、加一句 `console.error`、恢复一处原生 `confirm`。第四层建好后补做的四项：把「引入文件夹」改回
    静默 `return`（3 个状态报出，含右键菜单里的那一项）、把右键菜单的「保存」改成静默返回（1 个状态报出）、去掉快照里的
    类名归一化（审计器自检 2 条失败）、改回按事件名计数（浏览器的审计器自检失败）。环境变量入口做好后补做的八项：
    「添加变量」点了什么都不做（行为测试 2 条 + 审计 2 个状态）、顶栏按钮不绑事件（静态规则 + 审计 + 行为测试）、
    `App.vue` 不接顶栏发出的事件（App 审计 5 条）、删除变量不确认（行为测试）、去掉页签文字的行高（浏览器规则报文字被裁）、
    去掉「内容区太矮就不钉住」（浏览器规则在 800×600 + 18px 报重叠）、去掉规则对钉住的条的容忍（3 个场景报重叠）、
    去掉容忍的底线（规则自检失败）。
13. 浏览器测试的三个坑：`vi.mock` 必须写在测试文件里（放进单独的模块，浏览器模式下工厂不会执行，被 mock 的模块变成空对象）；
    `page` / `userEvent` 从 `vitest/browser` 导入，不要从 `@vitest/browser-playwright` 导入（那是给 Node 的入口，在页面里加载会报错）；
    不要给浏览器用例配失败截图（`screenshotFailures: false`），避免生成二进制产物。
14. 审计类用例每次点击都重新挂载，比普通用例慢：文件开头写 `vi.setConfig({ testTimeout: 60_000 })`；
    同一个文件里的审计要顺序跑（它们共用 `document`），报告缓存后给后面的断言复用。
15. 控件高度（`--control-h-*`）和带 `--font-scale` 的字号会随设置里的字体大小变大。随字号缩放的控件不要放进高度写死的容器，
    否则字号调到 18px 时会撑出去——外壳容器的高度也要乘缩放（`calc(36px * var(--font-scale, 1))`）。
    浏览器规则会在字号 18px 下把主界面、设置页和全部对话框再跑一遍。
16. **用户触发、要用文件系统的操作，一律从 `requireFs(功能名)` 取文件系统**（`src/composables/useFileSystem.ts`）；
    保存走 `saveWithFeedback()`。不要在界面代码里写 `if (!fs) return;` 或直接调 store 的 `saveTab()`：
    浏览器调试模式下那是一个点了没反应的按钮，不看返回值时还会把「没保存」当成「保存成功」。
    界面内部的读取（展开目录、取缓存）不受此限，它们拿不到时本来就该跳过。
17. **失败要告诉用户。** `catch` 里只 `console.error` 而不弹提示，等于没处理：用户什么也看不到。
    确实要留给排查用的那条 `console.error` 可以保留，但审计里要用 `expectedOutput` 写明原因（例如「选择框打不开」）。
18. **审计自己也要被审计。** 每层规则都有「明知有问题」的自检；写新的审计状态时必须同时断言它真的审计到了按钮。
    「通过」可能只是因为什么都没查到——这一层建立时，右键菜单状态就曾经一个条目都没审计到却全部通过。
19. **工具页（设置、环境变量）是特殊的标签页**：store 里加一种 `type`，用 `openXxx()` 打开（已开着就切回去），
    `App.vue` 里按 `isXxxActive` 用 `v-if` 切换面板。工具页不占标签页容量，「关闭全部 / 关闭其它」也不会关掉它
    （`isToolTab`），会随会话恢复。
20. **钉住的条（`position: sticky`）要给滚动区留地方**：至少留出三行高的可见范围，否则它会把上面的内容全盖住。
    滚动区可能很矮时（最小的窗口 + 最大的字号），用容器查询在太矮的时候取消钉住（`.scroll-area { container-type: size }`
    + `@container (max-height: 15em)`），让它回到列表后面的正常位置。给规则加容忍时同理：每条边界都要有一条自检走到。
21. **触发元素没了，焦点要有地方去。** 删掉一行、按钮变成禁用，都会让焦点掉到 `<body>`。等界面更新完
    （`await nextTick()`）把焦点接到下一步要去的地方：添加框、当前页签。
22. 写测试时的一个坑：`@vue/test-utils` 的 `setValue` 会连 `change` 一起触发，而浏览器里 `change` 要等失焦或回车。
    测「输入过程中还不提交」（改名草稿、防抖）要只触发 `input`：设 `element.value` 再 `trigger('input')`。

---

## 测试数据组织

```
crates/http-core/
├── src/                        # 细粒度特性的单测就地放在各模块的 #[cfg(test)] 中
│   ├── dynamic.rs              # P7-7 $uuid/$random.*/$timestamp/$isoTimestamp/$historyFolder
│   ├── env.rs                  # P7-8 env 文件分层 + P7-9 JSON 值自动加引号
│   ├── jsonpath.rs             # P7-10 JSONPath 求值
│   ├── execute.rs              # P7-6 host 变量自带 scheme、P7-10 迭代展开、P7-11 urlencoded
│   └── parser.rs / lexer.rs    # P7-1 doc tags、P7-3 前置脚本、P7-5 多行 handler、P7-12 `>>`
└── tests/
    ├── snapshots/                    # insta（由 handler_env_recovery_test 生成）
    ├── lexer_test.rs                 # P1-1~P1-2
    ├── parser_test.rs                # P1-3~P1-11
    ├── headers_body_test.rs          # P1-*
    ├── multipart_test.rs             # P1-*
    ├── execute_test.rs               # P2-1~P2-4
    ├── dispatch_test.rs              # P2-* / P7-9 SendOptions / P7-4 `>>` 落盘
    ├── handler_test.rs               # P3-1~P3-6 + P7-13（client.test/crypto/jsonPath/ESM/request.*）
    ├── handler_env_recovery_test.rs  # P3-*（insta 快照）
    ├── runner_test.rs                # P7-14
    ├── example_files_test.rs         # P7-16
    └── public_smoke_test.rs          # P7-17（全部 #[ignore]）

crates/http-cli/tests/cli_test.rs     # P7-15
example/                              # 四个 JetBrains 官方 example + fixtures（env/private.env/request-form-data.json/my-utils.js)

apps/desktop/src/
├── ui-rules/                         # 界面静态规则：engine.ts（16 条）+ rules.test.ts（20 条自检 + 真实源码零违规 + 例外清单不过期）
├── test/                             # 测试夹具：mount（挂载与等待）/ vfs（内存文件系统，代替三份近似的 fs mock）
│   │                                 #   / ui-allowlist（界面例外清单）/ events / clipboard / dom
│   ├── audit.ts                      # 运行时审计器（第二、四层共用）
│   ├── audit.test.ts                 # 审计器自己的 12 条自检（明知有问题的夹具必须被报出来）
│   ├── fixtures/                     # 审计与弹层用的宿主组件（AuditHost / MenuHost / ModalHost / SecondModal / EphemeralModalHost）
│   ├── dialogs.ts                    # 挂 AppDialogs（全局对话框的宿主），供需要它的组件测试使用
│   └── browser/                      # 浏览器规则：audit.ts（规则本体）/ app.ts（挂整个 App）/ scenarios.ts（界面场景：对话框 / 菜单 / 设置页 / 环境变量页 / 键盘）
│                                     #   / interact.ts（点击与取元素）/ bridge.ts（场景与 mock 之间的桥）/ output.ts（console 与资源错误）
├── **/*.test.ts                      # store / composable / 工具函数 / 组件的单元测试
├── **/*.audit.test.ts                # 运行时审计（11 个文件，90 个用例）
├── App.browser.test.ts               # 浏览器规则（167 个用例：166 个界面状态 + 1 条规则自检）
└── App.plain.browser.test.ts         # 真实环境点击审计：不替换文件系统，每个按钮真点一遍（9 个用例，7 种状态）
```

> 计划里原本设想为每个 P7 特性单开一个 `*_test.rs`；实施时改为「细粒度特性 → 模块内联单测，跨模块行为 → 既有集成测试文件」，
> 避免十余个只含两三个用例的小文件。测试数量与覆盖面不变（`cargo test --workspace --all-features` 全绿）。

## TDD 流程约定

1. **Red**：写测试，`cargo test` 失败
2. **Green**：最小实现让测试通过
3. **Refactor**：重构并保持绿色
4. **Commit**：每个绿 → 单独 commit（粒度：一个测试用例 + 其实现）
5. **快照**：insta 自动接受前必须人工 review diff
