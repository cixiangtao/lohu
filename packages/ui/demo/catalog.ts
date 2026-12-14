import type { ComponentType } from 'react'

const examples = import.meta.glob<ComponentType>('./examples/*.tsx', { eager: true, import: 'default' })
const exampleSources = import.meta.glob<string>('./examples/*.tsx', {
  eager: true,
  query: '?raw',
  import: 'default',
})
const components = import.meta.glob<string>('../src/components/*.tsx', {
  eager: true,
  query: '?raw',
  import: 'default',
})

function group(title: string, entries: [file: string, label: string][]) {
  const items = entries.map(([file, label]) => {
    const name = file
      .split('-')
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join('')
    const path = './examples/' + name + '.tsx'
    return {
      name,
      label,
      file: file + '.tsx',
      Example: examples[path],
      example: exampleSources[path],
      source: components['../src/components/' + file + '.tsx'],
    }
  })
  return { title, items }
}

export const groups = [
  group('按钮与切换', [
    ['button', '按钮'],
    ['toggle', '开关按钮'],
    ['toggle-group', '按钮组'],
    ['segmented-control', '单选分段'],
  ]),
  group('输入与表单', [
    ['input', '输入框'],
    ['textarea', '多行文本'],
    ['search-input', '搜索框'],
    ['input-group', '输入组合'],
    ['label', '标签'],
    ['checkbox-field', '复选框'],
    ['field', '表单字段'],
  ]),
  group('选择器', [
    ['select', '下拉选择'],
    ['color-picker', '取色器'],
    ['slider', '滑块'],
  ]),
  group('内容与布局', [
    ['card', '卡片'],
    ['tabs', '标签页'],
    ['collapsible', '折叠面板'],
    ['separator', '分隔线'],
  ]),
  group('浮层与反馈', [
    ['dialog', '对话框'],
    ['sheet', '侧抽屉'],
    ['popover', '浮层'],
    ['tooltip', '提示气泡'],
    ['alert', '提示框'],
  ]),
]

export const items = groups.flatMap((group) => group.items)
export type ExampleItem = (typeof items)[number]
