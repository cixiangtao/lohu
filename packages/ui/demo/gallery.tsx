import { useEffect, useState } from 'react'
import {
  Check,
  CodeXml,
  Eye,
  FileCheck2,
  FileText,
  MessagesSquare,
  Moon,
  MousePointerClick,
  PanelsTopLeft,
  RotateCcw,
  Route,
  SlidersHorizontal,
  Sun,
} from 'lucide-react'
import {
  BrandMark,
  Button,
  IconButton,
  OptionSelect,
  ThemeScope,
  themeAccents,
  useLocale,
  type ThemeAccent,
} from '../src/index.js'
import Composer from './examples/Composer.js'
import Inspector from './examples/Inspector.js'
import WorkTask from './examples/WorkTask.js'
import Buttons from './examples/Button.js'
import Form from './examples/Form.js'
import Dialog from './examples/Dialog.js'
import Markdown from './examples/Markdown.js'

const groups = [
  {
    title: '工作台',
    items: [
      {
        value: 'Composer',
        label: '对话输入',
        icon: MessagesSquare,
        Example: Composer,
        hint: '切换模型、查看上下文或发送消息。回复和用量均为本地模拟数据。',
      },
      {
        value: 'Inspector',
        label: '运行详情',
        icon: Route,
        Example: Inspector,
        hint: '切换运行状态，展开工具调用查看参数和原始返回值。',
      },
      {
        value: 'WorkTask',
        label: '任务交付',
        icon: FileCheck2,
        Example: WorkTask,
        hint: '点击行程单查看两轮修改，切换文件版本和差异视图。',
      },
    ],
  },
  {
    title: '基础组件',
    items: [
      {
        value: 'Button',
        label: '按钮',
        icon: MousePointerClick,
        Example: Buttons,
        hint: '试用不同样式和尺寸的按钮，按 Tab 查看键盘焦点。',
      },
      {
        value: 'Form',
        label: '表单控件',
        icon: SlidersHorizontal,
        Example: Form,
        hint: '试用文本输入框、下拉选择器和滑块。',
      },
      {
        value: 'Dialog',
        label: '弹窗与浮层',
        icon: PanelsTopLeft,
        Example: Dialog,
        hint: '打开对话框、抽屉或浮层，按 Esc 关闭。',
      },
      {
        value: 'Markdown',
        label: 'Markdown',
        icon: FileText,
        Example: Markdown,
        hint: '编辑 Markdown，实时查看排版效果。',
      },
    ],
  },
]

const items = groups.flatMap((group) => group.items)
const sources = import.meta.glob<string>('./examples/*.tsx', {
  eager: true,
  query: '?raw',
  import: 'default',
})

function currentExample() {
  return items.find((item) => item.value === location.hash.slice(1)) ?? items[0]
}

function Preview({ item }: { item: (typeof items)[number] }) {
  const [source, setSource] = useState(false)
  const [revision, setRevision] = useState(0)
  const { Example, hint, value } = item
  return (
    <main>
      <h1>{value}</h1>
      <p>{hint}</p>
      <section className="demo-frame" aria-label={item.label}>
        <div className="demo-toolbar">
          <Button variant="ghost" size="sm" aria-pressed={!source} onClick={() => setSource(false)}>
            <Eye />
            预览
          </Button>
          <Button variant="ghost" size="sm" aria-pressed={source} onClick={() => setSource(true)}>
            <CodeXml />
            示例源码
          </Button>
          {!source && (
            <Button variant="ghost" size="sm" onClick={() => setRevision(revision + 1)}>
              <RotateCcw />
              重置
            </Button>
          )}
        </div>
        <div hidden={source}>
          <Example key={revision} />
        </div>
        {source && (
          <pre>
            <code>{sources['./examples/' + value + '.tsx']}</code>
          </pre>
        )}
      </section>
    </main>
  )
}

export function Gallery() {
  const { t } = useLocale()
  const [dark, setDark] = useState(false)
  const [accent, setAccent] = useState<ThemeAccent>('default')
  const [item, setItem] = useState(currentExample)
  useEffect(() => {
    const navigate = () => setItem(currentExample())
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  return (
    <ThemeScope className="demo" theme={dark ? 'dark' : 'light'} accent={accent}>
      <header className="demo-header">
        <strong>
          <BrandMark size={32} />
          Lohu UI
        </strong>
        <span>组件演示</span>
        <fieldset className="demo-palette" aria-label="主题色">
          {themeAccents.map((color) => (
            <button
              key={color}
              title={t(`themeAccent.${color}`)}
              aria-label={t(`themeAccent.${color}`)}
              aria-pressed={accent === color}
              data-lohu-accent={color}
              onClick={() => setAccent(color)}
            >
              {accent === color && <Check size={13} strokeWidth={3} />}
            </button>
          ))}
        </fieldset>
        <IconButton variant="ghost" label={dark ? '切换到浅色' : '切换到深色'} onClick={() => setDark(!dark)}>
          {dark ? <Sun /> : <Moon />}
        </IconButton>
      </header>
      <nav aria-label="组件目录">
        {groups.map((group) => (
          <section key={group.title}>
            <h2>{group.title}</h2>
            {group.items.map(({ value, label, icon: Icon }) => (
              <a key={value} href={'#' + value} aria-current={item.value === value ? 'page' : undefined}>
                <Icon size={17} />
                {label}
              </a>
            ))}
          </section>
        ))}
        <div className="demo-picker">
          <OptionSelect
            aria-label="选择组件"
            items={items}
            value={item.value}
            onValueChange={(value) => {
              location.hash = value
            }}
          />
        </div>
      </nav>
      <Preview key={item.value} item={item} />
    </ThemeScope>
  )
}
