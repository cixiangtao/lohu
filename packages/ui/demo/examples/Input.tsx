import { Input } from '#components/input'

export default function InputExample() {
  return (
    <div className="demo-stack">
      <Input aria-label="默认输入框" placeholder="输入文本" />
      <Input aria-label="错误输入框" defaultValue="格式错误" aria-invalid />
      <Input aria-label="禁用输入框" defaultValue="已禁用" disabled />
    </div>
  )
}
