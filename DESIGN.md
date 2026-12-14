---
name: Lohu
description: 可逐步查看智能体工具调用的本地工作台
colors:
  background: '#fff'
  foreground: '#20212a'
  card: '#fff'
  popover: '#fff'
  primary: '#874efe'
  primary-foreground: '#fff'
  secondary: '#f5f0ff'
  secondary-foreground: '#6230ce'
  muted: '#f6f5fa'
  muted-foreground: '#686979'
  accent: '#f0e9ff'
  accent-foreground: '#5026aa'
  border: '#e8e7ee'
  input: '#8f8f8f'
  input-fill: 'oklch(1 0 0)'
  ring: '#874efe'
  sidebar: '#fff'
  sidebar-accent: '#f0e9ff'
  sidebar-accent-foreground: '#5026aa'
  destructive: '#b42336'
  destructive-foreground: '#fff'
  success: '#127046'
  primary-ink: '#6230ce'
  warning: '#91530a'
typography:
  heading:
    fontSize: '26px'
    fontWeight: 650
    lineHeight: 1.24
    letterSpacing: '-0.028em'
  heading-mobile:
    fontSize: '22px'
  section-heading:
    fontSize: '17px'
  brand:
    fontSize: '18px'
  expanded-brand:
    fontSize: '20px'
  input-mobile:
    fontSize: '16px'
  body:
    fontFamily: "'DM Sans Variable', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: '15px'
    lineHeight: 1.55
  answer:
    fontSize: '15px'
    lineHeight: '26px'
  answer-heading:
    fontSize: '16px'
  subtitle:
    fontSize: '14px'
  button:
    fontSize: '14px'
    fontWeight: 500
  small-control:
    fontSize: '13px'
  label:
    fontSize: '12px'
  caption:
    fontSize: '11px'
  evidence:
    fontFamily: "'Space Mono', 'SFMono-Regular', Consolas, ui-monospace, monospace"
    fontSize: '12px'
    lineHeight: 1.55
rounded:
  radius-sm: '12px'
  radius-md: '14px'
  radius-lg: '16px'
  radius-xl: '20px'
  radius-2xl: '28.8px'
  radius-3xl: '35.2px'
  radius-4xl: '41.6px'
  circle: '50%'
  inline-code: '4px'
  tool-output: '6px'
spacing:
  gap: '8px'
  block: '12px'
  card: '24px'
components:
  button-outline:
    backgroundColor: '{colors.secondary}'
    textColor: '{colors.secondary-foreground}'
    typography: '{typography.button}'
    rounded: '{rounded.radius-4xl}'
    height: '36px'
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.primary-foreground}'
    typography: '{typography.button}'
    rounded: '{rounded.radius-4xl}'
    height: '36px'
  button-ghost:
    backgroundColor: 'transparent'
    textColor: '{colors.foreground}'
    typography: '{typography.button}'
    rounded: '{rounded.radius-4xl}'
    height: '36px'
  input:
    backgroundColor: '{colors.input-fill}'
    textColor: '{colors.foreground}'
    typography: '{typography.button}'
    rounded: '{rounded.radius-4xl}'
    height: '36px'
  card:
    backgroundColor: '{colors.card}'
    textColor: '{colors.foreground}'
    rounded: '{rounded.radius-2xl}'
    padding: '{spacing.card}'
  session-current:
    backgroundColor: '{colors.sidebar-accent}'
    textColor: '{colors.sidebar-accent-foreground}'
    rounded: '9px'
    height: '36px'
  composer:
    backgroundColor: '{colors.input-fill}'
    textColor: '{colors.foreground}'
    rounded: '21px'
  composer-send:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.primary-foreground}'
    rounded: '{rounded.circle}'
    width: '37px'
    height: '37px'
  tool-result:
    backgroundColor: '{colors.muted}'
    textColor: '{colors.foreground}'
    typography: '{typography.evidence}'
    rounded: '{rounded.tool-output}'
    padding: '9px'
---

# Lohu 设计系统

## Overview

**Creative North Star: "Lohu 本地工作台"**

