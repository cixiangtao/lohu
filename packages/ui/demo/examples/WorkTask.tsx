import type { Run } from '@lohu/protocol'
import { ConversationPane, WorkTask } from '../../src/index.js'

const path = '行程/周六徒步.md'
const route = '# 环湖徒步\n\n08:30 北门集合，沿湖步行 8 公里。'
const lunch = '12:00 在湖边野餐，请自带午饭和饮用水。'

const runs: Run[] = [
  {
    id: 'route',
    profile: 'scripted',
    prompt: '把周六的集合时间和路线整理成一份可以发给队友的 Markdown 行程单。',
    status: 'answer',
    events: [
      {
        kind: 'result',
        id: 'create',
        failed: false,
        text: '已创建',
        change: { operation: 'create', path, content: route },
      },
      { kind: 'answer', text: '行程单已创建。' },
    ],
  },
  {
    id: 'lunch',
    profile: 'scripted',
    prompt: '加上午餐安排。',
    status: 'answer',
    events: [
      {
        kind: 'result',
        id: 'update',
        failed: false,
        text: '已更新',
        change: {
          operation: 'edit',
          path,
          content: route + '\n' + lunch,
          patch: '@@ -3,1 +3,2 @@\n 08:30 北门集合，沿湖步行 8 公里。\n+' + lunch,
        },
      },
      { kind: 'answer', text: '已补充午餐时间和自带食物的提醒。' },
    ],
  },
]

export default function WorkTaskExample() {
  return (
    <ConversationPane>
      <WorkTask runs={runs} />
    </ConversationPane>
  )
}
