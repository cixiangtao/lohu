import { useRef, useState, type ChangeEvent } from 'react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@lohu/ui'

export default function InputGroupExample() {
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('徒步')
  const edit = (event: ChangeEvent<HTMLInputElement>) => setText(event.target.value)

  function clear() {
    setText('')
    input.current?.focus()
  }

  return (
    <div className="demo-stack">
      <InputGroup>
        <InputGroupAddon>搜索</InputGroupAddon>
        <InputGroupInput ref={input} aria-label="搜索会话" value={text} onChange={edit} />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="sm" disabled={!text} onClick={clear}>
            清除
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}
