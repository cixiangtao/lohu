# Lohu 关键功能 TODO

截至 2026-12-14，dsh 对标清单共 **123 项**，已覆盖 **43 项**。剩余 **80 项**中，29 项部分覆盖、49 项待做、2 项待验。[按领域查看](#parity) · [验收记录](#accepted) · [上游索引](dsh-inventory.md)

<a id="schedule-plan"></a>

## P0 · 让已有定时任务可以修改和试跑

[A12](#a12) 已支持创建、暂停、恢复、删除和查看历史。现在移除模型连接后，依赖它的任务无法再调用模型。**先让用户在原任务里换模型，保留过去的运行记录。** [A13](#a13) 是唯一的 P0，按以下四步验收。

| 顺序 | 用户操作             | 验收条件                                                                                                                                                                                |
| ---- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 修复并编辑原任务     | 暂停一条有历史的任务，移除连接，在另一个工作区打开编辑。回显任务自己的配置，提示重选模型，允许修改名称、指令、时间和时区。重启后 ID、工作区、历史和暂停状态不变，当前会话的模型也不变。 |
| 2    | 立即运行一次         | 使用已保存的配置创建一个 Work，可从回执打开结果或查看失败原因。重复点击只触发一次，暂停状态和下次执行时间不变，一次性任务仍按原计划触发。                                               |
| 3    | 回查单条任务         | 在详情中核对模型、工作区、时区和下次执行时间。历史可区分手动和定时触发，修改配置后仍能打开以前的 Work。                                                                                 |
| 4    | 设置更灵活的重复周期 | 支持 RFC 5545 重复规则，验证跨夏令时、结束日期和重启后只补发一次。已有固定时刻和五字段 cron 任务继续按原计划运行。                                                                      |

编辑弹窗沿用[工作台规范](../DESIGN.md)，检查键盘焦点、取消、保存失败后的输入保留，以及深色和 320 px 窄屏下的按钮与提示。[工作台入口](../apps/web/src/schedules.tsx) · [调度实现][schedules] · [现有测试][schedule-tests]

## P1 · 建议接着做的四项

先让用户明确指定消息发到哪里，再把同一套投递和回执能力用于定时任务。

1. **[S15 跨会话投递](#s15)**。从当前会话直接发送到指定目标，区分空闲、运行中和已归档，发送方能看到结果。[S11 引用](#s11) 仍只写入草稿。
2. **[A14 定时任务复用会话](#a14)**。让连续两次周报进入同一个 Work，保留前一次的上下文。仍可选择每次新建。
3. **[U04 命令菜单与快捷键](#u04)**。先让用户输入 `/` 就能找到当前模式可用的 `/side`、`/plan` 或 `/compact`，取消选择时保留草稿。
4. **[S13 完整会话导出](#s13)**。先支持复制整段对话，再用带附件的会话验证日志 ZIP 能离线还原内容。

**可单独验证的两项**是 [D09 出站网络代理](#d09) 和 [X09 第三方 MCP 跨会话记忆](#x09)。分别记录代理生效范围和跨会话读写结果，再判断是否勾选。

<a id="parity"></a>

## 完整 dsh 对标清单

Lohu 核对到 `aa739bd`。上游沿用 2026-12-11 核对的 DeepSeek Harness（dsh）`0.2.3-alpha.4`（`da0d984`），包含默认功能、可选插件、实验能力和外部集成。[dsh 源码快照][dsh] · [上游包与工具索引](dsh-inventory.md)

**P0** 是优先打通的核心流程，**P1** 是日常使用与集成能力，**P2** 是进阶能力或依赖外部条件的项目。下表按未完成项统计优先级。「待验」表示已有入口、还缺端到端验证。

| 领域                              | 已覆盖 / 总数 |    P0 |     P1 |     P2 |
| --------------------------------- | ------------: | ----: | -----: | -----: |
| [会话与输入](#sessions)           |       11 / 16 |     0 |      3 |      2 |
| [文件与交付](#files)              |        9 / 14 |     0 |      4 |      1 |
| [模型与上下文](#models)           |        8 / 14 |     0 |      5 |      1 |
| [执行与权限](#runtime)            |        4 / 14 |     0 |      6 |      4 |
| [规划、协作与自动化](#agents)     |        6 / 14 |     1 |      3 |      4 |
| [插件与开发](#extensions)         |        3 / 15 |     0 |      8 |      4 |
| [连接器与协作平台](#integrations) |        0 / 13 |     0 |      2 |     11 |
| [工作台体验](#ui)                 |        1 / 11 |     0 |      5 |      5 |
| [宿主与集成入口](#distribution)   |        1 / 12 |     0 |      6 |      5 |
| **合计**                          |  **43 / 123** | **1** | **42** | **37** |

<a id="sessions"></a>

### 会话与输入

- [x] <a id="s01"></a>**S01 工作区与会话绑定。** 选择已有项目或使用默认目录，重开会话后仍能读原目录。Lohu 从 Chat 转入 Work 时也会继承工作区。[运行时测试][runtime-tests] · [工作台测试][e2e]
- [x] <a id="s02"></a>**S02 整理工作区和会话。** 首页列出当前模式最近更新的三条未归档记录。会话列表用于重命名、置顶、归档与恢复，跨模式检索见 [S12](#s12)。「视图选项」支持按工作区分组或平铺，当前浏览器分别保存 Chat 和 Work 的手动顺序。工作区改名、排序和移除会同步到其他浏览器。移除保留会话、文件和定时任务，重新选择原目录可恢复分组。[当前侧栏][sidebar] · [工作区测试](../tests/session-organization.test.ts) · [浏览器验收][e2e] · [上游工作区界面][up-workspace-ui]
- [x] <a id="s03"></a>**S03 侧栏里的运行、待处理和未读状态。** 侧栏显示运行中、待审批、待回复、待审计划，以及后台会话结束或失败后的未读标记。手动已读和未读在同一服务的多个浏览器之间同步，重启后保留。[阅读状态测试](../tests/session-attention.test.ts) · [浏览器验收][e2e] · [上游会话状态][up-status]
- [ ] <a id="s04"></a>**S04 会话自动命名**（部分 · P2）。当前标题取自提问。补首次提问的模型命名、按后续提问刷新标题的可选策略，生成失败时保留可用标题。[会话存储][sessions] · [上游命名策略][up-title]
- [x] <a id="s05"></a>**S05 流式回答与断线回放。** Chat 和 Work 能逐段显示 Markdown、阶段说明与模型提供的推理摘要。刷新后按游标补齐在途事件。[事件测试][events] · [浏览器测试][e2e]
- [x] <a id="s06"></a>**S06 在运行中纠正要求或停止。** 追加文字进入当前轮，待审批的旧操作撤回，后续决策能读到新要求。停止后可以继续发下一轮。[追问测试][followup] · [运行时测试][runtime-tests]
- [x] <a id="s07"></a>**S07 草稿和下一轮队列。** 各会话和新建页的文字与附件引用可在刷新后恢复。Chat 和 Work 可排队、编辑、撤回消息，模型运行时可改为本轮追加。队列在服务端按序执行，支持暂停后续跑、断线重试和服务重启恢复。[运行时测试](../tests/turn-queue.test.ts) · [工作台测试][e2e] · [上游输入框][up-conversation]
- [x] <a id="s08"></a>**S08 从历史轮次分叉及侧聊。** 从选定的 Chat 回答新开分支，或用 `/side` 在侧面继续当前讨论。各自的后续消息独立保存，继承的工具原件仍可回读，可从分支定位分叉时的来源轮次。[分支持久化测试](../tests/chat-branches.test.ts) · [浏览器验收][e2e] · [上游会话控制][up-session-controller] · [上游侧聊][up-sidechat]
- [x] <a id="s09"></a>**S09 附件、截图与会话引用。** 文件选择、拖放或粘贴后可再次打开附件，引用另一会话会保存选择时的内容。支持图像的适配器可收到图片。[附件测试][attachments] · [浏览器测试][e2e]
- [x] <a id="s10"></a>**S10 输入框引用工作区文件和目录。** `@` 按文件名搜索或下钻目录，也能选择其他会话。候选菜单支持方向键选择和回车确认。文件与目录使用工作区相对路径，包含空格时自动加引号。粘贴到同一工作区的另一个会话后，Chat 和 Work 的文件工具可定位到同一份原件。[候选实现](../packages/core/src/plugins/file-references.ts) · [浏览器验收][e2e] · [上游引用][up-reference]
- [x] <a id="s11"></a>**S11 引用消息选区。** 选择单条回答的一部分，可插入当前草稿或送入指定会话的草稿，确认发送前不会启动新一轮。摘录以 Markdown 引用保留分行，与已有文字、附件和排队投递兼容。重新打开会话仍能辨认引用内容。[引用格式测试](../tests/message-quotes.test.ts) · [浏览器验收][e2e] · [上游消息引用][up-quotes]
- [x] <a id="s12"></a>**S12 检索历史会话和事件。** 用户从「全局搜索」（`⌘K` / `Ctrl+K`）默认跨全部工作区检索 Chat 和 Work 的标题、正文和工具记录，含已归档会话。可按工作区筛选、分页读原文并定位轮次。模型默认查本会话和交接来源，可显式搜索同工作区的其他会话。会话目录能定位绑定的工作区、父 Chat 的交接轮次及其派生的 Work。分别验证了独立项目、默认分配的同级目录、编辑替换的历史和固定的交接快照。[全局搜索测试](../tests/session-search.test.ts) · [工作区检索测试](../tests/project-history.test.ts) · [交接历史测试][history-tests] · [工作台测试][e2e] · [上游目录工具][up-session-list] · [上游历史查询][up-history]
- [ ] <a id="s13"></a>**S13 导出完整会话**（部分 · P1）。已有单条 Markdown 复制。补整段对话复制和日志 ZIP 下载，解包可找回原会话、子代理记录和附件。[浏览器测试][e2e] · [上游导出][up-export]
- [ ] <a id="s14"></a>**S14 导入 DeepSeek 聊天记录**（待做 · P2）。选定工作区，导入官方导出的 ZIP，能打开导入的历史并继续对话。[上游导入插件][up-import]
- [ ] <a id="s15"></a>**S15 向另一会话投递消息**（待做 · P1）。用户明确指定目标后，运行中的目标收到追加要求，空闲目标开始一轮。发送方可见投递回执，归档目标有清晰结果。[上游投递语义][up-message]
- [ ] <a id="s16"></a>**S16 目录选择与会话工作目录变更**（部分 · P1）。Lohu 支持登记路径及 macOS 原生选择器。补 Web 内浏览与创建目录、嵌套工作区，以及会话运行中变更目录后的工具解析、历史归属和恢复。[当前选择器][picker] · [上游工作目录][up-cwd] · [目录浏览器][up-directory]

<a id="files"></a>

### 文件、代码导航与交付物

- [x] <a id="f01"></a>**F01 工作区文本检索与分段读取。** 在项目中按 glob 找文件、按文字搜内容、按行读 UTF-8，返回命中的路径和行号。[工作区工具测试][runtime-tests]
- [x] <a id="f02"></a>**F02 大仓库搜索。** `search_text` 支持字面量、正则和文件 glob，`find_files` 可按路径模式查找文件。达到单页上限后可用返回的游标继续。多目录样例翻页取齐了 86 条匹配和 102 个文件名。[搜索分页测试](../tests/workspace-search.test.ts) · [上游搜索工具][up-search-files]
- [x] <a id="f03"></a>**F03 创建和定点修改文本。** Work 能创建文本、按唯一原文替换，重名或有冲突时返回原因，并留下写入记录。[文件写入测试][runtime-tests]
- [x] <a id="f04"></a>**F04 补丁与精细编辑。** `apply_patch` 可在一份补丁中增删、修改或移动多个文本文件，冲突会指出文件。任务权限可要求内置编辑工具先读取最新版本，`edit_file` 支持按行插入。成功后可从交付文件和本轮差异核对结果。[补丁及冲突测试](../tests/file-patch.test.ts) · [上游文件工具表][up-tools]
- [x] <a id="f05"></a>**F05 直接读取工作区图片。** Chat 和 Work 可用 `read_image` 将工作区里的 PNG、JPEG、GIF 或 WebP 原图交给支持图片输入的模型，运行详情保留路径和原图。自定义 Responses 或 Messages 连接可按模型 ID 开启，纯文本模型收到能力提示。[工作区图片测试](../tests/workspace-images.test.ts) · [浏览器验收][e2e] · [上游文件工具表][up-tools]
- [x] <a id="f06"></a>**F06 用户可操作的工作区文件树。** 在会话详情打开「文件」可逐层展开绑定工作区，打开或下载原件。[文件原件测试](../tests/workspace-files.test.ts)
- [x] <a id="f07"></a>**F07 整轮改动审阅。** 在 Git 工作区对比 Work 开工与结束时的文件，列出新增、修改和删除，区分轮前已有改动，识别子模块提交与本地编辑。展开本轮回答下方的记录可看文本差异。[整轮改动测试](../tests/git-review.test.ts)
- [x] <a id="f08"></a>**F08 显式交付已有文件。** Work 用 `present_file` 确认已有文件，在本轮回答和交付记录中打开或下载命令生成的 PDF、Office 等原件。[文件原件测试](../tests/workspace-files.test.ts)
- [x] <a id="f09"></a>**F09 工作区多格式预览。** 从回答或「文件」打开 Markdown、PDF、静态 HTML、图片和源码。PDF 和长文本可翻页，PDF 修订后保留当前页，可下载预览版本的原件。[文件预览接口测试](../tests/workspace-files.test.ts) · [浏览器验收][e2e] · [上游预览器][up-preview]
- [ ] <a id="f10"></a>**F10 Office 文件审阅**（待做 · P1）。Word 和演示文稿能按页预览，工作簿能切换工作表、查看单元格和值或公式。用含中文、合并单元格和图表的样例确认呈现边界。[上游预览器][up-preview]
- [ ] <a id="f11"></a>**F11 Office 生成、渲染、转换与重算**（待做 · P1）。通过 Office Skill 创建 DOCX、PPTX、XLSX，渲染指定页供模型检查、导出 PDF、重算工作簿公式。引擎不可用时给出可定位的结果。[上游 Office Skill][up-office-skill] · [Office Kit][up-office]
- [ ] <a id="f12"></a>**F12 桌面原生 Office 只读预览**（待做 · P2）。启用可选插件后可在桌面窗口查看原生渲染的页面，关闭预览时释放对应进程或画面资源。[上游桌面预览][up-office-native]
- [ ] <a id="f13"></a>**F13 LSP 代码导航**（待做 · P1）。在配置了语言服务的项目中用同一符号验证跳转定义、查引用、查实现和悬停文档，结果可定位到文件与行列。[上游 LSP][up-lsp]
- [ ] <a id="f14"></a>**F14 会话 Git worktree**（待做 · P1）。从本地基线创建或进入已命名的 worktree，后续工具在该目录执行。退出后原会话回到源目录，分支和工作树仍可审阅。[上游 worktree][up-worktree]

<a id="models"></a>

### 模型、上下文与研究

- [x] <a id="m01"></a>**M01 三种模型协议与自定义端点。** OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 均可通过设置配置。切换连接时能保持模型 ID、端点和凭据的对应关系。[自定义协议测试][custom] · [网关测试][gateways]
- [ ] <a id="m02"></a>**M02 DeepSeek 原生 API Key 路由**（部分 · P1）。当前可填写兼容网关。补专用入口、官方模型目录的刷新与回退，以及 DeepSeek 的推理和工具历史。用两轮工具调用核对协议行为。[当前适配器][providers] · [上游模型指南][up-models]
- [ ] <a id="m03"></a>**M03 DeepSeek 账号与额度**（待做 · P2）。上游支持系统浏览器登录、取消、退出、账号模型、平台用量入口及通知。需要可用的服务端授权接入才能联调。要分别记录客户端流程和真实账号结果。[上游账号][up-account] · [上游模型指南][up-models]
- [ ] <a id="m04"></a>**M04 Gemini API 协议**（待做 · P1）。用原生协议接自定义端点，验证模型发现、流式文本、工具调用和图片输入，连接测试能定位鉴权或模型错误。[当前协议测试][custom] · [上游模型指南][up-models]
- [ ] <a id="m05"></a>**M05 服务商目录、鉴权和模型能力**（部分 · P1）。已有 OpenAI、Anthropic、OpenRouter 接入、手填 ID 和[服务商内排序](#m14)。逐项比对上游内置目录、环境变量、OAuth 或云身份及能力覆盖。至少按协议和鉴权组合跑通一轮，记录需账号验证的条目。[当前适配器][providers] · [上游服务商目录][up-provider-data]
- [ ] <a id="m06"></a>**M06 共享凭据引用与脱敏**（部分 · P1）。已按服务商在本机保存密钥，设置接口返回配置状态。补配置里的凭据引用、模型与 MCP 共用授权、替换或撤销，以及已发消息中可识别密钥的界面遮罩。[模型设置][model-settings] · [上游凭据][up-credentials] · [消息遮罩][up-mask]
- [x] <a id="m07"></a>**M07 单轮模型设置与用量。** 可选模型和适用的推理档位，查看输入预估，以及服务商返回的实际 Token、推理和缓存用量。同轮使用选定的模型。[模型路由测试][model-tests] · [上下文与用量测试][runtime-tests]
- [x] <a id="m08"></a>**M08 长任务的上下文压缩与续跑。** Work 保留近期工具批次，让模型将较早批次写成进度摘要，超时或模型失败时改用本地摘录。达到预算后可从同轮恢复，已确认执行的调用可从轨迹核对。[长任务测试][resume]
- [x] <a id="m09"></a>**M09 手动与自动压缩对话。** Chat 和 Work 支持用 `/compact` 手动压缩。预览只在本地估算，发送新一轮时历史超出预算会自动压缩。模型合并旧摘要与新增轮次，不可用时回退到本地摘录。可展开摘要、查看用量、重启后续聊并回查原始记录。[手动压缩测试](../tests/manual-compact.test.ts) · [自动压缩测试](../tests/auto-compact.test.ts) · [浏览器验收][e2e]
- [x] <a id="m10"></a>**M10 大结果外存与历史图片卸载。** 大段工具输出与图片原件独立保存在 SQLite，轨迹和截短处保留可回读的引用。Work 能搜索原文中段、按位置分页或指定图片编号，压缩或重启后仍可取回。执行轨迹也可直接打开完整输出与原图。[回读测试](../tests/tool-outputs.test.ts) · [图片请求测试](../tests/mcp.test.ts) · [上游大结果][up-spill] · [图片卸载][up-offload]
- [x] <a id="m11"></a>**M11 自动加载项目指令与环境上下文。** Chat 和 Work 读取用户级、工作区根目录与本次文件访问路径上的 `AGENTS.md`。进入新子目录、重启续跑或修改规则后，下一次请求更新适用指令。时间、IANA 时区与 tmux 窗格可按主机配置注入。[指令和环境测试](../tests/project-context.test.ts) · [上游上下文组件][up-context]
- [x] <a id="m12"></a>**M12 联网检索与核对原文。** OpenAI 和 Anthropic 官方连接默认使用本轮对话模型搜索，轨迹保留搜索服务商、模型、摘要和来源地址。可继续读取公开网页。[网页工具测试][web-tests]
- [ ] <a id="m13"></a>**M13 独立配置搜索和读取服务**（部分 · P1）。可指定搜索模型，或为未接入搜索的服务商设置备用模型。网页读取使用 HTTP。待补独立读取服务和凭据、DeepSeek Search / Fetch 路由及结果数设置。[搜索路由测试](../tests/web-search-routing.test.ts) · [当前网页工具][web-tools] · [上游网页服务][up-web]
- [x] <a id="m14"></a>**M14 会话模型、目录顺序与失效处理。** Chat 和 Work 独立恢复最近一轮的模型，浏览器保存未发送的选择和新会话默认值。「模型接入」可调整服务商内的模型顺序并移除连接。连接移除或目录确认模型缺失时阻止误发，保留草稿供重新选择。[模型选择器][model-picker] · [模型路由测试][model-tests] · [浏览器验收][e2e] · [上游模型指南][up-models]

<a id="runtime"></a>

### 执行、终端与权限

- [x] <a id="r01"></a>**R01 逐次审批与完全访问。** 写文件、运行命令、桌面、MCP 和调度工具遵循 Work 权限。用户可以允许一次、拒绝或修改权限，轨迹保留审批结果。[权限测试][access]
- [x] <a id="r02"></a>**R02 按会话选权限。** Work 在创建时保存默认权限。每个任务可单独调整工具审批方式和内置文件工具的额外可写目录。恢复后可查看原选择和变更记录。两个任务同时等待审批时，授权只放行目标任务。[权限与迁移测试][access] · [工作台测试][e2e] · [上游权限预设][up-permissions]
- [x] <a id="r03"></a>**R03 文件与命令使用一致的沙箱。** Work 可为本轮及后续工具选择只读、工作区和额外目录可写、或本机全部目录。macOS 使用 Seatbelt，Linux 使用 Bubblewrap，无法建立限制时拒绝受限命令。[实际写入测试](../tests/commands.test.ts)
- [ ] <a id="r04"></a>**R04 可选的自动审批复核**（待做 · P2）。在当前会话启用后由复核模型判断每次工具调用，普通调用和程序内子调用均受检查。需要人工确认时展示动作和判断理由。[上游自动复核][up-auto-review]
- [x] <a id="r05"></a>**R05 前台命令和后台作业。** Work 能运行命令、读退出码和输出，也能在同一任务中列出、读取或停止后台作业。[命令与作业测试][command-tests]
- [ ] <a id="r06"></a>**R06 Bash 与 Windows PowerShell**（部分 · P1）。当前命令交给系统默认 shell。补可辨认的 Bash、PowerShell 方言及其超时和输出设置，在 Windows 上验证原生路径、非零退出码与取消进程树。[当前执行器][commands] · [上游 Shell][up-shell]
- [ ] <a id="r07"></a>**R07 持久交互终端**（待做 · P1）。打开 PTY，连续执行两条命令能保留目录、变量，能向交互程序发输入、信号和关闭请求。区分 Agent 自有终端与用户终端的只读查询。[上游终端][up-terminal] · [上游工具表][up-tools]
- [ ] <a id="r08"></a>**R08 用户侧终端与作业面板**（部分 · P1）。已有模型可用的作业工具和轨迹。补侧栏终端标签、可直接输入的用户终端、后台作业的滚动输出与停止按钮，切换会话后仍能定位作业。[当前命令实现][commands] · [上游作业界面][up-jobs-ui]
- [ ] <a id="r09"></a>**R09 桌面操作的授权与回看**（部分 · P1）。已有嵌入式 Cua Driver 的应用、窗口、点击、键盘与当前截图。补上游原生 Computer Use 的按应用授权、操作记录和截图回看，分别验收 macOS 与 Windows 后端。[桌面工具测试][computer-tests] · [上游 Computer Use][up-cua]
- [ ] <a id="r10"></a>**R10 把桌面能力提供给外部 Harness**（待做 · P2）。外部 MCP 客户端能发现并调用桌面服务，授权仍由本机处理。另验把 Cua Driver 作为 MCP 后端接入的路径。[上游 CUA MCP 服务][up-cua-mcp] · [上游桌面提供方][up-computer]
- [ ] <a id="r11"></a>**R11 Agent 浏览器操作**（待做 · P1）。用独立的会话浏览器完成导航、标签页切换、元素读取与点击、提取内容和截图。分别跟踪 Playwright MCP、Chrome DevTools MCP 和 Stagehand 的入口及生命周期。[上游浏览器能力][up-browser]
- [ ] <a id="r12"></a>**R12 远程执行环境**（待做 · P2）。通过 OpenSSH 配置选择主机和目录，在该端读写文件、运行命令并应用其权限。恢复会话仍指向选定环境。部署开启工具切换时可通过 `change_host` 改选。[上游 SSH][up-ssh] · [执行环境][up-env]
- [ ] <a id="r13"></a>**R13 程序化工具调用（PTC）**（待做 · P2）。让模型通过 `run_code` 编排本轮获准的工具。逐个子调用执行权限检查、限制并发和次数，轨迹能看到程序与每项结果的对应关系。[上游 PTC][up-ptc]
- [ ] <a id="r14"></a>**R14 工具批次并发与运行参数**（部分 · P1）。Lohu 接收工具批次并逐个执行，已有重试、停止和重复调用检测。补可配置的安全并发、逐工具超时、步骤级结果归属。并发读、写入、取消三种情况均需验证。[当前模型循环][loops] · [上游执行流水线][up-tool-pipeline]

<a id="agents"></a>

### 规划、协作与自动化

- [x] <a id="a01"></a>**A01 向用户提结构化问题。** Work 提供选项、自由回答、跳过和限时提问。超时可继续，补答保存在原任务。[任务流程测试](../tests/workflow.test.ts)
- [x] <a id="a02"></a>**A02 Plan 模式与计划审阅。** 点击「先规划」或输入 `/plan` 发起调研，审阅版本、退回意见或批准执行。运行时在批准前限制写入。[任务流程测试](../tests/workflow.test.ts)
- [x] <a id="a03"></a>**A03 任务内 TODO。** Work 可以创建、更新待做、进行中和已完成步骤，重新打开任务会显示最近一次清单。[任务流程测试](../tests/workflow.test.ts)
- [x] <a id="a04"></a>**A04 跨轮 Goal。** Work 持久保存一个目标，在轮次上限内自动继续。可查看进度与阻塞原因，暂停、修改、继续、完成或清除目标。草稿预览计入目标指令和报告工具。[目标测试](../tests/work-goals.test.ts) · [上游 Goal 与轮次驱动][up-goal]
- [x] <a id="a05"></a>**A05 重启后主动恢复中断会话。** 跨轮目标可勾选「服务重启后自动恢复」。Work 从已确认的检查点继续，手动暂停、工具结果未知或自动恢复后再次中断时等待用户处理。[目标恢复测试](../tests/work-goals.test.ts) · [检查点测试][resume] · [上游恢复插件][up-auto-resume]
- [ ] <a id="a06"></a>**A06 本地子代理委派与控制**（待做 · P1）。父任务可独立 spawn 或继承上下文 fork，选择子模型，查看成员、发消息、等待及中断。在 UI 找到各子会话和结果，并验证递归深度与并发上限。[上游子代理][up-subagent]
- [ ] <a id="a07"></a>**A07 外部子代理运行器**（待做 · P2）。分别登记 ACP、dsh SDK、Codex、Claude Code 和实验 OAR 提供方。对每种已安装后端验证一次委派、结果归属和中断，未安装时能看出缺哪个组件。[上游子代理提供方][up-subagents] · [实验 OAR][up-oar]
- [ ] <a id="a08"></a>**A08 Agent Teams 共享任务板**（待做 · P1，依赖 A06）。多成员能创建有依赖的任务、申领、移交和完成，共享工作目录。两人同时申领时只产生一个有效负责人。[上游 Teams][up-team]
- [ ] <a id="a09"></a>**A09 Workflow 多代理编排**（待做 · P2，依赖 A06）。脚本能并行分发独立项、分阶段流水处理、收集结构化结果。界面能看到分组、单项失败和总结果。[上游 Workflow][up-workflow]
- [ ] <a id="a10"></a>**A10 Ralph 多轮独立复做**（待做 · P2，依赖 A09）。用户显式启动后，每轮子代理拿到同一目标和上轮的有限报告，在完成、阻塞或达到轮次上限时结束。[上游 Ralph][up-ralph]
- [ ] <a id="a11"></a>**A11 长任务时间线**（待做 · P2）。任务树、权重、进度条、定时报告和检查点可展示、导出、导入及继续。用户能在记录里找到某个步骤何时改变。[上游 Timeline][up-timeline]
- [x] <a id="a12"></a>**A12 基础定时任务。** 通过界面或对话创建一次性或周期任务，按所选时区每次新建 Work。可暂停、恢复、删除，从最近 20 次执行记录打开对应 Work。停机期间错过多次触发，重启后只补发一次。[定时测试][schedule-tests] · [工作台测试][e2e]
- [ ] <a id="a13"></a>**A13 定时任务的编辑和运行**（部分 · P0）。当前支持固定时刻或五字段 cron。还缺原地编辑、立即运行、单任务详情和 RFC 5545 重复规则。[四步验收](#schedule-plan) · [当前调度][schedules] · [上游调度指南][up-schedule]
- [ ] <a id="a14"></a>**A14 定时任务的投递目标**（部分 · P1）。当前每次新建 Work。补投递到现有会话、首次新建后复用的会话，并分别核对多次运行的上下文、历史归属与时区。[当前投递][schedules] · [上游调度指南][up-schedule]

<a id="extensions"></a>

### 插件、Skills 与开发者能力

- [x] <a id="x01"></a>**X01 通过 Cordis 扩展运行时。** 可替换会话存储、模型或循环，也可扩展指定工作区与模式的工具。模型、预览和工具目录使用同一组可见工具。[扩展测试][runtime-tests]
- [ ] <a id="x02"></a>**X02 Profile、Bundle 与配置层**（部分 · P1）。已有代码级装配。补具名的启动配置、用户 patch 叠加、配置查看与 schema 导出、插件启停热加载和失败重试。重启后重建相同配置。[当前装配][runtime] · [上游启动与组合][up-arch]
- [ ] <a id="x03"></a>**X03 会话级 Agent 预设和 Persona**（部分 · P1）。Lohu 有 Chat、Work 和本地测试循环。补会话默认预设与独立选择，对应标准、Creator（`cordis`）、PTC、最小组合的工具、指令和人格配置。[当前装配][runtime] · [上游预设][up-presets]
- [x] <a id="x04"></a>**X04 发现、选用和停用 Skills。** 用户级、工作区和插件提供的 Skill 可按优先级加载，也能在界面显式选用、按工作区停用并回看读取记录。[Skills 测试][skills-tests]
- [ ] <a id="x05"></a>**X05 Skill 文件形式与实时刷新**（部分 · P1）。已支持目录里的 `SKILL.md`、相对文本资源和下一轮生效。补平铺 Markdown、上游来源、斜杠调用及运行中目录刷新。修改技能后验证下一步读取的版本。[当前 Skills][skills] · [上游文件发现][up-skill-files]
- [x] <a id="x06"></a>**X06 MCP 工具接入。** stdio 和 Streamable HTTP 可按模式配置、启停、测试、发现并调用工具。图像模型可收到工具返回的截图。[MCP 测试][mcp-tests]
- [ ] <a id="x07"></a>**X07 MCP 资源和模板**（待做 · P1）。模型能枚举资源、列出 URI 模板并读取指定资源，验证两台服务有同名资源时不会读错来源。[上游 MCP 资源][up-mcp-resources]
- [ ] <a id="x08"></a>**X08 MCP OAuth 与连接管理**（部分 · P1）。当前支持请求头鉴权、设置和连接复用。补浏览器授权回调、取消、过期重连、凭据引用及新协议协商。测试连续两个会话和重启后的授权状态。[当前 MCP][mcp] · [上游 MCP 管理][up-mcp]
- [ ] <a id="x09"></a>**X09 用第三方 MCP 实现跨会话记忆**（待验 · P2）。已有通用 MCP。按上游示例连接记忆服务，在一个会话保存无敏感信息的偏好，用新会话检索并应用，记录服务名、版本和结果。[MCP 测试][mcp-tests] · [上游记忆示例][up-memory]
- [ ] <a id="x10"></a>**X10 产品插件安装与生命周期**（部分 · P1）。现有 Agent Plugins 1.0 可从目录导入 Skills 和 MCP。补 Host/Client 可执行插件、从包安装、选择或移除 Bundle、依赖和失败状态展示，验证停用后贡献的服务及界面撤出。[当前插件测试][plugin-tests] · [上游插件管理][up-plugin-manager]
- [ ] <a id="x11"></a>**X11 插件市场、推荐与索引发布**（待做 · P1，依赖 X10）。浏览官方推荐和自定义索引，搜索、查看详情并安装指定包。作者可生成并发布可读取的索引。对话里推荐的插件须能由用户决定是否启用。[上游市场指南][up-market] · [上游推荐][up-recommendations]
- [ ] <a id="x12"></a>**X12 Creator 模式与界面扩展**（待做 · P1，依赖 X10）。在对话中创建一个有界面的插件，查询可用服务与插槽，安装后出现在侧栏、会话标签或全局页。验证预览、重载、撤销与恢复，以及临时定义和持久包各自的生命周期。[上游扩展开发][up-extensions] · [个性化页面][up-create-ui]
- [ ] <a id="x13"></a>**X13 Claude Code 和 Codex Hooks、Mods**（待做 · P2）。分别加载两种 hooks 配置，验证提示提交和工具前后事件。再用一个 Claude Code Mod 验证新增命令、工具和输入框上方的交互控件。[上游实验包][up-experimental] · [Mods 桥接][up-mods]
- [ ] <a id="x14"></a>**X14 内置示例 Skill 的分发**（待做 · P2）。以上游可选的署名徽章技能为样例，验证官方技能包的安装、显式调用、产物和停用。Lohu 的样例使用自身标识。[上游徽章包][up-badge]
- [ ] <a id="x15"></a>**X15 插件提供远程 API 和界面资源**（部分 · P2）。已有共享 TypeScript 协议、HTTP 路由与 SSE。补插件声明类型化远程方法、事件、资源地址与访问范围，在浏览器发现并调用。卸载后相应入口撤出。[当前 HTTP 服务][http] · [上游 API Gateway][up-gateway] · [客户端资源][up-resources]

<a id="integrations"></a>

### 连接器、消息平台与代码协作

下面七个官方连接器分别验收。通用 MCP 和本机命令可作为实现基础。用户能从产品里发现连接器、完成授权、看到账号状态并成功执行对应操作，才勾选该连接器。[官方连接器清单][up-bundles]

- [ ] <a id="i01"></a>**I01 连接器目录和账号管理**（待做 · P1，依赖 X08、X10）。统一展示已安装、可安装、待登录、已连接和连接失败状态，分别打通 CLI 授权与 MCP OAuth，能取消或撤销对应连接。[上游连接器账号界面][up-accounts-ui]
- [ ] <a id="i02"></a>**I02 飞书**（待做 · P2）。安装 `lark-cli` 及 Skill，完成绑定和登录后，能从会话读取一个已授权文档。[上游飞书连接器][up-feishu]
- [ ] <a id="i03"></a>**I03 企业微信**（待做 · P2）。完成 `wecom-cli` 机器人扫码绑定，从插件页核对状态，运行一条官方 Skill 所述的授权查询。[上游企业微信连接器][up-wecom]
- [ ] <a id="i04"></a>**I04 钉钉**（待做 · P2）。安装 `dws` 和配套 Skills，完成登录，用会话查询一项账号有权读取的工作数据。[上游钉钉连接器][up-dingtalk]
- [ ] <a id="i05"></a>**I05 腾讯会议**（待做 · P2）。安装 `tmeet` 和会议 Skill，登录后在会话读取会议信息，再验证退出后账号状态更新。[上游腾讯会议连接器][up-meeting]
- [ ] <a id="i06"></a>**I06 Notion**（待做 · P2）。在连接器页面完成托管 MCP 的 OAuth，从会话读取测试页，撤销授权后显示需重连。[上游 Notion 连接器][up-notion]
- [ ] <a id="i07"></a>**I07 腾讯文档**（待做 · P2）。连接官方 MCP 并授权后读取指定文档，连接器停用后相应工具从目录撤出。[上游腾讯文档连接器][up-tdocs]
- [ ] <a id="i08"></a>**I08 Linear**（待做 · P2）。连接官方 MCP 并授权后查到指定 issue，重新打开插件页能识别当前账号状态。[上游 Linear 连接器][up-linear]
- [ ] <a id="i09"></a>**I09 即时消息机器人**（待做 · P2）。通过实验 IM 组合接入飞书/Lark 和 QQ，验证群聊准入、历史、成员、图片或文件读取、显式回复与发文件、会话命令及发送回执。单独跟踪自定义 Telegram 适配器的登录状态持久化。[上游 IM 组合][up-im] · [Telegram 状态存储][up-telegram]
- [ ] <a id="i10"></a>**I10 GitHub PR 工作面板**（待做 · P1）。会话关联 PR 后展示变更、检查、审查状态和未解决讨论。在测试 PR 上验证行内评论、提交审阅、标记就绪、合并及自动合并开关，远端 HEAD 已变化时显示冲突。[上游 GitHub 提供方][up-github-forge]
- [ ] <a id="i11"></a>**I11 GitLab MR 工作面板**（待做 · P2）。除状态和 diff 外，在测试 MR 上验证草稿评论、讨论解决、审阅、流水线重试和合并等授权动作，每次操作后刷新远端状态。[上游 GitLab 提供方][up-gitlab-forge]
- [ ] <a id="i12"></a>**I12 Webhook 触发任务**（待做 · P2）。接收签名正确且命中规则的事件，例如 GitHub PR 转为待审时，在指定工作区新建只读审阅会话。验收同时记录签名不通过、规则不匹配和重复投递的行为。[上游 Webhook 审阅示例][up-webhook]
- [ ] <a id="i13"></a>**I13 LiveShare 共享会话**（待做 · P2，依赖 R02、R03）。借助单独部署的中继，把指定会话分享给另一位用户，分别验收查看级、受限写入、附件、分叉与撤销分享。原会话和派生会话的权限均可追溯。[上游 LiveShare][up-liveshare]

<a id="ui"></a>

### 工作台体验与诊断

- [x] <a id="u01"></a>**U01 会话导航、运行详情与移动布局。** 桌面从图标导航展开会话列表，宽屏可固定。运行详情从右侧打开，窄屏两侧使用独立抽屉。简中、英文、浅深色外观和文字排版可切换并保存。弹窗和菜单遵循[统一的浮层规范](../DESIGN.md)。[界面测试][e2e] · [本地化测试][locale-tests]
- [ ] <a id="u02"></a>**U02 可停靠的多标签工作区**（部分 · P1）。已可打开运行详情和侧聊面板。补拖动分栏、浮动或停靠标签，在文件、终端、侧聊间切换，并记住各面板的会话归属。[当前布局][sidebar] · [上游右侧栏][up-right]
- [ ] <a id="u03"></a>**U03 用户侧内嵌浏览器**（待做 · P1）。在会话旁打开网页或本地开发服务，可前进、后退和改用系统浏览器。分别验证 Web 嵌入限制和桌面标签的历史保留。[上游浏览器标签][up-browser-ui]
- [ ] <a id="u04"></a>**U04 命令菜单、快捷键和设置**（部分 · P1）。已有全局搜索快捷键、键盘发送、抽屉退出和设置导航。`/side`、`/plan` 和 `/compact` 可在对应模式直接输入。补 `/` 命令发现、快捷键速查与重新绑定、冲突处理、跟随系统外观和首次设置向导。[当前界面测试][e2e] · [上游命令][up-commands-ui] · [快捷键][up-shortcuts]
- [ ] <a id="u05"></a>**U05 轨迹时序、统计和开发检查器**（部分 · P1）。已有原始参数、结果、用量和错误。补长记录分页、轮次和步骤耗时、首 Token 和缓存统计、嵌套工具与进程视图。启用开发工具后能关联原始日志和界面节点。[当前轨迹][trace] · [上游轨迹界面][up-trajectory] · [检查器][up-inspect]
- [ ] <a id="u06"></a>**U06 消息反馈与操作卡**（待做 · P2）。对指定回答点赞或点踩、附反馈说明，或从 `/feedback` 发起。回答下方的推荐操作卡可展开、接受或暂缓，能回看已作的选择。[上游反馈][up-feedback] · [操作卡][up-cards]
- [ ] <a id="u07"></a>**U07 语音输入**（待做 · P2）。录音后把识别结果插入可编辑草稿。分别验收本地 SenseVoice、获授权的 DeepSeek 云端识别、取消录音和缺少模型提示。[上游语音输入][up-voice]
- [ ] <a id="u08"></a>**U08 回答朗读**（待做 · P2）。对一段完成的 Markdown 回答开始、停止分段朗读，长回答按播放进度取后续音频。[上游朗读][up-read-aloud]
- [ ] <a id="u09"></a>**U09 桌面文件操作与跨应用拖放**（部分 · P1）。已有拖入附件、图片预览和 Web 原件下载。补桌面原件另存、复制可粘贴的图片、拖出到其他应用、在 Finder 或系统应用中显示文件，验证原始字节与文件名。[现有附件界面][previews] · [上游文件操作][up-file-actions] · [拖放][up-drag]
- [ ] <a id="u10"></a>**U10 推理翻译**（待做 · P2）。用户能选翻译服务并在展开的推理中对照原文和译文，切换语言后保留原始会话文本，已生成的译文可复用。[上游推理翻译][up-translation]
- [ ] <a id="u11"></a>**U11 更多界面语言与可扩展语言包**（部分 · P2）。已有简中和英文。补上游内置的日语、西班牙语、法语、德语、俄语和巴西葡萄牙语，及插件注册语言的入口。分别核对浏览器语言匹配、宿主保存的偏好和切换后的菜单。[当前本地化测试][locale-tests] · [上游语言包][up-locales]

<a id="distribution"></a>

### 桌面、命令行、SDK 与部署

- [x] <a id="d01"></a>**D01 本机 Web 工作台。** npm CLI 能指定工作区和端口启动，打开地址即可运行首轮，会话和设置保存在本机。[CLI 说明][cli] · [打包冒烟测试][smoke]
- [ ] <a id="d02"></a>**D02 无界面执行和 CLI 启动配置**（部分 · P1）。现有 CLI 提供 `web`。补 Web 的自动打开与 `--no-open`、按 Profile 管理插件，以及 `headless` 从参数或 stdin 接收任务、输出文本或 NDJSON、用会话 ID 续跑。用管道分别核对 stdout、stderr 和退出码。[Lohu CLI][cli] · [上游命令全集][up-cli]
- [ ] <a id="d03"></a>**D03 TypeScript 和 Python SDK**（部分 · P1）。当前 TS 可在进程内使用 `createRuntime`。补独立进程的 stdio JSON-RPC、`sdk` 与 `sdk-minimal`，两种语言均验证会话、通知、取消、插件和资源释放。用干净 Python 环境验证配套 runtime wheel 的安装与运行。[当前核心][runtime] · [上游 TS SDK][up-sdk] · [Python SDK][up-python]
- [ ] <a id="d04"></a>**D04 Agent Client Protocol 服务**（待做 · P1）。外部 ACP 客户端通过 stdio 创建、加载会话、选择模型、附加 MCP、提交或取消任务并接收语义更新。同一进程内两个会话可独立关闭。[上游 ACP][up-acp]
- [ ] <a id="d05"></a>**D05 桌面安装和更新**（部分 · P1）。Lohu 有 Electron 和当前架构的 macOS 测试 DMG。补发行级安装、macOS 与 Windows 的签名分发、更新检查与安装、桌面版终端启动命令，以及卸载后的数据保留与可选清理流程。[当前桌面打包][packaging] · [上游桌面说明][up-desktop]
- [ ] <a id="d06"></a>**D06 桌面故障恢复与诊断**（部分 · P1）。当前宿主会报告启动失败或服务退出。补原生恢复窗口、导出诊断报告、备份配置后停用第三方插件并重启，以及上一份有效远端配置的回退。[当前桌面入口][desktop] · [上游恢复指南][up-diagnostics]
- [ ] <a id="d07"></a>**D07 随桌面分发的命令运行环境**（待做 · P2）。在未装开发工具的干净系统运行内置 Python、Node.js 和 pnpm。模型能通过工具读取实际路径和包版本，用内置依赖完成一份 Office 样例。[上游工作区依赖工具][up-dependencies]
- [ ] <a id="d08"></a>**D08 远程 Web 访问和配对**（待做 · P2）。Lohu 当前监听回环地址。补受信任 Host、公开 URL 与路径前缀、TLS 或反向代理、凭证链接与一次性二维码登录，以及区分 Owner 和访问者的 API 权限。[当前 HTTP 服务][http] · [上游部署指南][up-public] · [配对界面][up-pair]
- [ ] <a id="d09"></a>**D09 出站网络代理**（待验 · P1）。当前有本机 TUN 模拟地址的 HTTPS 确认逻辑。针对模型、搜索、HTTP 抓取和远程 MCP 分别实测标准代理变量与直连例外，记录哪些路径遵循设置。[当前网络测试][web-tests] · [上游代理指南][up-proxy]
- [ ] <a id="d10"></a>**D10 持久化后端与数据升级**（部分 · P2）。已有 SQLite、旧会话迁移和 SSE 游标回放。补可替换的 JSONL/SQLite 提供方、历史格式升级和跨重启一致的会话投影视图，用旧记录恢复一次带附件的对话。[当前持久化][sessions] · [上游持久化][up-persistence]
- [ ] <a id="d11"></a>**D11 日志、遥测与桌面产品统计**（待做 · P2）。分别核对会话日志随官方 DeepSeek 请求增量提交、会话事件的 OTel 导出和桌面产品统计。配置信息能说明发送目的地，关闭后对应目的地不再收到数据，密钥保持脱敏。[上游会话日志][up-session-log] · [OTel][up-otel] · [桌面统计][up-analytics]
- [ ] <a id="d12"></a>**D12 纯浏览器实验运行环境**（待做 · P2）。从压缩的虚拟文件系统在 Web Worker 中挂载一个最小 Profile，在无本机服务时完成上游预览部署支持的一轮会话，记录可用工具边界。[上游 Web Worker][up-worker]

<a id="accepted"></a>

## 验收记录

### 工作台导航与弹窗

2026-12-13 通过 127 项运行时与组件测试、49 项浏览器端到端测试和桌面构建。覆盖从首页最近记录继续、在会话列表整理项目、用全局搜索定位旧消息，以及切换桌面侧栏和手机抽屉。弹窗、菜单和引用候选的布局与键盘操作见[工作台规范](../DESIGN.md)和[浏览器测试][e2e]。

### 模型选择与失效处理

**[M14 会话模型、目录顺序与失效处理](#m14)。** [模型选择器][model-picker] · [存储与路由测试][model-tests] · [浏览器验收][e2e]

1. **会话独立选模型。** 在两个 Chat 和一个 Work 之间切换，核对每次发出的模型 ID。在一个 Chat 暂存未发送的选择，再用独立浏览器打开同一会话，能恢复上次实际使用的模型。新建页有单独的默认值，也可从会话菜单设为默认。
2. **服务商内排序。** 桌面拖动、手机点箭头，保存后刷新选择器核对顺序。检查内置预设、自定义 ID 列表和远程目录。取消编辑保留原顺序，远程目录刷新后只显示当前可用的条目。
3. **失效后重选。** 在另一页移除已选连接，原页面保留历史与草稿。回车和发送按钮均无法误发，主动重选后可以继续。远程目录暂时读取失败保留选择，成功刷新后发现模型缺失才提示重选。

### 会话与工作区整理

**[S02 整理工作区和会话](#s02)。** 在 Chat 和 Work 的记录列表整理会话，在工作区分组或选择器中管理项目。[会话与工作区测试](../tests/session-organization.test.ts) · [定时任务测试](../tests/schedules.test.ts) · [浏览器验收][e2e]

1. **归档和恢复。** 在桌面上重命名、置顶并归档有分支的 Chat，刷新后在手机尺寸的侧栏恢复。从分支返回时，原提问和未发出的草稿都还在。
2. **分组和平铺。** 把不同项目的会话平铺后拖动排序，在手机上用「上移」调序。归档再恢复一条会话，给另一条追加一轮，刷新后手动顺序保持不变。
3. **工作区管理。** 在两页之间核对项目改名和排序。移除后，旧会话能继续读原文件，定时任务仍在原目录执行，新建页的草稿会提示重新选目录。重新选择原文件夹后恢复分组和名称。

### 分叉、会话提醒与图片引用

1. **[S08 从历史轮次分叉及侧聊](#s08)。** 从第一轮回答分叉，让原 Chat 和分支分别继续，再用 `/side` 打开侧聊。手机上从侧栏切回分支，改写来源提问后仍能回到分叉时的原文。[分支持久化测试](../tests/chat-branches.test.ts) · [浏览器验收][e2e]
2. **[S03 侧栏运行、待处理和未读状态](#s03)。** 两个独立浏览器观看同一项 Work，从运行中到待审批、待回复、待审计划都能在侧栏看到。让任务失败后，在任一端标为已读或未读，另一端随之更新，刷新后保留。[阅读状态测试](../tests/session-attention.test.ts) · [浏览器验收][e2e]
3. **[F05 直接读取工作区图片](#f05)。** 手机 Chat 用 `@` 引用带空格的 PNG，Work 按文件路径读图。分别在 Responses 和 Messages 请求中逐字节核对原图，在 Chat 的运行详情中重新打开原件。切换同一网关的纯文本模型后，工具返回能力提示。[图片与模型路由测试](../tests/workspace-images.test.ts) · [浏览器验收][e2e]

### 输入引用

1. **[S10 引用工作区文件和目录](#s10)。** 在手机尺寸的 Chat 输入 `@`，选中带空格的目录，进入目录后选中文件。Chat 读出了该文件的内容，将同一个引用从剪贴板粘贴到 Work 队列后，第二轮实际修改了磁盘上的原件。[工作区范围测试](../tests/workspace-files.test.ts) · [浏览器验收][e2e]
2. **[S11 引用回答选区](#s11)。** 选中含加粗文字和换段的原文，插回当前草稿，再把同一摘录加入另一个 Work 的已有草稿。手动发送后，Work 收到选中的段落，刷新后仍以引用块展示。返回来源会话时，原草稿可以继续编辑。[引用格式测试](../tests/message-quotes.test.ts) · [浏览器验收][e2e]

### 草稿与队列

**[S07 草稿和下一轮队列](#s07)。** 在两个会话分别输入文字，给其中一份附上文件，刷新后两份草稿各自恢复。Work 运行时可以排好下一轮，编辑或撤回待发消息，也能把其中一条转为本轮追加。手机尺寸下打开两个页面，模拟入队回执丢失后刷新，再关闭两个页面，服务仍将剩余消息按顺序各执行一次。[队列与恢复测试](../tests/turn-queue.test.ts) · [浏览器验收][e2e]

### 上下文与历史功能

| 功能                             | 实际验收                                                                                                                                                                                                                                                                         |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [M10 大结果与历史图片回读](#m10) | Work 读取一份超过 100 KB 的命令日志和一张测试截图。压缩并重启后，按引用取回日志中段的指定编号和原始 PNG，截图工具共调用一次。[回读测试](../tests/tool-outputs.test.ts)                                                                                                           |
| [M11 项目指令](#m11)             | Work 首次修改子目录前读到适用的用户、根目录和子目录指令。暂停后更新子目录规则并重启，预览和续跑使用新版，删除规则后预览随之更新。[项目指令测试](../tests/project-context.test.ts)                                                                                                |
| [S12 跨会话检索](#s12)           | 用户可跨工作区搜索，筛选项目后能分页读原文并跳到命中轮次。模型默认读取当前会话和交接来源，显式搜索同项目历史可找回旧决定，不能跨工作区搜索或按 ID 读取。[全局搜索测试](../tests/session-search.test.ts) · [范围与交接测试](../tests/project-history.test.ts) · [浏览器验收][e2e] |

### Work 核心流程

1. **Work 跨轮完成目标。** 在新建 Work 时启用「跨轮目标」，或在已有任务里设置目标和轮次上限。验收时让 Work 更新两份文档，开启自动恢复后，在第一份完成时重启。任务接着写了第二份，第一份只写入一次。另一个手动暂停的目标在重启后仍保持暂停。[A04 跨轮目标](#a04) · [A05 重启恢复](#a05) · [目标恢复测试](../tests/work-goals.test.ts)
2. **在项目中找全引用并改名。** Work 在同一轮搜索源码、测试和使用说明，按命中路径生成多文件补丁，改名后再次搜索，旧引用清零。整轮 Git 差异和逐文件写入记录都能核对。若补丁某个片段与现有文件冲突，工具返回路径，此次补丁的文件均保留原内容。[F02 大仓库搜索](#f02) · [F04 多文件补丁](#f04) · [项目改名测试](../tests/file-patch.test.ts)
3. **在会话里验收交付物。** 从回答点击「预览文件」打开两页 PDF，翻到第二页后发消息要求修改。第二轮完成时，预览仍在第二页，内容已更新，下载文件与工作区原件逐字节一致。文件树也可切换 Markdown、静态 HTML、图片和长源码。[F09 文件预览](#f09) · [浏览器验收][e2e]

### 其他核心流程

| 顺序 | 功能条目                                                   | 验收场景                                                                                                                  |
| ---- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1    | [命令沙箱](#r03)                                           | 同时打开两个 Work。一个只允许写指定目录，另一个使用完全访问。分别运行同一条写临时文件的命令，观察实际落盘位置和审批记录。 |
| 2    | [结构化提问](#a01) → [计划审阅](#a02) → [任务进度](#a03)   | 让助手先规划一次文档修改，退回一处意见，批准新版计划后开始修改。刷新后仍看得到批准的版本和已完成的步骤。                  |
| 3    | [工作区文件树](#f06) → [显式交付](#f08) → [整轮改动](#f07) | 让 Work 用脚本生成一个 PDF，再修改一份源码。用户能从回答打开 PDF，从本轮改动找到源码差异。                                |
| 4    | [主动压缩](#m09)                                           | 在 Chat 或 Work 输入 `/compact`，比较压缩前后的历史估算，再追问一条早期约定并回查原文。                                   |

### 早期验证环境与范围

2026-12-12 在 macOS 上通过 125 项运行时与组件测试、46 项 Chrome 端到端测试、生产构建和 CLI 安装包冒烟测试。CLI 在临时目录离线安装，跳过可选的电脑操作驱动。模型验收使用实际的 OpenAI 和 OpenRouter 适配器，由本地测试传输返回响应，覆盖无用量记录的旧会话、跨浏览器恢复、远程目录变化和连接移除。另在 1136 × 740、390 × 844 和英文深色的 320 × 640 视口检查布局。[模型测试][model-tests] · [浏览器验收][e2e]

会话整理验收覆盖 SQLite 重启、跨页面同步和移除工作区后的定时执行。[会话与工作区测试](../tests/session-organization.test.ts) · [定时任务测试](../tests/schedules.test.ts)

此前在 390 × 844 的浏览器中核对分支导航、改写后的来源以及图片引用，在两个独立浏览器中核对待处理和未读状态。图片验收使用生产环境的 Responses 和 Messages 适配器，由本地测试传输返回模型响应，直接核对发出的请求内容与磁盘原图。[分支测试](../tests/chat-branches.test.ts) · [阅读状态测试](../tests/session-attention.test.ts) · [图片请求测试](../tests/workspace-images.test.ts)

队列验收覆盖回执丢失、两个页面同步操作、关页后按序发送和重开 SQLite 数据库后的恢复。此前的验收覆盖历史原文跳转、截图原件回读、项目指令、跨轮目标、计划审批、跨文件改名、PDF 修订与下载和手动压缩。命令沙箱的实际落盘验证使用 macOS，Linux 后端尚待实机复验。

## 怎样更新这份清单

实现一条后，在原编号下附上用户入口和能复现该条行为的测试或验收记录，再勾选。仅完成一部分时保留未勾选，写明剩余场景。依赖真实账号、其他操作系统或可选引擎的验证，记录实际覆盖的组合。状态或优先级改变时，重算页首和领域表。开发顺序只引用原编号，分步验收不重复计数。已完成的场景移入验收记录。

dsh 升级时，从上次固定提交比较 Profile、Bundle、工具目录、子系统和客户端变动。先在索引中定位受影响的编号，再改对应验收条件。新增能力分配新编号，退役或移入默认配置的能力注明去向。清单只在此页维护状态。[核对入口与基线](dsh-inventory.md)

[dsh]: https://github.com/deepseek-ai/deepseek-harness/tree/da0d9842537f4ce472691d53ad9467eaa5a0b0a8
[runtime-tests]: ../tests/runtime.test.ts
[history-tests]: ../tests/history.test.ts
[e2e]: ../tests/e2e/workbench.spec.ts
[sidebar]: ../packages/ui/src/layout.tsx
[sessions]: ../packages/core/src/plugins/sessions.ts
[events]: ../tests/events.test.ts
[followup]: ../tests/follow-up.test.ts
[attachments]: ../tests/attachments.test.ts
[picker]: ../apps/server/src/folder-picker.ts
[file-tools]: ../packages/core/src/plugins/tools.ts
[documents]: ../packages/core/src/plugins/documents.ts
[work-ui]: ../packages/ui/src/work.tsx
[work-loop]: ../packages/core/src/plugins/work.ts
[previews]: ../packages/ui/src/attachment-preview.tsx
[custom]: ../tests/custom-providers.test.ts
[gateways]: ../tests/gateways.test.ts
[providers]: ../packages/providers/src/index.ts
[model-settings]: ../apps/server/src/model-settings.ts
[model-tests]: ../tests/model-providers.test.ts
[model-picker]: ../packages/ui/src/model-picker.tsx
[resume]: ../tests/work-resume.test.ts
[summary]: ../packages/core/src/plugins/work-summary.ts
[context]: ../packages/core/src/plugins/context.ts
[web-tests]: ../tests/web-tools.test.ts
[web-tools]: ../apps/server/src/web-tools.ts
[access]: ../tests/work-access.test.ts
[approvals]: ../packages/core/src/approvals.ts
[commands]: ../apps/server/src/command-tools.ts
[command-tests]: ../tests/commands.test.ts
[computer-tests]: ../tests/computer-use.test.ts
[loops]: ../packages/core/src/plugins/loops.ts
[schedule-tests]: ../tests/schedules.test.ts
[schedules]: ../apps/server/src/schedules.ts
[runtime]: ../packages/core/src/runtime.ts
[skills-tests]: ../tests/skills.test.ts
[skills]: ../packages/plugins/skills/src/index.ts
[mcp-tests]: ../tests/mcp.test.ts
[mcp]: ../packages/plugins/mcp/src/index.ts
[plugin-tests]: ../tests/agent-plugins.test.ts
[locale-tests]: ../tests/localization.test.ts
[trace]: ../packages/ui/src/trace.tsx
[cli]: ../apps/cli/README.md
[smoke]: ../apps/cli/scripts/smoke.ts
[packaging]: ../apps/desktop/scripts/package.ts
[desktop]: ../apps/desktop/src/main.ts
[http]: ../apps/server/src/http.ts
[up-workspace-ui]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-workspace/README.zh.md
[up-status]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-session-status/README.zh.md
[up-title]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/session-title.zh.md
[up-conversation]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-conversation/README.zh.md
[up-session-controller]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/api/session-controller/README.zh.md
[up-sidechat]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/client-ui-sidechat/README.zh.md
[up-reference]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-reference/README.zh.md
[up-quotes]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/session/message-quotes/README.zh.md
[up-session-list]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/session-query/tool-session-list/README.zh.md
[up-history]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/tool-session-query/README.zh.md
[up-export]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/session-query/session-log-export/README.zh.md
[up-import]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/deepseek-chat-import/README.zh.md
[up-message]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/session-control.zh.md
[up-cwd]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/working-directory.zh.md
[up-directory]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-directory-picker-browse/README.zh.md
[up-search-files]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/fs/tool-fs-search/README.zh.md
[up-tools]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md
[up-files-ui]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-sidebar-files/README.zh.md
[up-file-actions]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-file-actions/README.zh.md
[up-changes]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/deliverables/workspace-changes/README.zh.md
[up-present]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/deliverables/tool-present/README.zh.md
[up-preview]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-sidebar-documentpreview/README.zh.md
[up-office-skill]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/skill/skill-office/README.zh.md
[up-office]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/office-kit.zh.md
[up-office-native]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/office-frame-forwarding-bundle/README.zh.md
[up-lsp]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/lsp/tool-lsp/README.zh.md
[up-worktree]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/tool-worktree/README.zh.md
[up-models]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/providers.zh.md
[up-account]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/account.zh.md
[up-provider-data]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/llm/llm-pi-ai/src/provider-data.generated.ts
[up-credentials]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/credentials.zh.md
[up-mask]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-secret-mask/README.zh.md
[up-compact]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/compaction/command-compact/README.zh.md
[up-spill]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/spill.zh.md
[up-offload]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/compaction/compaction-image-offload/README.zh.md
[up-context]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/context/README.zh.md
[up-web]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/web/README.zh.md
[up-permissions]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/permission-presets.zh.md
[up-sandbox]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/sandbox.zh.md
[up-auto-review]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/auto-review/README.zh.md
[up-shell]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/shell/README.zh.md
[up-terminal]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/terminal.zh.md
[up-jobs-ui]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-jobs/README.zh.md
[up-cua]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/cua-bundle/README.zh.md
[up-cua-mcp]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/cua-mcp/README.zh.md
[up-computer]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/computer-use.zh.md
[up-browser]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/browser-use.zh.md
[up-ssh]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/ssh.zh.md
[up-env]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/environment.zh.md
[up-ptc]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/ptc-runtime.zh.md
[up-tool-pipeline]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-execution-pipeline.zh.md
[up-questions]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-user-questions/README.zh.md
[up-plan]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/plan.zh.md
[up-todo]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/todo.zh.md
[up-goal]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/goal/README.zh.md
[up-auto-resume]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/session-auto-resume/README.zh.md
[up-subagent]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/subagent.zh.md
[up-subagents]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/subagent/README.zh.md
[up-oar]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/subagent-oar/README.zh.md
[up-team]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/agent-team.zh.md
[up-workflow]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/workflow.zh.md
[up-ralph]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/tool-ralph/README.zh.md
[up-timeline]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/timeline/README.zh.md
[up-schedule]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/schedule.zh.md
[up-arch]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/architecture.zh.md
[up-presets]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-agent-preset/README.zh.md
[up-skill-files]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/skill/skill-filesystem/README.zh.md
[up-mcp-resources]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/mcp/mcp-resources/README.zh.md
[up-mcp]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/mcp/mcp-manager/README.zh.md
[up-memory]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/mcp-memory.zh.md
[up-plugin-manager]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/boot/plugin-manager/README.zh.md
[up-market]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/plugin-market.zh.md
[up-recommendations]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/extensions/plugin-recommendations/README.zh.md
[up-extensions]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/extensions/README.zh.md
[up-create-ui]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-creation-recommendations/README.zh.md
[up-experimental]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/README.zh.md
[up-mods]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/claude-code-mods.zh.md
[up-badge]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/badge-skill-bundle/README.zh.md
[up-gateway]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/api-gateway.zh.md
[up-resources]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/client-resources.zh.md
[up-bundles]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/util/official-bundles/src/bundles.ts
[up-accounts-ui]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-connector-account/README.zh.md
[up-feishu]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/feishu/README.zh.md
[up-wecom]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/wecom/README.zh.md
[up-dingtalk]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/dingtalk/README.zh.md
[up-meeting]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/tencent-meeting/README.zh.md
[up-notion]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/notion/README.zh.md
[up-tdocs]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/tencent-docs/README.zh.md
[up-linear]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/linear/README.zh.md
[up-im]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/im-bundle/README.zh.md
[up-telegram]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/im-telegram-store/README.zh.md
[up-github-forge]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/forge-github/README.zh.md
[up-gitlab-forge]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/forge-gitlab/README.zh.md
[up-webhook]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/github-review.zh.md
[up-liveshare]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/liveshare.zh.md
[up-right]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/sidebar-right.zh.md
[up-browser-ui]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-sidebar-browser/README.zh.md
[up-commands-ui]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-commands/README.zh.md
[up-shortcuts]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-shortcuts/README.zh.md
[up-trajectory]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-trajectory/README.zh.md
[up-inspect]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/inspector-profile/README.zh.md
[up-feedback]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/feedback.zh.md
[up-cards]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/interaction/action-cards/README.zh.md
[up-voice]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/voice-input-bundle/README.zh.md
[up-read-aloud]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/read-aloud.zh.md
[up-translation]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/translation.zh.md
[up-drag]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/ui-file-drag/README.zh.md
[up-locales]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/locale/README.zh.md
[up-cli]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/cli-help.zh.md
[up-sdk]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/sdk/client/README.zh.md
[up-python]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/python-sdk.zh.md
[up-acp]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/acp/acp/README.zh.md
[up-desktop]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/apps/desktop/README.zh.md
[up-diagnostics]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/apps/desktop/docs/diagnostics/README.zh.md
[up-dependencies]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/skill/tool-workspace-dependencies/README.zh.md
[up-public]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/public-deployments.zh.md
[up-pair]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/remote-connection/README.zh.md
[up-proxy]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/network-proxy.zh.md
[up-persistence]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/persistence.zh.md
[up-session-log]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/session/session-log-deepseek/README.zh.md
[up-otel]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/otel.zh.md
[up-analytics]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/product-telemetry.zh.md
[up-worker]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/webworker-runtime/README.zh.md
