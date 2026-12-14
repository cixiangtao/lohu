import { useState } from 'react'
import type { Run } from '@lohu/protocol'
import { Inspector, OptionSelect } from '../../src/index.js'

const tools = [
  { name: 'read_file', description: '读取指定文件的内容。' },
  { name: 'search_text', description: '在项目文件中搜索关键词。' },
]

const start: Run['events'] = [
  { kind: 'step', text: '核对周六的行程' },
  {
    kind: 'request',
    text: '',
    calls: [
      { id: 'plan', name: 'read_file', args: '{"path":"徒步计划.md"}' },
      { id: 'todo', name: 'search_text', args: '{"query":"待确认"}' },
    ],
  },
  { kind: 'result', id: 'plan', failed: false, text: '周六 08:30 在北门集合。沿湖步道，全程 8 公里。' },
]

export const hike: Run = {
  id: 'hike',
  profile: 'scripted',
  prompt: '周六怎么走？还有哪些事没定？',
  status: 'answer',
  events: [
    ...start,
    { kind: 'result', id: 'todo', failed: false, text: '徒步计划.md:4: 待确认：午餐、返程接驳' },
    {
      kind: 'answer',
      text: '周六 **08:30 在北门集合**，沿湖步行 8 公里。\n\n还要确认是否自带午餐，以及返程接驳车是否需要预约。',
    },
  ],
}

const states = [
  { value: 'answer', label: '已完成' },
  { value: 'running', label: '运行中' },
  { value: 'error', label: '失败' },
  { value: 'empty', label: '未开始' },
] as const

export default function InspectorExample() {
  const [state, setState] = useState<(typeof states)[number]['value']>('answer')
  const runs = {
    answer: hike,
    running: { ...hike, status: 'running', events: start },
    error: {
      ...hike,
      status: 'error',
      events: [
        ...start,
        { kind: 'result', id: 'todo', failed: true, text: '搜索超时' },
        { kind: 'error', text: '未能查完待确认事项，请重试。' },
      ],
    },
    empty: undefined,
  } satisfies Record<typeof state, Run | undefined>

  return (
    <div className="demo-stack">
      <OptionSelect aria-label="运行状态" items={states} value={state} onValueChange={setState} />
      <Inspector key={state} run={runs[state]} tools={tools} />
    </div>
  )
}
