# Lohu

[官网](https://cixiangtao.github.io/lohu/)

**一个看得见执行过程的本地智能体工作台。**

Lohu 用 TypeScript 和 Cordis 组合智能体的运行循环、模型适配器、工具与会话存储。在浏览器里运行任务，可以回看每次工具调用的参数和结果。想研究或扩展智能体，也可以独立使用核心，逐个替换这些组件。

[快速开始](#快速开始) · [架构](#架构) · [插件开发](#插件开发) · [开发与验证](#开发与验证) · [关键功能 TODO](docs/dsh-parity.md)

![Lohu 的 Chat 工作台，显示示例回答和工具调用的执行轨迹](docs/screenshots/chat.png)

截图中的「青禾笔记」是虚构的示例工作区。

## 快速开始

### 用 npm 启动 Web 版

需要 Node.js 24 或更新版本。在终端运行下面的命令。

```sh
npx @lohu/cli web
```

用浏览器打开终端显示的地址，默认是 [127.0.0.1:4392](http://127.0.0.1:4392)。在输入框左下角选择「本地测试模式」，点击「浏览目录」试跑第一轮。这个示例无需 API Key。配置模型后，可以切换到 Work 执行任务。

[npm 包](https://www.npmjs.com/package/@lohu/cli) · [CLI 参数和数据目录](apps/cli/README.md)

### 界面语言

工作台支持简体中文和英文，首次打开时按浏览器的语言偏好选择。也可以从侧栏底部打开「设置」，在「通用」里切换界面语言，在「主题」里切换浅色和深色外观、调整主题色或文字排版。默认使用「紧凑」排版，回答正文为 15 px，行高为 26 px。也可以选「标准」或「宽松」。选择会保存在当前浏览器中。Lohu 的界面提示、内置工具说明和运行状态会随设置切换，模型回答继续遵循对话内容。

直接请求本地 API 时，可以发送 `Accept-Language: en` 或 `Accept-Language: zh-CN`，默认返回简体中文。Lohu 自身的错误包含供程序识别的 `code`、可选的 `params`，以及本地化的 `error` 文案。会话快照和事件流也会按请求语言返回 Lohu 生成的运行提示。

### 接入模型服务商

1. 打开「设置 → 模型接入」。内置连接包括 OpenAI、Anthropic 和 OpenRouter。接入其他网关时，点击「自定义服务商」旁的「添加」，选择服务商文档指定的 API 协议，填写含版本路径的 API 根地址和密钥，然后保存。
2. 在输入框左下角选择本轮模型。菜单列出已配置服务商的预设，包括 OpenAI 的 GPT 系列和 Anthropic 的 Claude 系列。使用其他支持工具调用的模型时，在「其他模型 ID」中选择服务商并填写原始 ID。[OpenAI 模型目录](https://developers.openai.com/api/docs/models) · [Claude 模型目录](https://platform.claude.com/docs/en/models/overview)
3. 在模型旁边选择推理强度。菜单显示该预设支持的档位，「默认」沿用服务商的设置。浏览器按服务商和模型记住选择。

**新会话用哪个模型？** 在新建页选择模型，会更新当前浏览器中新 Chat 和新 Work 共用的默认值。在已有会话里换模型只影响当前会话。要让后续新会话也用它，再打开模型菜单，点「设为新会话默认模型」。

**切回旧会话会用哪个模型？** 每轮开始时，Lohu 会记录实际使用的服务商和模型。重新打开会话会恢复最近一轮的选择，分叉和侧聊沿用分叉点的模型。只切换模型还没发送时，当前浏览器会按会话暂存选择。换一个浏览器打开同一会话，可以看到上次实际使用的模型。若旧版记录里找不到模型信息，会沿用新会话默认值。

**调整显示顺序。** 打开「设置 → 模型接入」，点服务商旁的「管理 → 调整模型顺序」。拖动模型，或用上下箭头调序，然后点「保存连接」。收起连接会放弃未保存的修改。顺序按服务商保存在本机，远程目录新出现的模型排在已有模型后面。

**移除连接。** 在「管理」中点击「移除连接」并确认，会清除本机保存的该连接设置和密钥。历史消息和草稿会保留，依赖这个连接的定时任务将无法调用模型。内置服务商可以重新配置，自定义服务商可以重新添加。

如果已选连接被移除，或者刷新目录后确认已选模型下架，输入框会提示「选择模型」。重新选择前仍可编辑草稿，发送会暂时停用。目录读取失败时会保留原选择。通过「其他模型 ID」手动填写的模型可以在目录之外使用。

打开模型菜单时，OpenRouter 会读取当前账号可见的模型，按工具调用和文本输出能力筛选。也可以在「其他模型 ID」中选 OpenRouter 并填写完整上游 ID，例如 `anthropic/claude-sonnet-5.5`。任务会保存完整引用 `openrouter/anthropic/claude-sonnet-5.5`。[OpenRouter 账号模型目录](https://openrouter.ai/docs/api/api-reference/models/list-models-filtered-by-user-provider-preferences-privacy-settings-and-guardrails)

自定义服务商可选择 OpenAI Chat Completions、OpenAI Responses 或 Anthropic Messages。假设根地址是 `https://gateway.example/v1`，三种协议分别请求该地址下的 `/chat/completions`、`/responses` 和 `/messages`。界面会显示实际的生成请求地址。「高级设置」可覆盖请求路径，选择 Bearer Token、自定义密钥请求头（如 `x-api-key`）或无鉴权，也可以为只返回完整响应的网关关闭流式输出。

模型 ID 留空时，工作台从根地址下的 `/models` 读取目录，「测试连接」检查目录访问权限。如果服务商只给了模型 ID，可以每行填写一个。手填的模型会直接出现在选择器中，「测试连接」会向第一个模型发起一次简短的推理请求。管理已有连接时可更改名称、模型列表或密钥。更换地址、协议或请求路径后，点击「另存为新服务商」，已有 Work 和定时任务继续使用原来的连接。

密钥按服务商保存在本机数据目录的 `.model-settings.json`。旧版保存的 OpenAI 密钥、默认模型和浏览器选择继续可用。发送任务后，所选服务商会收到当前提问、相关对话历史和工具结果。本轮的后续工具调用继续使用启动时选定的服务商、模型和密钥。

Chat 和 Work 会在模型生成时逐段呈现 Markdown 正文，并显示模型发出的阶段说明。收到 Responses 模型的推理摘要时，对话会自动展开摘要并逐段更新，也可以手动收起。若本轮只收到推理用量，回答上方会说明这一点。刷新页面后，当前回复会从已接收的内容继续显示。[OpenAI 推理摘要](https://developers.openai.com/api/docs/guides/reasoning#reasoning-summaries)

### 搜索与读取网页

Chat 和 Work 的 `web_search` 默认跟随本轮对话模型。使用 OpenAI 或 Anthropic 官方连接时，工作台用本轮模型和密钥单独发送搜索词，可能产生额外费用。使用 OpenRouter 或自定义连接时，默认只提供 `web_fetch` 读取网页，不会自动把搜索词交给其他服务商。

在「设置 → 模型接入 → 联网搜索」中，可以为所有会话**指定模型**，也可以**设置备用模型**，仅在对话服务商未接入搜索时使用。可选已连接的 OpenAI 或 Anthropic 预设，也可手填模型 ID。所选模型或账号不支持搜索、请求失败时，工作台会报错，不会换账号重试。移除选中的搜索连接会恢复为跟随对话模型。

「可用工具」显示下一轮的搜索服务商和模型。执行轨迹记录实际使用的服务商、模型、摘要和来源网址。可用 `web_fetch` 继续核对原文。

网页读取支持公开 HTTP(S) 文本和 HTML，最多跟随五次重定向、读取 2 MiB 并返回前 32,000 个字符。使用本地 TUN 代理且 DNS 返回 198.18.0.0/15 模拟地址时，工作台默认会请求确认通过代理读取指定 HTTPS 站点。信任本机代理时，也可在启动服务前设置 `LOHU_WEB_FAKE_IP=1`。

### 引用文件、会话与回答

在输入框开头或空格后输入 `@`，也可以点输入框的 `@` 按钮。输入文件名会搜索当前工作区，方向键选择候选，Enter 引用文件或目录。按 Tab 或点目录右侧的箭头可以进入下一层。带空格的路径会保留引号，例如 `@"素材 目录/最终 方案.md"`。草稿、剪贴板和下一轮队列都保留这个写法。模型收到相对于本会话工作区的路径，需要内容时再用文件工具读取。

每次搜索最多列出 32 个文件或目录。按名称搜索时最多遍历 250 个目录、4,000 个条目。大项目里可以直接输入目录路径来缩小范围。使用默认托管工作区的新会话会在首次发送时创建空目录。要引用已有项目里的文件，可先在输入框选择该工作区。

项目里的图片也可以直接引用。例如，在 Chat 或 Work 里输入 `请看 @"项目 示意.png"，说说图上的布局`。支持图片输入的模型可以调用 `read_image` 读取 PNG、JPEG、GIF 或 WebP，单张上限为 5 MiB。「运行详情」会保留读取时的路径和原图。使用自定义 Responses 或 Messages 连接时，在「高级设置」的「支持图片输入的模型 ID」里每行填写一个视觉模型。

点击输入框的加号、将文件拖到输入区域，或直接粘贴截图，可将附件加入当前草稿。用 `@` 选择其他会话，可引用选择时的提问和最终回答。Chat 和 Work 使用 `read_attachment` 读取这些资料。单文件上限 5 MiB，图片识别使用支持图像的 OpenAI Responses 或 Anthropic Messages 模型，其他二进制文件可交给 Work 中的命令处理。附件保存在本机数据目录的 `attachments/` 内。

未发送的文字和附件引用按会话保存在当前浏览器。刷新或重开会话会恢复草稿，新建 Chat 和新建 Work 也各有一份草稿。发送后继续输入的文字会留给下一条消息。

选中回答里的原文，点「引用到草稿」会在原输入位置插入引用。点「引用到其他会话」可以选择一个 Chat 或 Work，摘录会追加到目标草稿并打开该会话。可以继续补充要求，再发送或排到下一轮。模型收到带 `>` 前缀的原文，历史消息会用引用块显示它。

### 从某一轮分叉或开侧聊

要沿着旧回答试另一种方案，点击那条 Chat 回答下的「从此轮分叉」。新 Chat 继承截至该轮的对话和工具记录，两边可以独立继续。点击「返回分叉起点」可以回看当时的原文，即使后来编辑重发了原提问也能找到。

想一边看原对话一边追问，可以点「从此轮开侧聊」，或在输入框发送 `/side` 从最新一轮开始。右侧会打开独立的 Chat。原对话正在运行时，侧聊可以使用已经完成的工具结果。关闭面板后，仍可从会话导航打开分支。

侧栏会显示哪些任务正在运行、等待审批、等你回复或等你审阅计划。后台会话结束后会出现未读标记，失败的任务另有提示。打开会话会标为已读，也可以用会话旁的信封手动切换。连接同一台 Lohu 服务的浏览器会同步这些标记。

### 整理会话和工作区

点 Chat 或 Work 记录旁的「…」可重命名、置顶或归档。归档会清除置顶和未读标记，保留对话、草稿和分支链接。运行中、已暂停或有消息排队的任务要先处理完才能归档。点列表标题旁的「查看已归档会话」可以搜索和恢复记录。打开已归档会话后直接发送消息，也会自动恢复。

在「视图选项」中选择「按工作区分组」或「平铺显示」。拖动会话，或点「…」里的「上移」「下移」，即可手动排序。分组时只能在组内调整，平铺时可以把不同项目的会话排在一起，原工作区绑定保持不变。当前浏览器分别记住 Chat 和 Work 的视图与顺序。切回「最近更新」会清除该模式的手动顺序。

点工作区分组标题或工作区选择器里项目旁的「…」，可以更改显示名称、调整顺序或移除项目。连接同一服务的浏览器会同步这些变更。移除后，历史会话仍可在「未分组」中使用原目录，磁盘文件和定时任务都会保留。新建页已有的草稿需要重新选择工作区才能发送。用「选择文件夹…」重新添加原目录即可恢复分组和自定义名称。

### 切换 Chat 和 Work

顶栏的 Chat 和 Work 可以随时切换。选择 Work 后可以直接输入交付要求并发送。侧边栏显示当前模式的记录，也可以从那里新建任务。

选择已配置的模型，在对话里明确交付物，例如「根据 README 生成中文上手指南，保存为 `getting-started.zh.md`」。回答完成后点击「去 Work 执行」。Lohu 会新建 Work 任务，用最近的对话生成任务说明并开始执行。任务页保留原对话入口，并显示工具确认创建的文件路径。

在同一个 Work 任务里，可以继续追问结果、补齐资料或追加修改要求。每轮沿用任务的工作区，使用已完成的对话和已确认的交付记录作为上下文。任务说明和交付文件会在顶部汇总，每轮都有独立的执行轨迹。

打开会话详情里的「文件」，或点击 Work 回答下的「预览文件」，可以在会话旁阅读 Markdown、PDF、静态 HTML、图片和源码。PDF 和长文本可以翻页，Markdown 和 HTML 可以切换源码。下一轮完成后，打开的预览会重新读取工作区版本。点击下载图标可取得原件。Work 可以用 `present_file` 交付脚本生成的 PDF、Office 文档或已有文件。

在 Git 工作区，展开回答下的「本轮工作区改动」可查看这一轮期间新增、修改或删除的文件，包含命令生成的文件。对比以开工时的工作树为准，已有编辑会标记；二进制或过大的差异只列文件。同目录中同时发生的其他编辑也会出现在比较结果里。

在 Work 输入框点击「先规划」，或输入 `/plan 任务要求`。可以先回答助手的问题、退回计划并给出修改意见。批准后才开放写入与命令工具。问题、计划版本和任务进度会保存在会话中，限时问题也可以稍后补答。

从 Chat 转交给 Work 时，来源固定在选定的那一轮。生成任务说明、执行、重启续跑和后续追问都可以核对这份来源。后来在 Chat 里追加的讨论或编辑过的版本只影响新的交接。

模型运行期间，按 Enter 或点「追加要求」可以纠正当前轮。新要求会保存在同一轮中，尚待审批的调用会撤回，模型下一次决策会使用更新后的要求。

要另起一轮，点「排到下一轮」。消息出现在输入框上方，发送前可以编辑或移除。模型仍在运行时，也可以点「转为本轮追加」。本机服务会在当前轮结束后按入队顺序逐条执行，关闭页面也会继续。Work 暂停时，队列会等到该轮执行完毕或你点「结束本轮」。如果排队时选用的模型已不可用，可以重新选择模型并点「用当前模型重试」。

Work 默认持续执行。每段默认可用 100 万累计 Token 和 30 分钟实际执行时间，等待用户审批的时间不计入。预算在模型和工具调用之间检查，已发出的调用可以先返回结果。连续三个工具批次的调用和结果相同、达到预算、模型暂时不可用或服务中断时，Work 会保存进度并暂停。

Work 会在同一轮中把较早、已完成的工具批次整理成进度摘要，保留最近的调用。摘要和原始工具记录都可在执行轨迹里展开。回到任务页点击「继续执行」，会沿用原来的模型与推理强度、已保存的摘要和近期工具结果，并获得一段新的执行预算。已完成的调用不会重新执行。点击「结束本轮」可停止当前执行，再输入新的要求。

如果某个工具已发出但没有留下结果，例如服务中断或 MCP 调用失去连接，工作台会提示核对实际状态。继续后会跳过该调用和本轮中参数相同的重试。未发出的调用可在恢复后继续，仍会按当前权限请求确认。恢复时可通过 `read_history` 读取已保存的文字和原图。超过 12,000 个 UTF-16 代码单元的工具输出和工具返回的受支持图片单独保存在本机 SQLite 中，运行记录保留摘录及引用。模型可按位置翻页，或指定图片编号重新查看。在运行详情中展开工具调用可打开完整输出和原图。

![Lohu 的 Work 任务，显示示例交付文件和写入确认记录](docs/screenshots/work.png)

点开「交付文件」可按轮次查看内置编辑工具保存的文本快照和行级 diff，也可展开对应的工具参数和返回值。「预览当前文件」和「打开原件」读取工作区中的当前版本。旧任务的路径记录也会保留。

Work 可以直接回复，也可以操作工作区文件。`create_document` 新建或另存文件，保留已有同名文件。`edit_file` 修改现有文件，原文必须精确匹配且只出现一次。两者都按内容校验 UTF-8，支持 SVG、HTML、源码、配置和 `Makefile` 等无后缀文本文件，单文件上限为 256 KiB。写入结果和冲突会记录在执行轨迹里。

默认情况下，模型请求写文件或调用 MCP 工具时，工作台会显示目标及参数，等待「允许一次」或「拒绝」。停止任务会取消待处理的确认。运行轨迹会保存确认记录。

跨文件修改时，`search_text` 支持正则、文件 glob 和游标翻页。`apply_patch` 用一份补丁新增、修改、移动或删除多个文本文件。Work 在写入前核对全部修改片段，遇到冲突会指出具体路径，成功后可查看各文件的变更。`edit_file` 也支持用 `after_line` 在指定行后插入文本，填 0 可插在文件开头。任务权限里的「内置编辑工具修改已有文件前须读取最新版本」可以要求先读后改。

**Chat 是只读问答助手。** 可以查阅工作区文件、附件、历史对话和定时任务，使用搜索、网页读取和 Skill，直接在对话中写草稿或代码。需要改文件、运行命令、操作桌面、修改外部数据或安排任务时，点击回答下方的「去 Work 执行」。Lohu 会沿用工作区和选中的讨论记录。Chat 不会自动启动 Work。

只读限制针对助手的工具操作。工作台仍会保存对话和附件，搜索和外部工具也可能向服务商发送信息。Chat 没有常规权限开关，旧对话的自动批准设置不再生效。调用受信任的只读 MCP 工具和需要授权的代理解析时，会逐次询问。

**Work** 在输入框旁点盾牌，或打开「运行详情」点当前任务权限，就能在发送前或运行中调整审批方式、文件与命令权限和授权目录。配置只对当前任务生效，重启后保留。保存后，符合新授权的待确认操作会继续执行。多个服务实例共用数据库时，请在发起操作的实例上处理待审批请求。

在「设置 → 通用 → 新 Work 任务的默认权限」选择「每次询问」「仅桌面免确认」或「完全访问」。新任务会保存创建时的选择，从 Chat 转交也使用 Work 的默认权限。

在「任务权限」的「额外可写目录」中，每行填写一个现有目录的绝对路径。此任务的内置文件工具可以按绝对路径读取、新建和编辑这些目录下的文件。工作区内继续使用相对路径。「文件与命令权限」决定内置写文件工具及命令的落盘范围，可选只读、工作区及授权目录可写（默认）或本机全部目录。macOS 通过 Seatbelt、Linux 通过 /usr/bin/bwrap 建立受限命令的文件沙箱。在 Windows 或沙箱不可用的系统，受限命令会报告原因。选择本机全部目录时，命令按系统账号权限执行。重启后可以查看任务保存的审批方式、目录和执行轨迹中的权限变更。

### 跨轮目标

新建 Work 时在输入框旁启用「跨轮目标」，任务内容就成为目标，默认最多执行 8 轮。已有 Work 可以在任务说明下展开「跨轮目标」，设置或修改目标和轮次上限。每轮使用之前的记录继续。模型通过 `report_goal` 说明完成依据或阻塞原因，达到轮次上限也会停止自动推进。可以暂停、继续、完成或清除目标。

勾选「服务重启后自动恢复」后，Work 会从已保存的轮次或者检查点接续。用户手动暂停、上次工具执行结果未知或自动恢复再次中断时，工作台会等待人工处理。

### 定时任务

选择模型和工作区后，在侧栏「定时任务」中填写执行要求、时间和重复周期，或在 Work 中提出「每周五下午五点，根据本工作区的笔记生成周报」。Chat 只能查看当前工作区的定时任务。定时任务保留创建时的模型、工作区和时区，每次触发都新建一个 Work 任务，沿用 Work 工具权限。

服务运行期间按时触发。停机期间错过多次执行时，重启后补发一次，再按原时区计算下次时间。「定时任务」可以暂停、恢复、删除，并从最近 20 次的执行历史跳转到相应任务。

### 工作区和本机数据

未选择目录时，新建 Chat 或独立 Work 会自动分配工作目录。npm CLI 默认使用 `~/.lohu/workspaces/`，从源码启动 Web 版时默认使用仓库里的 `.lohu/`。目录按本机日期和会话或任务 ID 划分。已有记录沿用原绑定目录，从 Chat 交接的 Work 会继承该 Chat 的目录。

要操作现有项目，可在输入框上方的工作区列表选择已有目录。在 macOS 上也可以点「选择文件夹…」打开系统选择器，Lohu 会登记并选中该目录。

首页显示当前模式下最近更新的三条未归档记录。点击「全部会话」或「全部任务」可打开完整列表。窗口够宽时，点「固定列表」即可让列表在切换会话时保持展开。

点击左侧的「全局搜索」或按 `⌘K` / `Ctrl+K`，可跨 Chat 和 Work 搜索标题、消息正文和工具记录，包括已归档会话。手机上先打开左上角菜单。默认搜索全部工作区，也可以指定一个工作区。用上下方向键选择结果，按 Enter 打开。

侧栏默认按工作区归组。按「最近更新」排序时，默认工作区按最近一轮的发送日期分为「今天」「昨天」「最近 7 天」和「更早」，没有日期的历史记录归入「更早」。

Chat 和 Work 都可以列目录（`list_files`）、按 `*`、`?`、`**` 模式找文件（`find_files`）、搜索正文（`search_text`）以及读 UTF-8 文本（`read_file`）。搜索支持最大 256 KiB 的单个文本文件。读文件可用 `start_line` 和 `line_count` 指定范围，从第 1 行起算。整文件读取上限是 32 KiB，按行读取支持最大 2 MiB 的文件，每次最多返回 200 行。

默认工具的访问范围限于工作区，跳过隐藏文件和常见依赖、构建目录。服务监听本机回环地址。从源码启动 Web 版时，可复制 [`.env.example`](.env.example) 为 `.env`，修改参数后重启。

| 环境变量         | 默认值  | 用途                                        |
| ---------------- | ------- | ------------------------------------------- |
| `LOHU_WORKSPACE` | 未设置  | 将新会话和 Work 的默认目录指定为固定路径    |
| `LOHU_DATA_DIR`  | `.data` | 保存会话数据库 `sessions.sqlite` 和模型设置 |
| `PORT`           | `4392`  | 本机 HTTP 服务端口                          |

从 Hala 升级时，Lohu 会继续读取已有的本地会话和配置。旧的 `HALA_*` 环境变量仍有效，同一项设置优先使用 `LOHU_*`。

相对路径以仓库根目录为基准。

### 接入 MCP 工具

打开「设置 → MCP 连接」添加服务，选择传输方式和可用模式。保存后可以测试连接、查看发现的工具，并随时启停。修改后下一轮生效。Lohu 把设置保存到本机数据目录（默认 `.data/`）的 `mcp.json`。也可以先手工准备该文件，并用 `LOHU_MCP_CONFIG` 指定另一份配置。

```json
{
  "mcpServers": {
    "project": {
      "url": "https://example.com/mcp",
      "description": "查询项目任务和进度",
      "modes": ["chat", "work"],
      "chatReadOnlyTools": ["project_status"]
    },
    "local": {
      "command": "node",
      "args": ["./my-mcp-server.mjs"],
      "modes": ["work"]
    }
  }
}
```

Streamable HTTP 用 `url` 和可选 `headers`。本地 stdio 用 `command`、`args`、可选 `env` 和 `cwd`。相对工作目录以配置文件所在目录为基准。省略 `modes` 时仅 Work 可用，`enabled: false` 可暂时关闭一个服务。

要允许 Chat 查询，请先测试连接，核对标有「声明只读」的工具。手动连接点「编辑」，插件连接点「可用模式」，选择 Chat，逐行填写信任的工具名。本机名单 `chatReadOnlyTools` 与服务声明必须同时满足。Chat 只会发现和调用名称唯一、明确标记 `readOnlyHint: true` 且未标为破坏性的工具。搜索、请求确认和确认后实际调用时，Chat 都会重新读取工具目录。旧配置即使包含 Chat，也需先指定名单。插件包不能自行授权。

[MCP 工具声明](https://modelcontextprotocol.io/specification/2025-11-25/schema#toolannotations)来自服务自身，无法验证远端实际行为。只接入可信的服务，尽量为 Chat 使用只读账号或凭据。

MCP 规范定义传输和消息协议，本机连接的配置路径和字段由各客户端管理。Lohu 当前使用官方 TypeScript SDK v1，支持 `2025-11-25` 及 SDK 可协商的更早协议版本。插件包内的连接使用 Agent Plugins 1.0 的便携配置格式。[MCP 传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [官方 SDK 版本说明](https://ts.sdk.modelcontextprotocol.io/)

选择模型后，可以直接要求它通过某个 MCP 服务处理任务。「可用工具」显示 `mcp_search_tools` 和 `mcp_call_tool`。Lohu 按服务搜索工具定义，再转发实际调用。客户端在首次搜索或调用时连接，后续复用，Lohu 退出时关闭连接。工具结果支持文本和结构化 JSON。使用支持图像的 OpenAI Responses 或 Anthropic Messages 模型时，本轮工具返回的图片也可以交给模型。HTTP 鉴权可配置请求头。

### 在 Work 中运行验证命令

Work 可通过 `run_command` 在任务目录运行测试和脚本。命令以启动 Lohu 的本机账号运行，可访问该账号有权访问的文件。启用逐次确认时，确认卡会展示完整命令和起始目录。工具返回退出码与最近 32,000 个字符的输出。长任务可选择后台执行，同一 Work 任务内用 `list_jobs`、`job_output` 和 `stop_job` 查看或停止。单个作业最多运行 30 分钟，关闭服务会结束作业。

### 在 Work 中使用本机桌面

Lohu 的依赖包含 Cua Driver SDK。安装依赖并启动 Lohu 后，打开 Work 的「可用工具」，可看到 `computer_list_apps`、`computer_get_window_state` 等桌面工具。它们操作的是 **Lohu 服务所在电脑的桌面**。 [Cua Driver 平台支持](https://cua.ai/docs/cua-driver/concepts/platform-support)

在 macOS 上，去「系统设置 → 隐私与安全性」，为启动 Lohu 的宿主应用（例如终端或 IDE）开启「辅助功能」和「屏幕与系统音频录制」，再重启相应应用和 Lohu。可以在 Work 中用 `computer_check_permissions` 查看系统识别的宿主及权限状态。 [进程内权限归属](https://cua.ai/docs/cua-driver/guides/use-the-sdk)

打开本机计算器，在 Work 中选 GPT-6.2 Astra 或 Sol，输入「使用 Lohu 的桌面工具读取计算器窗口截图，告诉我显示区里的数字」，检查调用的目标窗口并确认。截图作为工具结果发给所选模型。Lohu 在当前一轮中保留最近的截图，执行轨迹保存文字和原图引用，可在后续轮次按需回读。使用 Chat Completions 的模型可以读取工具的文字结果。

需要在同一任务内连续操作桌面时，可在确认卡片里点「始终允许桌面操作」。该任务会切换为「仅桌面免确认」，稍后可以在输入框旁的「任务权限」中撤销。升级时，已有 Work 任务会继承一次原来的授权，旧版单独授予的桌面权限对应「仅桌面免确认」。

### 加载 Agent Skills

将通用 Skill 放在 `~/.agents/skills/<名称>/SKILL.md`，或将项目专用 Skill 放在当前工作区的 `.agents/skills/<名称>/SKILL.md`。目录名与 YAML 头部的 `name` 一致，`description` 描述适用情况。项目内同名 Skill 优先，新增或修改后下一轮生效。[Agent Skills 客户端发现指南](https://agentskills.io/client-implementation/adding-skills-support#where-to-scan)

已有的 `<LOHU_DATA_DIR>/skills/` 仍作为兼容来源，同名时优先使用 `~/.agents/skills/` 中的版本。全局目录支持通过符号链接引用本机安装的 Skill。设置 `LOHU_SKILLS_DIR` 会用指定目录覆盖这两个默认全局来源。

「设置 → Skills」分区显示工作区、全局和已启用插件提供的 Skill。同名项会标明被覆盖的版本。启停只作用于当前工作区，未创建会话时修改「默认工作区」会设置之后新建默认会话的初始状态。点「在对话中使用」可以把 `$名称` 加入草稿。执行轨迹会记录显式读取的 Skill，以及 MCP 调用对应的服务和工具名称。

```markdown
---
name: weekly-report
description: 从本周任务和变更整理项目周报
---

先查本周已完成的事项，再核对仍在阻塞的任务。按完成、风险、下周计划输出。
```

选择模型后可以直接提出任务，让模型查看目录并选择 Skill。输入 `$weekly-report 汇总本周任务` 可以明确指定。模型通过 `read_skill` 读取正文和 Skill 目录内的 UTF-8 资料。Skill 的流程可以调用本轮已经接入的 MCP 工具。当前 Skill 支持指令和文本资料，可用工具由 Lohu 提供。

### 导入标准插件

在「设置 → 插件」中从本机选择一个包含根级 `plugin.json` 的目录。Lohu 按 Agent Plugins 1.0 校验清单，并从固定位置读取 `skills/` 和 `mcp.json`。插件内的 `mcp.json` 使用对应的 `$schema`，并为每个服务声明 `type`。导入会登记目录并显示识别到的组件，启用后才会加入工作台。移除登记会保留原目录和插件的持久数据。[Agent Plugins 1.0 规范](https://agent-plugins.org/specification)

导入的 MCP 连接以 `插件名称/服务名称` 显示在「MCP 连接」，可在那里调整运行模式、停用或测试。插件 MCP 支持 stdio 与 Streamable HTTP。stdio 子进程使用本机账号运行，插件只有在测试连接或工具发现时才会启动。Skills 的优先级依次为工作区、全局、插件。

## 架构

```mermaid
flowchart TB
    accTitle: Lohu 架构
    accDescr: 浏览器通过 HTTP 和 SSE 连接本机服务。Cordis 运行时装配会话存储、模型循环、工作区工具、MCP 和 Skill。
    Web["浏览器 · @lohu/web<br/>界面组件 · @lohu/ui"]
    Server["本机 HTTP 服务<br/>@lohu/server"]
    Settings[("模型设置")]
    Runtime["Cordis 运行时 · @lohu/core"]
    Loop["本地测试循环 / 模型循环"]
    Store[("SQLite · 会话与事件")]
    Adapter["@lohu/providers"]
    Tools["工作区工具"]
    MCP["@lohu/plugin-mcp"]
    Skills["@lohu/plugin-skills"]
    Packages["Agent Plugins 1.0<br/>@lohu/plugin-agent-plugins"]

    Web <-->|"HTTP / SSE<br/>@lohu/protocol"| Server
    Server <-->|"读写"| Settings
    Server <-->|"任务与会话"| Runtime
    Runtime <-->|"持久化"| Store
    Runtime --> Loop
    Loop <-->|"模型模式 · 请求决策"| Adapter
    Loop <-->|"工具调用与结果"| Tools
    Loop <-->|"搜索与调用"| MCP
    Loop <-->|"按工作区发现与读取"| Skills
    Packages -->|"附带的 MCP 连接"| MCP
    Packages -->|"附带的 Skills"| Skills
    Adapter -->|"Responses 或 Chat Completions"| OpenAI["OpenAI API"]
    Adapter -->|"Messages"| Anthropic["Anthropic API"]
    Adapter -->|"Chat Completions"| OpenRouter["OpenRouter"]
    Adapter -->|"连接选定的协议"| Gateways["自定义服务商"]
    MCP <-->|"stdio 或 Streamable HTTP"| External["MCP Server"]
    Tools -->|"读取资料、创建 Work 交付文件"| Workspace["本地工作区"]
```

### 一轮任务如何完成

**发送前的预览**在本机估算输入。打开输入区的「上下文分析」可以查看模型容量、窗口来源、当前窗口和可用输入。编辑草稿和打开预览都不会调用模型。选择标准、扩展或自定义窗口后，点击「保存窗口」，设置对同一连接下使用该模型的所有会话生效。长输入可能提高整次请求的费用。

**输入预算**优先采用服务商目录提供的窗口，其次使用[内置模型配置](packages/providers/src/windows.ts)。刷新 OpenRouter 或兼容网关的模型列表时会更新本地窗口记录和接口提供的输入上限。Anthropic 使用预设列表，在「模型接入」里对已保存的连接点击「测试连接」可更新输入上限。已知窗口至少预留 5% 给输出和估算误差，小窗口、明确的输出预留或 API 输入上限会进一步降低可用输入。例如 GPT-6.2 Astra 标准窗口可输入约 258,400 Token，GPT-6.1 Terra 约 475,000 Token。窗口未知且没有手动配置时，沿用 96,000 Token 输入和 32,000 Token 历史的保护值。

**历史保留**按本次请求的剩余空间计算。已知窗口下，历史和当前工具结果共享扣除指令、工具定义和草稿后的预算。空间不足时优先保留近期问答和工具配对，较长的工具结果可通过执行轨迹回查原文。预览按本地摘录估算，发送时生成的摘要长度可能不同。

**自动压缩**发生在 Chat 或 Work 发送新一轮时。如果历史超出本轮可用空间，Lohu 优先保留最近能放下的轮次，把较早的已完成对话交给本轮模型整理。再次压缩时，模型合并上次摘要和新增的对话，提取目标、偏好、约束、已确认的决定、文件、进度和待办。原消息与工具结果仍可回查。

会话空闲时，输入 `/compact` 并发送即可**手动压缩**。多轮会话保留最近一轮原文。只有压缩后确实更短才会保存，重复操作不会重新压缩已经覆盖的轮次。

**模型调用与降级**。生成摘要会把待整理的历史内容发送给当前模型，可能产生额外费用。摘要请求禁用工具。模型不可用、30 秒内未返回或没有可用摘要时，Lohu 尝试使用本地摘录。主动取消或压缩期间会话已变化时，过期的手动摘要不会写入。

在「上下文分析」和运行详情中可以展开模型摘要或本地摘录，核对覆盖轮次与压缩前后的历史 Token 估算。运行详情还展示服务商返回的实际用量。Work 运行中产生的自动摘要和工具进度摘要都计入本段执行预算。

Chat 和 Work 每次请求都会读取适用的 `AGENTS.md`。工作台依次加载本机数据目录和 `~/.agents/` 下的用户指令，然后从绑定的工作区根目录加载到本次访问的子目录。子目录文件只指导对应目录。首次直接修改某个子目录时，如果那里有模型尚未看到的指令，Work 会先读取指令，再重新生成修改。重启、外部更新或删除文件后，预览和实际请求都会使用磁盘上的版本。

环境上下文可按需启用。设置 `LOHU_CONTEXT_TIME=1` 注入本机时间，`LOHU_CONTEXT_TIME_ZONE` 可指定 IANA 时区（如 `Asia/Shanghai`）。设置 `LOHU_CONTEXT_TMUX=1` 并从 tmux 窗格启动工作台时，模型还能看到该窗格的编号。

需要核对早期约定时，模型可以用 `search_history` 按原文或工具名定位记录，也可以从最早一条开始浏览。`read_history` 按返回的位置分页读取提问、回答或工具交回的文本。默认搜索本会话，以及用户转交给这个 Work 时的来源 Chat 快照。比如问“按第一轮约定的颜色继续”，即使第一轮已从请求中省略，模型也能回去核对当时的颜色和编号。

在「全局搜索」中点击标题可切换到对应会话。点击正文摘录可分页核对原文，再点「打开原会话」定位到对应轮次。

要让模型查找以前讨论过的决定，可以直接问“查一下这个工作区以前怎么定的”。模型可显式使用 `scope=workspace` 查询同一工作区的其他会话，用 `list_sessions` 查看工作目录、会话和 Work 的交接来源。各自创建的默认项目目录独立，编辑后被替换的轮次仅能通过已有的交接快照回读。

整理新闻时，搜索结果和网页正文按估算用量占用空间。支持本地估算的模型会优先使用本轮成功返回的完整工具结果（单条最多 48,000 个 UTF-16 代码单元）。空间不足时，Lohu 优先缩短工具正文，尽量保留问题、回答和配对的工具调用。追问或恢复任务时，较长的工具结果使用运行记录中的摘录，原文仍可回读。

输入框的百分比表示本次估算输入占实际输入预算的比例。只有预计下次请求会摘录或省略整轮对话时，入口才显示“将精简历史”。如果只是网页等工具结果较长，展开「上下文分析」可以看到截短了多少条结果，以及模型能回读哪些原文。

1. **提交与订阅。** 网页通过 HTTP 提交任务，并通过 SSE 接收运行事件。服务端先持久化事件，浏览器重连时按事件游标补齐缺失记录。
2. **决策与执行。** 在模型模式下，所选服务商的适配器把模型响应转换为工具请求或回答。模型请求工具时，运行循环执行调用、记录参数和结果，再把结果交回模型。
3. **结束或暂停。** 模型返回完成状态和非空的最终文本，且当前没有工具请求时，适配器交回最终回答。内置适配器允许 SDK 对可重试的模型请求重试两次。Work 按执行预算和工具调用结果决定何时暂停，Chat 在连续八次模型决策后还需要执行时以错误结束。同一会话一次只执行一个任务，也可以取消当前任务。

### 仓库结构

| 包                                                             | 职责                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------- |
| [`@lohu/web`](apps/web)                                        | Vite 工作台，管理会话导航、模型选择和 SSE 连接           |
| [`@lohu/ui`](packages/ui)                                      | 基于 shadcn/ui 的独立 React 组件包，提供输入区和运行轨迹 |
| [`@lohu/server`](apps/server)                                  | 装配运行时，提供本机 HTTP API、模型配置和事件推送        |
| [`@lohu/core`](packages/core)                                  | 定义 Cordis 服务契约，实现智能体循环、工具与会话         |
| [`@lohu/providers`](packages/providers)                        | 注册模型服务商、路由模型请求并适配各家的接口             |
| [`@lohu/plugin-mcp`](packages/plugins/mcp)                     | 连接 MCP Server，并按需搜索和调用工具                    |
| [`@lohu/plugin-skills`](packages/plugins/skills)               | 发现 Agent Skills，提供按需加载和文本资源读取            |
| [`@lohu/plugin-agent-plugins`](packages/plugins/agent-plugins) | 校验标准插件包并提供 Skills 和 MCP 配置                  |
| [`@lohu/protocol`](packages/protocol)                          | 定义客户端和服务端共享的事件、会话快照与配置结构         |

## 插件开发

服务端在[启动入口](apps/server/src/main.ts)装配插件。核心的 [`createRuntime`](packages/core/src/runtime.ts) 通过 `plugins` 配置将以下服务注入 Cordis。

- `sessions`、`tools`、`loop` 分别替换会话存储、工具集和运行循环。默认实现使用 SQLite、只读工作区工具和固定测试循环。
- `toolProvider` 可通过 Cordis 增量提供工具。组件提供 `toolProvider` 服务，`forScope({ mode, directory, workspaceId })` 返回当前任务能使用的 `ToolService` 列表。工具按返回顺序合并，基础工具和较早的来源优先处理同名调用。内置模型循环、上下文预览和「可用工具」共用工作区与模式解析。标准包的 MCP 连接由同一个 MCP 工具提供器装配。
- 内置 Chat 循环仅接入由宿主显式标记 `readOnly: true` 的 `ToolService`，并按本轮目录分派。将读写工具拆成不同服务，写入服务仅提供给 Work。宿主需要启用 `toolApprovals` 以处理敏感读取的逐次确认，否则 Chat 拒绝此类调用。该标记是宿主对实现的承诺，无法约束任意进程内插件或自定义循环。
- `skillProvider` 随工作区解析可用 Skill，提供名称和简介、显式选择的指令以及 `read_skill` 工具。内置模型循环和上下文预览使用同一套加载规则。
- `modelProvider` 按模型 ID 和生成设置提供本轮的 `ModelService`。在 `@lohu/providers` 实现 `ModelAdapter` 的 `createModel` 和 `listModels`，声明服务商 ID、名称及模型预设，再加入 `modelAdapters`。工作台会按注册信息显示连接和模型。使用 `model` 也可以为模型模式注入单个模型服务。[服务商注册入口](packages/providers/src/index.ts) · [OpenAI 适配器](packages/providers/src/openai/index.ts) · [Anthropic 适配器](packages/providers/src/anthropic/index.ts)

安装依赖后，将下面的示例保存为仓库根目录的 `example.ts`，运行 `node example.ts` 即可查看一轮任务的完整事件。

```ts
import { createRuntime } from '@lohu/core'

const runtime = await createRuntime({
  profile: 'scripted',
  directory: 'examples/notes',
  database: ':memory:',
})

try {
  const sessionId = runtime.sessions.create()
  const run = runtime.start(sessionId, '这个项目怎么启动？')
  await run.done
  console.dir(runtime.sessions.get(sessionId)?.runs[0]?.events, { depth: null })
} finally {
  await runtime.close()
}
```

### 复用界面组件

在仓库根目录运行 `corepack pnpm ui:demo`，打开[组件总览](http://127.0.0.1:4394/)。页面只展示 [src/components](packages/ui/src/components) 下的组件，每个文件对应一个展示区。同一页可比较样式、尺寸与交互状态，切换明暗主题和主题色。用中文、组件名或文件名搜索目录，点击跳到对应组件，例如 [Button](http://127.0.0.1:4394/#Button)。展开「源码」可对照组件实现和示例写法，重置仅影响当前组件。

新增组件时，在 [examples](packages/ui/demo/examples) 添加直接引用 `#components/文件名` 的示例，再登记到[演示目录](packages/ui/demo/catalog.ts)。例如 `search-input.tsx` 对应 `SearchInput.tsx`。测试会核对组件文件、示例和目录是否一一对应。

`@lohu/ui` 可通过 `corepack pnpm --filter @lohu/ui build` 独立构建，输出 ESM、类型声明和 CSS。使用方需要 React 19、React DOM 19，并导入 `@lohu/ui/styles.css`。基础组件使用 shadcn/ui 的 Base UI 版本，样式使用 Tailwind CSS 与 `cn`。`ThemeScope` 将主题变量传给对话框、抽屉和浮层。[Lohu 设计系统](DESIGN.md)

在 `packages/ui` 下运行 `corepack pnpm dlx shadcn@4.24.1 add <组件名>` 添加基础组件。CLI 读取 [components.json](packages/ui/components.json)，并将源码写入 [src/components](packages/ui/src/components)。会话输入区、模型接入和运行详情在组件包内复用这些基础组件。

### 修改和分享主题

在 shadcn 配置指向的 [styles.css](packages/ui/src/styles.css) 里修改全局变量。浅色和深色分别使用 `:root` 与 `.dark` 变量块，`--primary` 和 `--primary-foreground` 控制主按钮底色和文字，`--radius` 控制 Maia 的基础圆角。字体在同一个文件的 `@theme` 块中配置。

分享配色和圆角时，可以把浅色、深色变量块复制到其他 shadcn 项目。Lohu 的「主题色」选为「默认」时使用文件中的主色，选用其他主题色时，主按钮和焦点会使用该设置。

<details>
<summary>本地 HTTP API</summary>

| 端点                                                           | 用途                                                        |
| -------------------------------------------------------------- | ----------------------------------------------------------- |
| `GET /api/config`                                              | 读取循环、服务商列表 `modelProviders`、工作区及工具说明     |
| `GET /api/work-access` · `POST /api/work-access`               | 读取或设置 Work 工具权限 `ask`、`desktop`、`full`           |
| `GET /api/tools`                                               | 按 `mode` 和可选 `sessionId` 或 `workspaceId` 读取工具列表  |
| `POST /api/workspaces`                                         | 用 `directory` 登记本机目录并返回工作区 ID                  |
| `POST /api/workspaces/pick`                                    | 用 macOS 选择器登记工作区，取消时返回 `null`                |
| `GET /api/model-settings`                                      | 按可选的 `provider` 查询参数读取密钥保存状态                |
| `POST /api/model-settings`                                     | 为指定的 `provider` 保存 `apiKey` 并返回运行配置            |
| `POST /api/model-settings/test`                                | 检查模型目录，或向手填列表中的第一个模型发送测试请求        |
| `GET /api/models`                                              | 按可选的 `provider` 查询参数读取可见模型                    |
| `GET /api/extensions/mcp` · `POST /api/extensions/mcp`         | 读取和更新 MCP 连接与可用模式                               |
| `POST /api/extensions/mcp/test`                                | 测试连接并返回工具列表                                      |
| `GET /api/extensions/skills` · `POST /api/extensions/skills`   | 按 `workspaceId` 查看、启停 Skills                          |
| `GET /api/extensions/plugins` · `POST /api/extensions/plugins` | 查看、导入、启停或移除标准插件登记                          |
| `POST /api/extensions/plugins/pick`                            | 在 macOS 选择标准插件目录                                   |
| `GET /api/sessions` · `POST /api/sessions`                     | 列出有任务的会话 · 创建会话                                 |
| `GET /api/sessions/:id`                                        | 获取带 `cursor` 的会话快照                                  |
| `GET /api/sessions/:id/events?after=<cursor>`                  | 回放并订阅事件，重连时优先使用 `Last-Event-ID`              |
| `POST /api/sessions/:id/runs`                                  | 提交任务，返回 HTTP 202 和运行 ID                           |
| `POST /api/sessions/:id/work`                                  | 用 `sourceRunId` 交接对话，以 `taskId` 创建并启动 Work 任务 |
| `POST /api/work`                                               | 用 `prompt` 和 `taskId` 直接创建并启动 Work 任务            |
| `POST /api/sessions/:id/runs/:runId/cancel`                    | 取消正在执行的任务                                          |
| `POST /api/sessions/:id/approvals/:approvalId`                 | 用 `allow` 决定一条待处理的工具确认                         |

POST 使用 `application/json`。提交任务时传入 `prompt` 和可选的 `model`。模型引用使用 `provider/model-id`，例如 `anthropic/claude-sonnet-5-5`。旧客户端的无前缀 ID 继续选择 OpenAI。`null` 启用本地测试模式，省略则使用运行时默认值。模型模式可选传入 `reasoningEffort`，例如 `high`，档位需与所选模型兼容。

通过 API 添加自定义服务商时，向 `POST /api/model-settings` 发送 `provider: "custom"`、`baseURL` 和 `protocol`（`chat-completions`、`responses` 或 `messages`）。可选配置有 `name`、`requestPath`、`modelIds`、`stream` 和 `auth`（`bearer`、`header` 或 `none`）。使用密钥时提供 `apiKey`，使用自定义密钥请求头时可用 `keyHeader` 指定头名。响应的 `modelProviders` 包含后续读取目录、更新密钥或提交任务所需的稳定 ID。旧版 `openai-compatible` 配置继续使用 Chat Completions。

`POST /api/sessions` 和 `POST /api/work` 可接收 `workspaceId`。省略时使用 `GET /api/config` 中的默认工作区策略 `managedWorkspaces`。默认自动分配开启时，`GET /api/sessions/:id` 会在 `workspace` 中返回实际目录。从会话交接时，任务继承源会话的 `workspaceId`。

</details>

## 开发与验证

### 从源码运行 Web 版

准备 Node.js 24 或更新版本和 Corepack。仓库通过 `packageManager` 固定 pnpm 10.34.9。在仓库根目录运行下面的命令。

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm dev
```

保存 `apps/web/src` 或 `packages/ui/src` 下的组件和样式后，开发页面会自动更新。Vite 在 4391 端口提供页面，并将 API 请求转发到本机服务（默认端口 4392）。开发时从 API 端口打开工作台也会跳转到 Vite 页面。[打开本地开发页面](http://127.0.0.1:4391)

预览生产构建时运行 `corepack pnpm start`。已有构建产物可用 `corepack pnpm serve` 直接启动。

从源码调试 CLI 时，先运行 `corepack pnpm cli:build`，再用 `node apps/cli/dist/cli.js web` 启动。

### macOS 桌面版开发

```sh
corepack pnpm desktop:dev
corepack pnpm desktop:package
```

`desktop:dev` 打开桌面开发窗口。`desktop:package` 生成当前 macOS 架构的测试 `.dmg`，保存在 `apps/desktop/dist/test-packages/`。磁盘映像校验通过后，打包脚本保留当前架构最近两份测试包。测试包使用 ad hoc 签名。

桌面版默认使用 `127.0.0.1:4393`，会话、模型配置和默认工作目录位于 Lohu 的应用数据目录。开发时可用 `LOHU_DESKTOP_PORT` 覆盖端口。

### 检查与测试

```sh
corepack pnpm check                    # Oxfmt、类型感知 Oxlint 和 TypeScript 检查
corepack pnpm test                     # Vitest 执行运行时、HTTP、SSE 和 React 组件测试
corepack pnpm build
corepack pnpm exec playwright install chromium
corepack pnpm test:e2e                 # Vitest 运行 Playwright 桌面和移动视口测试
```

测试使用固定循环和模型替身，运行时无需真实的模型 API Key。浏览器测试使用独立的临时数据库。本机已安装 Chrome 时，可用 `PLAYWRIGHT_CHANNEL=chrome corepack pnpm test:e2e` 运行。

## 设计参考

Lohu 的名字取自 low 和 hue，取意于夜里一抹柔和的光。

项目参考了 DeepSeek Harness 的插件装配、工作区导航和运行轨迹，以及 Pi 的智能体循环与事件设计。[DeepSeek Harness 架构](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md) · [DeepSeek Harness 界面](https://www.deepseek.com/en/harness/) · [Pi 智能体核心](https://github.com/earendil-works/pi/blob/main/packages/agent/README.md)
