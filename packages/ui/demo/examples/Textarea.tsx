import { Textarea } from '#components/textarea'

export default function TextareaExample() {
  return (
    <div className="demo-stack">
      <Textarea aria-label="默认多行输入框" placeholder="输入多行文本" />
      <Textarea aria-label="错误多行输入框" defaultValue="格式错误" aria-invalid />
      <Textarea aria-label="禁用多行输入框" defaultValue="已禁用" disabled />
    </div>
  )
}
