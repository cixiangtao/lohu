import { useState } from 'react'
import { Button, Dialog, DialogBody, ThemeScope } from '@lohu/ui'

export default function ThemeScopeExample() {
  const [dark, setDark] = useState(true)
  return (
    <ThemeScope theme={dark ? 'dark' : 'light'} accent="teal" style={{ background: 'var(--background)' }}>
      <div className="demo-stack">
        <p>这个示例使用独立的青绿主题色。</p>
        <div className="demo-row">
          <Button variant="outline" onClick={() => setDark(!dark)}>
            {dark ? '切到浅色' : '切到深色'}
          </Button>
          <Dialog title="局部主题" trigger={<Button>查看弹窗</Button>}>
            <DialogBody>弹窗沿用示例的{dark ? '深色' : '浅色'}主题。</DialogBody>
          </Dialog>
        </div>
      </div>
    </ThemeScope>
  )
}