工作台使用 shadcn/ui Base UI Maia 组件，默认操作和选中状态统一使用紫色。左侧导航按需展开会话列表，运行详情从右侧打开。首页把标题、工作区、输入框、快捷任务和最近记录放在同一条左对齐的阅读列。进入会话后，记录独立滚动，后续输入固定在底部。

Lohu 的标志由六块紫色图形构成，出现在顶栏、首页标题和回答开头。界面使用线形图标和中性配色。

**Key Characteristics:**

- 按钮和单行输入使用 Maia 的圆角档位，面板与浮层使用对应的主题表面色。
- 回答前显示工具摘要，原始执行记录按需展开。
- 同一套组件可在独立的浅色或深色主题作用域内使用。

## Colors

浅色主题的对话、详情和浮层使用白色，顶栏与导航也使用白底，以细分隔线划分区域。代码块等次级表面用中性浅灰 `muted`。正文与说明分别用 `foreground` 和 `muted-foreground`。

`primary` 为 `#874efe`，用于发送和新建会话等主要操作。描边按钮使用较浅的 `secondary` 和 `secondary-foreground`。悬停、选中和展开状态使用 `accent` 和 `accent-foreground`。链接使用对应主题的 `primary-ink`，键盘焦点使用 `ring`。绿色表示完成，红色表示错误，黄色用于待确认操作。图表色按紫、蓝、绿、红、黄排列。用户选用预设或自定义主题色时，主要按钮与焦点采用该选择。

**The Theme Scope Rule.** 组件与浮层从所属 `ThemeScope` 获取浅色或深色变量，以及用户选定的主题色。

## Typography

界面使用 DM Sans Variable，中文使用系统字体回退。默认使用「紧凑」排版，回答正文为 15 px，行高 26 px，回答小标题为 16 px。桌面输入框为 15 px，手机输入框保持 16 px。工具名、参数、返回值和代码使用等宽字体 Space Mono。

默认首页标题为 26 px，719 px 及以下为 22 px。设置分区标题为 17 px。「设置 → 主题 → 文字排版」还提供「标准」和「宽松」两档，改变阅读区和输入区的字号或行高，导航与工具栏保持原有尺寸。

## Layout

- 桌面左侧为 68 px 宽的图标导航，上方依次是新建、会话列表和全局搜索，底部是定时任务和设置。未读标记显示在会话列表入口。会话列表默认以 292 px 宽的浮层展开。视口宽度达到 900 px 后可固定列表，固定后左侧总宽 323 px。右侧运行详情停靠时，固定列表需要至少 1200 px。
- 1080 px 起，运行详情按需停靠在右侧，宽度为 `min(344px, 31vw)`。低于 1080 px 使用右抽屉。719 px 及以下，会话导航也切换为左抽屉。两侧抽屉宽度为 `min(350px, 89vw)`。
- 工作台高为 `100dvh`。首页和对话列宽上限均为 44.5 rem，两侧间距随可用宽度变化（`clamp(16px, 5%, 40px)`）。有消息时记录独立滚动，输入区固定在对话区底部并预留安全区。首页在快捷任务后展示当前模式下最近更新的三条未归档记录。
- 桌面顶栏高 60 px，右侧保留 Chat 与 Work 分段切换。手机顶栏高 52 px，另计顶部安全区。手机设置入口在会话导航抽屉底部。

**The On-Demand Details Rule.** 顶栏打开运行详情，回答前的摘要定位到该轮执行轨迹。切到可用工具时，摘要恢复收起状态。

## Elevation & Depth

居中弹窗和侧边抽屉共用遮罩，浅色主题不透明度为 19%，深色为 54%，背景模糊 2.5 px。标题栏最小高度为 56 px，标题为 15 px，长标题最多两行。滚动时保持标题和关闭按钮可见。内容侧边距为 20 px，手机上为 16 px，手机关闭按钮的点击区域为 44 × 44 px。开启减少动态效果时停用界面动画。

## Shapes

