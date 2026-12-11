# dsh 上游能力核对索引

[当前关键功能 TODO](dsh-parity.md) · [完整 dsh 对标清单](dsh-parity.md#parity)

按 dsh 的包、工具名或子系统可查到对应的 Lohu 待办。升级时沿同一组上游目录查找新增能力。依据是 2026-12-11 核对的官方源码 `0.2.3-alpha.4`，提交 `da0d984`。表中编号可直接跳到验收条件。[固定源码快照](https://github.com/deepseek-ai/deepseek-harness/tree/da0d9842537f4ce472691d53ad9467eaa5a0b0a8)

## 启动配置与分发入口

上游定义了 5 个 CLI Profile。Web 在基础组合之上装配服务和客户端，桌面版另加自己的宿主层。各会话还可选 Agent 预设。[Profile 注册表][bundles] · [基础组合][base] · [Web 组合][web-bundle] · [Web 预设清单][web-presets] · [桌面宿主][desktop-host]

| 入口          | 上游用途                                      | Lohu 待办                                                                    |
| ------------- | --------------------------------------------- | ---------------------------------------------------------------------------- |
| `web`         | 浏览器工作台与本机 Host                       | [D01](dsh-parity.md#d01)、[D08](dsh-parity.md#d08)、[X03](dsh-parity.md#x03) |
| `headless`    | 执行一项任务，输出文本或事件流后退出          | [D02](dsh-parity.md#d02)                                                     |
| `sdk`         | 经 stdio 提供完整 SDK 运行时                  | [D03](dsh-parity.md#d03)                                                     |
| `sdk-minimal` | 为 SDK 提供最小配置，按需加插件               | [D03](dsh-parity.md#d03)、[X02](dsh-parity.md#x02)                           |
| `acp`         | 通过 Agent Client Protocol 接受客户端控制     | [D04](dsh-parity.md#d04)                                                     |
| Desktop       | macOS、Windows 原生外壳，安装、更新与故障恢复 | [D05](dsh-parity.md#d05)、[D06](dsh-parity.md#d06)、[D07](dsh-parity.md#d07) |

## 官方分发的插件

固定快照列有 22 个随发行版提供的可选包、2 个按需安装包和 7 个单独发布的官方连接器。包名省略公共前缀 `@deepseek-ai/dsh-`，点击可读对应包说明。可选包的默认开关、平台限制、是否出现在管理页由上游分别配置。例如桌面原生 Office 预览仅在 Desktop 呈现。[分发注册表][bundles] · [插件管理器呈现规则][presentation]

| 分发方式 | 官方包                                                                         | Lohu 待办                                                                    |
| -------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| 可选     | [cua-bundle][pkg-cua-bundle]                                                   | [R09](dsh-parity.md#r09)                                                     |
| 可选     | [cua-mcp][pkg-cua-mcp]                                                         | [R10](dsh-parity.md#r10)                                                     |
| 可选     | [timeline][pkg-timeline]                                                       | [A11](dsh-parity.md#a11)                                                     |
| 可选     | [office-frame-forwarding-bundle][pkg-office-frame-forwarding-bundle]           | [F12](dsh-parity.md#f12)                                                     |
| 可选     | [experimental-session-search][pkg-experimental-session-search]                 | [S12](dsh-parity.md#s12)                                                     |
| 可选     | [experimental-ralph-bundle][pkg-experimental-ralph-bundle]                     | [A10](dsh-parity.md#a10)                                                     |
| 可选     | [experimental-terminal-bundle][pkg-experimental-terminal-bundle]               | [R07](dsh-parity.md#r07)、[R08](dsh-parity.md#r08)                           |
| 可选     | [experimental-badge-skill-bundle][pkg-experimental-badge-skill-bundle]         | [X14](dsh-parity.md#x14)                                                     |
| 可选     | [experimental-session-titles-bundle][pkg-experimental-session-titles-bundle]   | [S04](dsh-parity.md#s04)                                                     |
| 可选     | [experimental-voice-input-bundle][pkg-experimental-voice-input-bundle]         | [U07](dsh-parity.md#u07)                                                     |
| 可选     | [read-aloud-bundle][pkg-read-aloud-bundle]                                     | [U08](dsh-parity.md#u08)                                                     |
| 可选     | [experimental-cot-translation-bundle][pkg-experimental-cot-translation-bundle] | [U10](dsh-parity.md#u10)                                                     |
| 可选     | [experimental-auto-review][pkg-experimental-auto-review]                       | [R04](dsh-parity.md#r04)                                                     |
| 可选     | [experimental-inspector-profile][pkg-experimental-inspector-profile]           | [U05](dsh-parity.md#u05)                                                     |
| 可选     | [experimental-liveshare][pkg-experimental-liveshare]                           | [I13](dsh-parity.md#i13)                                                     |
| 可选     | [experimental-plugin-market-bundle][pkg-experimental-plugin-market-bundle]     | [X11](dsh-parity.md#x11)                                                     |
| 可选     | [experimental-tool-worktree][pkg-experimental-tool-worktree]                   | [F14](dsh-parity.md#f14)                                                     |
| 可选     | [experimental-forge-bundle][pkg-experimental-forge-bundle]                     | [F14](dsh-parity.md#f14)、[I10](dsh-parity.md#i10)、[I11](dsh-parity.md#i11) |
| 可选     | [deepseek-chat-import][pkg-deepseek-chat-import]                               | [S14](dsh-parity.md#s14)                                                     |
| 可选     | [session-auto-resume][pkg-session-auto-resume]                                 | [A05](dsh-parity.md#a05)                                                     |
| 可选     | [client-ui-connectors][pkg-client-ui-connectors]                               | [I01](dsh-parity.md#i01)、[X08](dsh-parity.md#x08)                           |
| 可选     | [client-ui-environment][pkg-client-ui-environment]                             | [R12](dsh-parity.md#r12)                                                     |
| 按需     | [subagent-claude-code][pkg-subagent-claude-code]                               | [A07](dsh-parity.md#a07)                                                     |
| 按需     | [subagent-codex][pkg-subagent-codex]                                           | [A07](dsh-parity.md#a07)                                                     |
| 连接器   | [feishu][pkg-feishu]                                                           | [I02](dsh-parity.md#i02)                                                     |
| 连接器   | [wecom][pkg-wecom]                                                             | [I03](dsh-parity.md#i03)                                                     |
| 连接器   | [dingtalk][pkg-dingtalk]                                                       | [I04](dsh-parity.md#i04)                                                     |
| 连接器   | [tencent-meeting][pkg-tencent-meeting]                                         | [I05](dsh-parity.md#i05)                                                     |
| 连接器   | [notion][pkg-notion]                                                           | [I06](dsh-parity.md#i06)                                                     |
| 连接器   | [tencent-docs][pkg-tencent-docs]                                               | [I07](dsh-parity.md#i07)                                                     |
| 连接器   | [linear][pkg-linear]                                                           | [I08](dsh-parity.md#i08)                                                     |

调度已并入 Web 组合，Team 由会话模式启用。注册表里的三个已退役包用于识别旧配置。另有通过显式组合使用的能力，例如侧聊、IM、Webhook、浏览器自动化、Hooks、独立桌面操作后端和 Web Worker，分别见 [S08](dsh-parity.md#s08)、[I09](dsh-parity.md#i09)、[I12](dsh-parity.md#i12)、[R11](dsh-parity.md#r11)、[X13](dsh-parity.md#x13)、[R10](dsh-parity.md#r10)、[D12](dsh-parity.md#d12)。[上游实验包目录][experimental] · [上游组合说明][architecture]

## 模型可调用的工具

上游工具表列出 39 个工具包。下表保留包与工具名的对应关系，包括持久与单次 Shell 共用名称，以及 `subagent_fork` 的发行别名。具体会话还会按预设、平台、凭据和所装插件加载动态工具，例如 CUA 与外部 MCP。[官方工具目录及收录口径][tool-catalog]

| 工具包                                                                                        | 模型可见的名称                                                                                                            | Lohu 待办                                                                                              |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [im][schema-im]                                                                               | `im_history`、`im_members`、`im_read`、`im_read_file`、`im_read_image`、`im_reply`、`im_send`、`im_send_file`             | [I09](dsh-parity.md#i09)                                                                               |
| [tool-session-control][schema-tool-session-control]                                           | `session_send_message`                                                                                                    | [S15](dsh-parity.md#s15)                                                                               |
| [plugin-manager][schema-plugin-manager]                                                       | `plugin_manager`                                                                                                          | [X10](dsh-parity.md#x10)、[X12](dsh-parity.md#x12)                                                     |
| [plugin-market][schema-plugin-market]                                                         | `plugin_market`                                                                                                           | [X11](dsh-parity.md#x11)                                                                               |
| [mcp-resources][schema-mcp-resources]                                                         | `list_mcp_resource_templates`、`list_mcp_resources`、`read_mcp_resource`                                                  | [X07](dsh-parity.md#x07)                                                                               |
| [experimental-browser-use-stagehand-native][schema-experimental-browser-use-stagehand-native] | `stagehand_act`、`stagehand_extract`、`stagehand_navigate`、`stagehand_observe`、`stagehand_screenshot`、`stagehand_tabs` | [R11](dsh-parity.md#r11)                                                                               |
| [tool-ask-user][schema-tool-ask-user]                                                         | `ask_user_question`                                                                                                       | [A01](dsh-parity.md#a01)                                                                               |
| [tool-registry-ptc][schema-tool-registry-ptc]                                                 | `run_code`                                                                                                                | [R13](dsh-parity.md#r13)                                                                               |
| [plan-mode][schema-plan-mode]                                                                 | `exit_plan_mode`                                                                                                          | [A02](dsh-parity.md#a02)                                                                               |
| [tool-bash][schema-tool-bash]                                                                 | `bash`                                                                                                                    | [R05](dsh-parity.md#r05)、[R06](dsh-parity.md#r06)                                                     |
| [tool-document][schema-tool-document]                                                         | `document_convert`、`document_recalculate`、`document_render`                                                             | [F11](dsh-parity.md#f11)                                                                               |
| [tool-present][schema-tool-present]                                                           | `present`                                                                                                                 | [F08](dsh-parity.md#f08)                                                                               |
| [tool-pwsh][schema-tool-pwsh]                                                                 | `pwsh`                                                                                                                    | [R06](dsh-parity.md#r06)                                                                               |
| [tool-cordis][schema-tool-cordis]                                                             | `cordis_inspect`                                                                                                          | [X12](dsh-parity.md#x12)                                                                               |
| [tool-bash-persistent][schema-tool-bash-persistent]                                           | `bash`                                                                                                                    | [R07](dsh-parity.md#r07)                                                                               |
| [tool-pwsh-persistent][schema-tool-pwsh-persistent]                                           | `pwsh`                                                                                                                    | [R07](dsh-parity.md#r07)                                                                               |
| [tool-str-replace-editor][schema-tool-str-replace-editor]                                     | `str_replace_editor`                                                                                                      | [F03](dsh-parity.md#f03)、[F04](dsh-parity.md#f04)                                                     |
| [tool-fs][schema-tool-fs]                                                                     | `apply_patch`、`edit`、`read`、`read_image`、`write`                                                                      | [F01](dsh-parity.md#f01)、[F03](dsh-parity.md#f03)、[F04](dsh-parity.md#f04)、[F05](dsh-parity.md#f05) |
| [tool-fs-search][schema-tool-fs-search]                                                       | `glob`、`grep`                                                                                                            | [F01](dsh-parity.md#f01)、[F02](dsh-parity.md#f02)                                                     |
| [tool-environment][schema-tool-environment]                                                   | `change_host`                                                                                                             | [R12](dsh-parity.md#r12)                                                                               |
| [tool-terminal][schema-tool-terminal]                                                         | `terminal_close`、`terminal_list`、`terminal_open`、`terminal_read`、`terminal_send`、`terminal_signal`                   | [R07](dsh-parity.md#r07)                                                                               |
| [terminal-panel][schema-terminal-panel]                                                       | `user_terminal_list`、`user_terminal_read`                                                                                | [R07](dsh-parity.md#r07)、[R08](dsh-parity.md#r08)                                                     |
| [tool-goal][schema-tool-goal]                                                                 | `create_goal`、`get_goal`、`update_goal`                                                                                  | [A04](dsh-parity.md#a04)                                                                               |
| [tool-schedule][schema-tool-schedule]                                                         | `schedule_create`、`schedule_edit`、`schedule_list`、`schedule_view`                                                      | [A12](dsh-parity.md#a12)、[A13](dsh-parity.md#a13)、[A14](dsh-parity.md#a14)                           |
| [tool-lsp][schema-tool-lsp]                                                                   | `lsp`                                                                                                                     | [F13](dsh-parity.md#f13)                                                                               |
| [tool-ralph][schema-tool-ralph]                                                               | `ralph`                                                                                                                   | [A10](dsh-parity.md#a10)                                                                               |
| [tool-skill][schema-tool-skill]                                                               | `skill`                                                                                                                   | [X04](dsh-parity.md#x04)、[X05](dsh-parity.md#x05)                                                     |
| [tool-session-list][schema-tool-session-list]                                                 | `list_session`、`list_workspace`                                                                                          | [S12](dsh-parity.md#s12)                                                                               |
| [tool-session-query][schema-tool-session-query]                                               | `session_event_read`、`session_event_search`、`session_event_trace`、`session_search`、`session_trace`                    | [S12](dsh-parity.md#s12)                                                                               |
| [experimental-tool-subagent-oar][schema-experimental-tool-subagent-oar]                       | `subagent_oar`                                                                                                            | [A07](dsh-parity.md#a07)                                                                               |
| [tool-subagent][schema-tool-subagent]                                                         | `list_subagent_models`、`subagent`，发行别名 `subagent_fork`                                                              | [A06](dsh-parity.md#a06)、[A07](dsh-parity.md#a07)                                                     |
| [tool-subagent-control][schema-tool-subagent-control]                                         | `interrupt_agent`、`list_agents`、`send_message`、`wait_agent`                                                            | [A06](dsh-parity.md#a06)                                                                               |
| [tool-jobs][schema-tool-jobs]                                                                 | `job_kill`、`job_list`、`job_output`                                                                                      | [R05](dsh-parity.md#r05)、[R08](dsh-parity.md#r08)                                                     |
| [tool-agent-team][schema-tool-agent-team]                                                     | `team_task_create`、`team_task_get`、`team_task_list`、`team_task_update`                                                 | [A08](dsh-parity.md#a08)                                                                               |
| [tool-todo][schema-tool-todo]                                                                 | `todo_write`                                                                                                              | [A03](dsh-parity.md#a03)                                                                               |
| [experimental-tool-worktree][schema-experimental-tool-worktree]                               | `enter_worktree`、`exit_worktree`                                                                                         | [F14](dsh-parity.md#f14)                                                                               |
| [tool-workflow][schema-tool-workflow]                                                         | `workflow`                                                                                                                | [A09](dsh-parity.md#a09)                                                                               |
| [tool-workspace-dependencies][schema-tool-workspace-dependencies]                             | `load_workspace_dependencies`                                                                                             | [D07](dsh-parity.md#d07)                                                                               |
| [tool-web][schema-tool-web]                                                                   | `web_fetch`、`web_search`                                                                                                 | [M12](dsh-parity.md#m12)、[M13](dsh-parity.md#m13)                                                     |

## 模型服务商目录

该版本的 pi-ai 元数据列出 43 个服务商 ID，用于配置默认端点和认证来源。这里保留逐个核对的名字。每种协议、认证和图像或工具能力的实测结果记入 M05，目录出现某个 ID 只说明上游有对应元数据。[生成的服务商表][provider-data] · [模型配置与认证说明][models]

| 应核对的入口          | 上游 ID                                                                                                                                                                                                                                                                                                               | Lohu 待办                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Lohu 已有专用连接     | `anthropic`、`openai`、`openrouter`                                                                                                                                                                                                                                                                                   | [M01](dsh-parity.md#m01)、[M05](dsh-parity.md#m05) |
| DeepSeek 原生与账号   | `deepseek`                                                                                                                                                                                                                                                                                                            | [M02](dsh-parity.md#m02)、[M03](dsh-parity.md#m03) |
| Google 模型与云端身份 | `google`、`google-vertex`                                                                                                                                                                                                                                                                                             | [M04](dsh-parity.md#m04)、[M05](dsh-parity.md#m05) |
| 云服务与订阅身份      | `amazon-bedrock`、`azure`、`github-copilot`、`openai-codex`                                                                                                                                                                                                                                                           | [M05](dsh-parity.md#m05)、[M06](dsh-parity.md#m06) |
| 其他目录成员 A–M      | `ant-ling`、`baseten`、`cerebras`、`cloudflare-ai-gateway`、`cloudflare-workers-ai`、`fireworks`、`groq`、`huggingface`、`kimi-coding`、`meta`、`minimax`、`minimax-cn`、`mistral`、`moonshotai`、`moonshotai-cn`                                                                                                     | [M05](dsh-parity.md#m05)                           |
| 其他目录成员 N–Z      | `nvidia`、`opencode`、`opencode-go`、`qwen-token-plan`、`qwen-token-plan-cn`、`qwen-token-plan-individual`、`qwen-token-plan-individual-cn`、`radius`、`together`、`typesafe`、`vercel-ai-gateway`、`xai`、`xiaomi`、`xiaomi-token-plan-ams`、`xiaomi-token-plan-cn`、`xiaomi-token-plan-sgp`、`zai`、`zai-coding-cn` | [M05](dsh-parity.md#m05)                           |

## 子系统与工作台

基线的 `docs/subsystems/` 有 73 份英文专题及其中文对照。这里按用户场景映射，用来补工具目录覆盖不到的能力，例如页面扩展、权限、文件预览、会话存储与诊断。界面细项另查客户端包及桌面说明。[子系统目录][subsystems] · [客户端包目录][clients] · [桌面说明][desktop] · [配置目录][config-catalog]

| 领域                 | 上游专题                                                                                                                                                         | Lohu 待办                                                                                                                                                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 会话与输入           | [session][topic-session]、[session-reference][topic-session-reference]、[session-title][topic-session-title]、[conversation][topic-conversation]                 | [S03](dsh-parity.md#s03)、[S04](dsh-parity.md#s04)、[S05](dsh-parity.md#s05)、[S06](dsh-parity.md#s06)、[S07](dsh-parity.md#s07)、[S08](dsh-parity.md#s08)、[S09](dsh-parity.md#s09)、[S10](dsh-parity.md#s10)、[S11](dsh-parity.md#s11) |
| 历史与存储           | [session-query][topic-session-query]、[persistence][topic-persistence]、[session-projection][topic-session-projection]、[storage][topic-storage]                 | [S12](dsh-parity.md#s12)、[S13](dsh-parity.md#s13)、[A05](dsh-parity.md#a05)、[D10](dsh-parity.md#d10)                                                                                                                                   |
| 工作区管理           | [working-directory][topic-working-directory]、[workspace][topic-workspace]                                                                                       | [S01](dsh-parity.md#s01)、[S02](dsh-parity.md#s02)、[S16](dsh-parity.md#s16)                                                                                                                                                             |
| 文件与交付           | [attachment][topic-attachment]、[deliverables][topic-deliverables]、[filesystem][topic-filesystem]                                                               | [S09](dsh-parity.md#s09)、[F01](dsh-parity.md#f01)、[F03](dsh-parity.md#f03)、[F04](dsh-parity.md#f04)、[F05](dsh-parity.md#f05)、[F07](dsh-parity.md#f07)、[F08](dsh-parity.md#f08)、[F09](dsh-parity.md#f09)、[U09](dsh-parity.md#u09) |
| Office 与原生画面    | [office-kit][topic-office-kit]、[shared-texture][topic-shared-texture]                                                                                           | [F10](dsh-parity.md#f10)、[F11](dsh-parity.md#f11)、[F12](dsh-parity.md#f12)                                                                                                                                                             |
| 代码导航与变更请求   | [lsp][topic-lsp]、[worktrees][topic-worktrees]、[forge][topic-forge]                                                                                             | [F13](dsh-parity.md#f13)、[F14](dsh-parity.md#f14)、[I10](dsh-parity.md#i10)、[I11](dsh-parity.md#i11)                                                                                                                                   |
| 模型、账号与凭据     | [llm-streaming][topic-llm-streaming]、[account][topic-account]、[credentials][topic-credentials]                                                                 | [M01](dsh-parity.md#m01)、[M02](dsh-parity.md#m02)、[M03](dsh-parity.md#m03)、[M04](dsh-parity.md#m04)、[M05](dsh-parity.md#m05)、[M06](dsh-parity.md#m06)、[M14](dsh-parity.md#m14)                                                     |
| 上下文预算和指令     | [token-meter][topic-token-meter]、[compaction][topic-compaction]、[spill][topic-spill]、[system-prompt][topic-system-prompt]                                     | [M07](dsh-parity.md#m07)、[M08](dsh-parity.md#m08)、[M09](dsh-parity.md#m09)、[M10](dsh-parity.md#m10)、[M11](dsh-parity.md#m11)、[X03](dsh-parity.md#x03)                                                                               |
| 联网研究             | [web][topic-web]                                                                                                                                                 | [M12](dsh-parity.md#m12)、[M13](dsh-parity.md#m13)                                                                                                                                                                                       |
| 执行与授权           | [approval][topic-approval]、[permission-presets][topic-permission-presets]、[sandbox][topic-sandbox]、[scope][topic-scope]                                       | [R01](dsh-parity.md#r01)、[R02](dsh-parity.md#r02)、[R03](dsh-parity.md#r03)、[R04](dsh-parity.md#r04)                                                                                                                                   |
| 运行循环与工具执行   | [core][topic-core]、[tools][topic-tools]、[ptc-runtime][topic-ptc-runtime]                                                                                       | [X01](dsh-parity.md#x01)、[R13](dsh-parity.md#r13)、[R14](dsh-parity.md#r14)                                                                                                                                                             |
| 进程、终端与作业     | [subprocess][topic-subprocess]、[shell][topic-shell]、[terminal][topic-terminal]、[jobs][topic-jobs]                                                             | [R05](dsh-parity.md#r05)、[R06](dsh-parity.md#r06)、[R07](dsh-parity.md#r07)、[R08](dsh-parity.md#r08)                                                                                                                                   |
| 桌面与浏览器操作     | [computer-use][topic-computer-use]、[browser-use][topic-browser-use]                                                                                             | [R09](dsh-parity.md#r09)、[R10](dsh-parity.md#r10)、[R11](dsh-parity.md#r11)、[U03](dsh-parity.md#u03)                                                                                                                                   |
| 远程环境             | [ssh][topic-ssh]、[environment][topic-environment]                                                                                                               | [R12](dsh-parity.md#r12)                                                                                                                                                                                                                 |
| 任务规划             | [user-questions][topic-user-questions]、[plan][topic-plan]、[todo][topic-todo]、[goal][topic-goal]                                                               | [A01](dsh-parity.md#a01)、[A02](dsh-parity.md#a02)、[A03](dsh-parity.md#a03)、[A04](dsh-parity.md#a04)、[A11](dsh-parity.md#a11)                                                                                                         |
| 代理协作             | [subagent][topic-subagent]、[agent-team][topic-agent-team]、[workflow][topic-workflow]                                                                           | [A06](dsh-parity.md#a06)、[A07](dsh-parity.md#a07)、[A08](dsh-parity.md#a08)、[A09](dsh-parity.md#a09)、[A10](dsh-parity.md#a10)                                                                                                         |
| 定时与事件触发       | [schedule][topic-schedule]、[webhook][topic-webhook]                                                                                                             | [A12](dsh-parity.md#a12)、[A13](dsh-parity.md#a13)、[A14](dsh-parity.md#a14)、[I12](dsh-parity.md#i12)                                                                                                                                   |
| 组合与配置           | [boot][topic-boot]、[settings][topic-settings]                                                                                                                   | [X02](dsh-parity.md#x02)、[X03](dsh-parity.md#x03)、[X10](dsh-parity.md#x10)、[U04](dsh-parity.md#u04)、[D06](dsh-parity.md#d06)                                                                                                         |
| 技能与外部资源       | [skills][topic-skills]、[mcp][topic-mcp]                                                                                                                         | [X04](dsh-parity.md#x04)、[X05](dsh-parity.md#x05)、[X06](dsh-parity.md#x06)、[X07](dsh-parity.md#x07)、[X08](dsh-parity.md#x08)、[X09](dsh-parity.md#x09)                                                                               |
| 插件运行时与界面扩展 | [extensions][topic-extensions]、[slots][topic-slots]、[client-modules][topic-client-modules]、[client-resources][topic-client-resources]、[typert][topic-typert] | [X10](dsh-parity.md#x10)、[X11](dsh-parity.md#x11)、[X12](dsh-parity.md#x12)、[X15](dsh-parity.md#x15)                                                                                                                                   |
| 脚本扩展             | [claude-code-mods][topic-claude-code-mods]                                                                                                                       | [X13](dsh-parity.md#x13)                                                                                                                                                                                                                 |
| 消息与协作           | [im][topic-im]、[liveshare][topic-liveshare]                                                                                                                     | [I09](dsh-parity.md#i09)、[I13](dsh-parity.md#i13)                                                                                                                                                                                       |
| 工作台与命令         | [commands][topic-commands]、[web-client][topic-web-client]、[sidebar-right][topic-sidebar-right]                                                                 | [U01](dsh-parity.md#u01)、[U02](dsh-parity.md#u02)、[U03](dsh-parity.md#u03)、[U04](dsh-parity.md#u04)、[U11](dsh-parity.md#u11)、[F06](dsh-parity.md#f06)                                                                               |
| 反馈                 | [feedback][topic-feedback]                                                                                                                                       | [U06](dsh-parity.md#u06)                                                                                                                                                                                                                 |
| 语音与翻译           | [voice-input][topic-voice-input]、[read-aloud][topic-read-aloud]、[translation][topic-translation]                                                               | [U07](dsh-parity.md#u07)、[U08](dsh-parity.md#u08)、[U10](dsh-parity.md#u10)                                                                                                                                                             |
| 宿主服务与网络       | [web-server][topic-web-server]、[出站代理][proxy-guide]                                                                                                          | [D01](dsh-parity.md#d01)、[D08](dsh-parity.md#d08)、[D09](dsh-parity.md#d09)                                                                                                                                                             |
| 观测与统计           | [otel][topic-otel]、[session-telemetry][topic-session-telemetry]、[product-telemetry][topic-product-telemetry]                                                   | [D11](dsh-parity.md#d11)                                                                                                                                                                                                                 |

## 下次升级如何复核

在上游源码检出中，将 `HEAD` 指向要比较的新版本，再运行以下只读比较。

```sh
git diff --name-status da0d9842537f4ce472691d53ad9467eaa5a0b0a8 HEAD -- apps packages python docs/user docs/subsystems docs/tool-catalog.md docs/cli-help.md docs/config-catalog.md
```

先核对启动配置、发行包、工具目录、服务商和子系统的增删或改名。再看已有包的实现、客户端和桌面改动，同一个工具名也可能新增行为。将变化关联到原编号或新增编号，更新两页的基线版本与日期。

[bundles]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/util/official-bundles/src/bundles.ts
[base]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/bundle/base/cordis.patch.yml
[web-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/bundle/web-app/cordis.patch.yml
[web-presets]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/bundle/web-app/package.json
[desktop-host]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/apps/desktop-host/cordis.patch.yml
[presentation]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/util/official-bundles/src/plugin-manager.ts
[pkg-cua-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/cua-bundle/README.zh.md
[pkg-cua-mcp]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/cua-mcp/README.zh.md
[pkg-timeline]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/timeline/README.zh.md
[pkg-office-frame-forwarding-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/office-frame-forwarding-bundle/README.zh.md
[pkg-experimental-session-search]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/session-search/README.zh.md
[pkg-experimental-ralph-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/ralph-bundle/README.zh.md
[pkg-experimental-terminal-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/terminal-bundle/README.zh.md
[pkg-experimental-badge-skill-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/badge-skill-bundle/README.zh.md
[pkg-experimental-session-titles-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/session-titles-bundle/README.zh.md
[pkg-experimental-voice-input-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/voice-input-bundle/README.zh.md
[pkg-read-aloud-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/read-aloud-bundle/README.zh.md
[pkg-experimental-cot-translation-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/cot-translation-bundle/README.zh.md
[pkg-experimental-auto-review]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/auto-review/README.zh.md
[pkg-experimental-inspector-profile]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/inspector-profile/README.zh.md
[pkg-experimental-liveshare]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/liveshare/README.zh.md
[pkg-experimental-plugin-market-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/plugin-market-bundle/README.zh.md
[pkg-experimental-tool-worktree]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/tool-worktree/README.zh.md
[pkg-experimental-forge-bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/forge-bundle/README.zh.md
[pkg-deepseek-chat-import]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/deepseek-chat-import/README.zh.md
[pkg-session-auto-resume]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/session-auto-resume/README.zh.md
[pkg-client-ui-connectors]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/client-ui-connectors/README.zh.md
[pkg-client-ui-environment]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/client-ui-environment/README.zh.md
[pkg-subagent-claude-code]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/subagent/subagent-claude-code/README.zh.md
[pkg-subagent-codex]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/subagent/subagent-codex/README.zh.md
[pkg-feishu]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/feishu/README.zh.md
[pkg-wecom]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/wecom/README.zh.md
[pkg-dingtalk]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/dingtalk/README.zh.md
[pkg-tencent-meeting]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/tencent-meeting/README.zh.md
[pkg-notion]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/notion/README.zh.md
[pkg-tencent-docs]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/tencent-docs/README.zh.md
[pkg-linear]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/connector/linear/README.zh.md
[experimental]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/experimental/README.zh.md
[architecture]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/architecture.zh.md
[tool-catalog]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md
[schema-im]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-im
[schema-tool-session-control]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-session-control
[schema-plugin-manager]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-plugin-manager
[schema-plugin-market]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-plugin-market
[schema-mcp-resources]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-mcp-resources
[schema-experimental-browser-use-stagehand-native]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-experimental-browser-use-stagehand-native
[schema-tool-ask-user]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-ask-user
[schema-tool-registry-ptc]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-registry-ptc
[schema-plan-mode]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-plan-mode
[schema-tool-bash]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-bash
[schema-tool-document]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-document
[schema-tool-present]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-present
[schema-tool-pwsh]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-pwsh
[schema-tool-cordis]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-cordis
[schema-tool-bash-persistent]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-bash-persistent
[schema-tool-pwsh-persistent]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-pwsh-persistent
[schema-tool-str-replace-editor]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-str-replace-editor
[schema-tool-fs]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-fs
[schema-tool-fs-search]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-fs-search
[schema-tool-environment]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-environment
[schema-tool-terminal]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-experimental-tool-terminal
[schema-terminal-panel]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-terminal-panel
[schema-tool-goal]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-goal
[schema-tool-schedule]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-schedule
[schema-tool-lsp]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-lsp
[schema-tool-ralph]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-experimental-tool-ralph
[schema-tool-skill]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-skill
[schema-tool-session-list]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-session-list
[schema-tool-session-query]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-session-query
[schema-experimental-tool-subagent-oar]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-experimental-tool-subagent-oar
[schema-tool-subagent]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-subagent
[schema-tool-subagent-control]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-subagent-control
[schema-tool-jobs]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-jobs
[schema-tool-agent-team]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-agent-team
[schema-tool-todo]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-todo
[schema-experimental-tool-worktree]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-experimental-tool-worktree
[schema-tool-workflow]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-workflow
[schema-tool-workspace-dependencies]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-workspace-dependencies
[schema-tool-web]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/tool-catalog.zh.md#deepseek-aidsh-tool-web
[provider-data]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/llm/llm-pi-ai/src/provider-data.generated.ts
[models]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/providers.zh.md
[subsystems]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/README.zh.md
[clients]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/client/README.zh.md
[desktop]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/apps/desktop/README.zh.md
[config-catalog]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/config-catalog.zh.md
[topic-session]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/session.zh.md
[topic-session-reference]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/session-reference.zh.md
[topic-session-title]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/session-title.zh.md
[topic-conversation]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/conversation.zh.md
[topic-session-query]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/session-query.zh.md
[topic-persistence]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/persistence.zh.md
[topic-session-projection]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/session-projection.zh.md
[topic-storage]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/storage.zh.md
[topic-working-directory]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/working-directory.zh.md
[topic-workspace]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/workspace.zh.md
[topic-attachment]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/attachment.zh.md
[topic-deliverables]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/deliverables.zh.md
[topic-filesystem]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/filesystem.zh.md
[topic-office-kit]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/office-kit.zh.md
[topic-shared-texture]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/shared-texture.zh.md
[topic-lsp]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/lsp.zh.md
[topic-worktrees]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/worktrees.zh.md
[topic-forge]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/forge.zh.md
[topic-llm-streaming]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/llm-streaming.zh.md
[topic-account]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/account.zh.md
[topic-credentials]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/credentials.zh.md
[topic-token-meter]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/token-meter.zh.md
[topic-compaction]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/compaction.zh.md
[topic-spill]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/spill.zh.md
[topic-system-prompt]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/system-prompt.zh.md
[topic-web]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/web.zh.md
[topic-approval]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/approval.zh.md
[topic-permission-presets]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/permission-presets.zh.md
[topic-sandbox]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/sandbox.zh.md
[topic-scope]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/scope.zh.md
[topic-core]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/core.zh.md
[topic-tools]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/tools.zh.md
[topic-ptc-runtime]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/ptc-runtime.zh.md
[topic-subprocess]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/subprocess.zh.md
[topic-shell]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/shell.zh.md
[topic-terminal]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/terminal.zh.md
[topic-jobs]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/jobs.zh.md
[topic-computer-use]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/computer-use.zh.md
[topic-browser-use]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/browser-use.zh.md
[topic-ssh]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/ssh.zh.md
[topic-environment]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/environment.zh.md
[topic-user-questions]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/user-questions.zh.md
[topic-plan]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/plan.zh.md
[topic-todo]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/todo.zh.md
[topic-goal]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/goal.zh.md
[topic-subagent]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/subagent.zh.md
[topic-agent-team]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/agent-team.zh.md
[topic-workflow]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/workflow.zh.md
[topic-schedule]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/schedule.zh.md
[topic-webhook]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/webhook.zh.md
[topic-boot]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/boot.zh.md
[topic-settings]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/settings.zh.md
[topic-skills]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/skills.zh.md
[topic-mcp]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/mcp.zh.md
[topic-extensions]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/extensions.zh.md
[topic-slots]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/slots.zh.md
[topic-client-modules]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/client-modules.zh.md
[topic-client-resources]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/client-resources.zh.md
[topic-typert]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/typert.zh.md
[topic-claude-code-mods]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/claude-code-mods.zh.md
[topic-im]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/im.zh.md
[topic-liveshare]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/liveshare.zh.md
[topic-commands]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/commands.zh.md
[topic-web-client]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/web-client.zh.md
[topic-sidebar-right]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/sidebar-right.zh.md
[topic-feedback]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/feedback.zh.md
[topic-voice-input]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/voice-input.zh.md
[topic-read-aloud]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/read-aloud.zh.md
[topic-translation]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/translation.zh.md
[topic-web-server]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/web-server.zh.md
[topic-otel]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/otel.zh.md
[topic-session-telemetry]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/session-telemetry.zh.md
[topic-product-telemetry]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/subsystems/product-telemetry.zh.md
[proxy-guide]: https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/docs/user/guide/network-proxy.zh.md
