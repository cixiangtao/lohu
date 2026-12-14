import type { ComponentType } from 'react'

const examples = import.meta.glob<ComponentType>('./examples/*.tsx', { eager: true, import: 'default' })
const sources = import.meta.glob<string>('./examples/*.tsx', {
  eager: true,
  query: '?raw',
  import: 'default',
})

function group(title: string, entries: [name: string, label: string, hint: string][]) {
  const items = entries.map(([name, label, hint]) => {
    const path = './examples/' + name + '.tsx'
    return { name, label, hint, Example: examples[path], source: sources[path] }
  })
  return { title, items }
}

export const foundations = [
  group('按钮与切换', [
    ['Button', '按钮', '比较按钮样式和尺寸，试试添加、撤回和清空任务。'],
    ['IconButton', '图标按钮', '用上一页和下一页翻页，观察首尾页的禁用状态。'],
    ['Toggle', '开关按钮', '点击同一个按钮，切换全部消息和未读消息。'],
    ['ToggleGroup', '多选按钮组', '选择周报要包含的栏目，也可以全部取消。'],
    ['SegmentedControl', '单选分段', '切换任务范围。重复点击当前项会保留选择。'],
  ]),
  group('输入与表单', [
    ['Input', '输入框', '修改会话标题，清空后查看默认名称。'],
    ['Textarea', '多行文本', '编辑多行备注，观察字符计数和长度限制。'],
    ['SearchInput', '搜索框', '输入「湖」筛选目的地，清空后恢复所有结果。'],
    ['InputGroup', '输入组合', '点击末尾的清除按钮，焦点会回到输入框。'],
    ['Label', '标签', '点击标签，将焦点移到关联的输入框。'],
    ['Field', '表单字段', '输入至少两个字符，查看错误提示如何恢复为说明文字。'],
    ['CheckboxField', '复选框', '点击文字也能更改选中状态。禁用项保持不可用。'],
  ]),
  group('选择器', [
    ['Select', '分组选择', '展开菜单，在生活和工作两组模板之间选择。'],
    ['OptionSelect', '简单选择', '按状态筛选任务，选择「全部任务」清除筛选。'],
    ['PreferenceSelect', '偏好选择', '选择带有色样的选项，查看标签、说明和当前值。'],
    ['Slider', '滑块', '拖动两端或用方向键调整时间，起止时间至少相差一小时。'],
    ['ColorPicker', '取色器', '拖动色板或输入 HEX 色值，按 Esc 撤销未完成的输入。'],
  ]),
  group('内容与布局', [
    ['Card', '卡片', '查看标题、说明、内容区和底部操作如何组合。'],
    ['Tabs', '标签页', '聚焦标签后，用左右方向键切换每天的行程。'],
    ['Collapsible', '折叠面板', '展开或收起出发前需要确认的集合信息。'],
    ['Separator', '分隔线', '在水平和竖直方向之间切换分隔线。'],
  ]),
  group('浮层与反馈', [
    ['Dialog', '对话框', '确认置顶或按 Esc 取消，弹窗内容使用 DialogBody。'],
    ['Sheet', '侧抽屉', '通过 Dialog 的 side 属性从左侧或右侧打开抽屉。'],
    ['Popover', '浮层', '打开筛选面板，勾选是否包含已归档的会话。'],
    ['Tooltip', '提示气泡', '悬停或聚焦帮助按钮查看说明，点击可在下方保留说明。'],
    ['Alert', '警告提示', '模拟草稿同步失败，点击重试查看恢复状态。'],
  ]),
  group('主题与品牌', [
    ['ThemeScope', '局部主题', '切换示例内的主题，检查弹窗是否继承局部设置。'],
    ['BrandMark', '品牌标志', '调节尺寸，查看不同大小的 Lohu 标志。'],
  ]),
]

const scenarios = [
  group('组合示例', [
    ['Form', '任务表单', '组合输入框、下拉选择器和滑块，预览任务计划。'],
    ['Markdown', '文本预览', '编辑 Markdown，实时查看排版效果。'],
  ]),
  group('工作台', [
    ['Composer', '对话输入', '切换模型、查看上下文或发送消息。回复和用量均为本地模拟数据。'],
    ['Inspector', '运行详情', '切换运行状态，展开工具调用查看参数和原始返回值。'],
    ['WorkTask', '任务交付', '点击行程单查看两轮修改，切换文件版本和差异视图。'],
  ]),
]

export const categories = [
  { title: '基础组件', groups: foundations },
  { title: '应用示例', groups: scenarios },
]

export const items = categories.flatMap(({ groups }) => groups.flatMap((group) => group.items))
export type ExampleItem = (typeof items)[number]