以 `--radius: 1rem` 为基准。居中弹窗统一使用 20 px 圆角，跟随触发器展开的菜单和浮层使用 16 px，弹窗和菜单内的表单字段使用 12 px，菜单项使用 10 px，简短的悬停提示使用 8 px。两侧抽屉沿视口直边贴合。普通按钮保持胶囊形，组合输入框圆角为 21 px，发送按钮为圆形。

## Components

### 基础控件

按钮、字段、卡片、弹层、标签页和滑块使用 Maia 组件。表单底色由 `--input-fill` 控制，浅色主题使用白底。全局搜索和模型搜索使用 `InputGroup`，Chat 与 Work 使用单选 `ToggleGroup`。快捷任务使用描边按钮，按可用宽度排列。

桌面图标导航的提示统一显示在按钮右侧。窄屏和触控设备的菜单可点击区域至少高 44 px。输入 `@` 时，引用菜单在编辑框上下选择空间更充足的一侧，方向键只滚动候选列表。选中回答后，引用工具条按实际尺寸避开会话边缘。

### 全局搜索

桌面端从导航或快捷键打开搜索框，手机从会话导航抽屉进入。默认搜索所有工作区的 Chat 与 Work，支持按工作区筛选。同一页的标题和摘录按会话合并，标题可打开会话，摘录可查看原文或跳转至对应轮次。返回结果时保留关键词、工作区和页码。

### Composer

任务输入采用 Maia 的 InputGroup，模型、推理强度和上下文入口位于底部。新任务的工作区入口位于输入框上方。右上角可展开编辑区，按 Esc 收起并保留草稿。模型入口提供模型列表、搜索和自定义 ID。支持推理强度的模型在旁边显示当前档位，展开后列出「默认」和该模型支持的档位，并用勾选标明当前选择。任务文本为空或暂不可发送时，发送键显示 Maia 的禁用态。运行时切换到停止按钮。Enter 发送，Shift+Enter 换行，中文输入法组字时由输入法处理 Enter。

点击发送键旁的环形指示器打开输入预览。空间充足时，图标旁显示预计输入占 Lohu 单次输入上限的比例。浮层在进度条上方并列显示预计输入和单次上限，下方显示剩余额度或超出量。输入构成按来源列出，模型的输入与输出共享窗口单列在底部。

Work 任务页顶部保留原任务说明和历次交付路径，底部使用同一个输入组件追加要求。追加内容与对应的执行摘要按轮次排列，停止操作集中在输入区。

### Inspector 与 ToolCallDetails

对话内的执行摘要显示工具数量、真实工具名和运行状态，读屏描述同步提供工具名和状态。详情保留「执行轨迹」「可用工具」，进入会话后还可查看「文件」。展开工具调用时箭头翻转，参数和原始返回值各占一个等宽代码块，最大高度为 300 px，超出后独立滚动。

### 基础组件与主题

开发界面时优先复用 [基础组件](packages/ui/src/primitives.tsx)。多个场景需要相同的交互、键盘行为或无障碍语义时，先在 UI 包中提取可独立使用的控件，再由工作台组合。数据请求、权限判断和任务状态留给调用方。新增基础控件要从 `@lohu/ui` 公开导出，配套独立演示和行为测试。[组件总览](packages/ui/demo) 仅展示 [src/components](packages/ui/src/components) 下的实际组件，按文件组织样式与交互状态。

组件配置为 `base-maia`，共享样式由 `shadcn/tailwind.css` 提供。shadcn 的全局变量入口是 [styles.css](packages/ui/src/styles.css)，主题的配色、字体和基础圆角在此集中配置。工作台布局由 [workbench.css](packages/ui/src/workbench.css) 提供，对话框、抽屉和锚定浮层继承所属的主题作用域。

## Do's and Don'ts

### Do:

- **Do** 为运行中、失败和停止提供可读的状态文字。
- **Do** 在会话、侧栏和浮层中使用当前主题的可见键盘焦点。
- **Do** 保留工具返回值的原文与换行。

### Don't:

- **Don't** 对工具返回值应用模型回答的 Markdown 排版。
