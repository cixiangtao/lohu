import { useEffect, useRef, useState } from 'react'
import { Check, CodeXml, Eye, Menu, Moon, RotateCcw, Sun } from 'lucide-react'
import {
  BrandMark,
  Button,
  Dialog,
  DialogBody,
  IconButton,
  SearchInput,
  SegmentedControl,
  ThemeScope,
  themeAccents,
  useLocale,
  type ThemeAccent,
} from '@lohu/ui'
import { categories, items, type ExampleItem } from './catalog.js'
import { useMediaQuery } from '../src/hooks/use-media-query.js'

function currentExample() {
  return items.find((item) => item.name === location.hash.slice(1)) ?? items[0]
}

function Preview({ item }: { item: ExampleItem }) {
  const [tab, setTab] = useState('preview')
  const [revision, setRevision] = useState(0)
  const { Example, label, name, hint, source } = item
  return (
    <main>
      <h1>
        {name} <span>{label}</span>
      </h1>
      <p>{hint}</p>
      <section className="demo-frame" aria-label={label}>
        <div className="demo-toolbar">
          <SegmentedControl
            aria-label="示例视图"
            size="sm"
            value={tab}
            onValueChange={setTab}
            items={[
              {
                value: 'preview',
                label: (
                  <>
                    <Eye aria-hidden="true" />
                    预览
                  </>
                ),
              },
              {
                value: 'source',
                label: (
                  <>
                    <CodeXml aria-hidden="true" />
                    示例源码
                  </>
                ),
              },
            ]}
          />
          {tab === 'preview' && (
            <Button variant="ghost" size="sm" onClick={() => setRevision(revision + 1)}>
              <RotateCcw data-icon="inline-start" />
              重置
            </Button>
          )}
        </div>
        <div hidden={tab !== 'preview'}>
          <Example key={revision} />
        </div>
        {tab === 'source' && (
          <pre>
            <code>{source}</code>
          </pre>
        )}
      </section>
    </main>
  )
}

function Catalog({ item, close }: { item: ExampleItem; close?: () => void }) {
  const [query, setQuery] = useState('')
  const active = useRef<HTMLAnchorElement>(null)
  const filter = query.trim().toLowerCase()
  const matches = categories
    .map(({ title, groups }) => {
      const sections = groups
        .map((group) => ({
          title: group.title,
          items: group.items.filter(({ name, label }) =>
            [name, label, group.title, title].some((term) => term.toLowerCase().includes(filter)),
          ),
        }))
        .filter((section) => section.items.length > 0)
      return { title, sections, results: sections.flatMap((section) => section.items) }
    })
    .filter(({ results }) => results.length > 0)

  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest' })
  }, [item, filter])

  return (
    <nav className="demo-catalog" aria-label="组件目录">
      <SearchInput
        aria-label="搜索组件"
        placeholder="搜索组件"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape' && query) {
            event.preventDefault()
            event.stopPropagation()
            setQuery('')
          }
          if (event.key === 'Enter' && matches.length === 1 && matches[0].results.length === 1) {
            location.hash = matches[0].results[0].name
            close?.()
          }
        }}
      />
      <div className="demo-list">
        {!matches.length && <output>没有找到组件，请换个关键词。</output>}
        {matches.map(({ title, sections, results }) => (
          <section key={title}>
            <h2>
              {title}
              <span>{results.length} 个示例</span>
            </h2>
            {sections.map((group) => (
              <section key={group.title}>
                <h3>
                  {group.title}
                  <span>{group.items.length}</span>
                </h3>
                {group.items.map((entry) => (
                  <a
                    key={entry.name}
                    href={'#' + entry.name}
                    ref={entry === item ? active : undefined}
                    aria-current={entry === item ? 'page' : undefined}
                    onClick={close}
                  >
                    {entry.label}
                    <span>{entry.name}</span>
                  </a>
                ))}
              </section>
            ))}
          </section>
        ))}
      </div>
    </nav>
  )
}

function MobileCatalog({ item }: { item: ExampleItem }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const close = () => setOpen(false)
    window.addEventListener('hashchange', close)
    return () => window.removeEventListener('hashchange', close)
  }, [])
  return (
    <Dialog
      title="组件目录"
      side="left"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant="outline" className="demo-menu">
          <Menu data-icon="inline-start" />
          选择组件
        </Button>
      }
    >
      <DialogBody className="demo-drawer">
        <Catalog item={item} close={() => setOpen(false)} />
      </DialogBody>
    </Dialog>
  )
}

export function Gallery() {
  const { t } = useLocale()
  const [dark, setDark] = useState(false)
  const [accent, setAccent] = useState<ThemeAccent>('default')
  const [item, setItem] = useState(currentExample)
  const mobile = useMediaQuery('(max-width: 719px)')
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
        <SegmentedControl
          className="demo-palette"
          aria-label="主题色"
          spacing={0}
          value={accent}
          onValueChange={setAccent}
          items={themeAccents.map((color) => ({
            value: color,
            label: (
              <span title={t(`themeAccent.${color}`)} data-lohu-accent={color}>
                <span className="ha-sr-only">{t(`themeAccent.${color}`)}</span>
                {accent === color && <Check aria-hidden="true" strokeWidth={3} />}
              </span>
            ),
          }))}
        />
        <IconButton variant="ghost" label={dark ? '切换到浅色' : '切换到深色'} onClick={() => setDark(!dark)}>
          {dark ? <Sun /> : <Moon />}
        </IconButton>
      </header>
      {mobile ? <MobileCatalog item={item} /> : <Catalog item={item} />}
      <Preview key={item.name} item={item} />
    </ThemeScope>
  )
}
