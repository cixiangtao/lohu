import { useId, useRef, useState } from 'react'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
  InputGroupTextarea,
} from '#components/input-group'

export default function InputGroupExample() {
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const [text, setText] = useState('示例文本')
  const [notes, setNotes] = useState('')
  const limit = 120

  return (
    <div className="demo-stack">
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>前缀</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          ref={input}
          aria-label="带前缀的输入框"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            disabled={!text}
            onClick={() => {
              setText('')
              input.current?.focus()
            }}
          >
            清除
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <InputGroup>
        <InputGroupTextarea
          id={id}
          aria-label="带计数的多行输入框"
          placeholder="输入多行文本"
          maxLength={limit}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
        <InputGroupAddon align="block-end">
          <output htmlFor={id}>
            {notes.length} / {limit}
          </output>
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}
