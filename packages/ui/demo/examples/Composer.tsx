import { useState } from 'react'
import type { Run } from '@lohu/protocol'
import {
  Composer,
  ContextPreview,
  ConversationPane,
  Dialog,
  MessageList,
  ModelPicker,
  RunTimeline,
} from '../../src/index.js'
import { hike } from './Inspector.js'

const models = [
  { id: 'demo/mini', label: 'Lohu Mini' },
  { id: 'demo/plus', label: 'Lohu Plus' },
]

export default function ComposerExample() {
  const [model, setModel] = useState<string | null>(models[0].id)
  const [draft, setDraft] = useState('')
  const [runs, setRuns] = useState([hike])
  const [selected, setSelected] = useState<string>()

  function send(prompt: string) {
    const reply: Run = {
      id: String(runs.length),
      profile: 'scripted',
      prompt,
      status: 'answer',
      events: [{ kind: 'answer', text: '消息已显示在本页。这是模拟回复，没有调用模型。' }],
    }
    setRuns([...runs, reply])
    setDraft('')
  }

  const input = (
    <Composer
      value={draft}
      onChange={setDraft}
      onSend={send}
      placeholder="试着追问一句…"
      leadingControl={<ModelPicker configured models={models} value={model} onChange={setModel} />}
      contextControl={
        <ContextPreview
          state={{
            status: 'ready',
            analysis: {
              contextWindow: 32000,
              tokens: { instructions: 1200, toolDefinitions: 600, history: 800, toolHistory: 2800, draft: 0 },
              budget: {
                inputLimit: 27000,
                estimatedInput: 5400,
                retainedTurns: 1,
                summarizedTurns: 0,
                omittedTurns: 0,
                clippedToolResults: 0,
              },
            },
          }}
        />
      }
    />
  )

  return (
    <div className="demo-chat">
      <ConversationPane composer={input}>
        <MessageList runs={runs} selected={selected} onInspect={setSelected} />
      </ConversationPane>
      <Dialog
        title="执行轨迹"
        side="right"
        open={selected !== undefined}
        onOpenChange={(open) => {
          if (!open) setSelected(undefined)
        }}
      >
        <div className="ha-dialog-body">
          <RunTimeline run={runs.find((run) => run.id === selected)} />
        </div>
      </Dialog>
    </div>
  )
}
