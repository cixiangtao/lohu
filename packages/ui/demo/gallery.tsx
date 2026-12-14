import { useEffect, useRef, useState } from 'react'
import { Check, CodeXml, Menu, Moon, RotateCcw, Sun } from 'lucide-react'
import { Card, CardAction, CardContent, CardHeader } from '#components/card'
import {
  BrandMark,
  Button,
  Dialog,
  DialogBody,
  IconButton,
  SearchInput,
  SegmentedControl,
  ThemeScope,
} from '../src/primitives.js'
import { themeAccents, type ThemeAccent } from '../src/theme.js'
import { useLocale } from '../src/locale.js'
import { groups, items, type ExampleItem } from './catalog.js'
import { useMediaQuery } from '../src/hooks/use-media-query.js'

function Source({ item }: { item: ExampleItem }) {
  const [tab, setTab] = useState('component')
  const component = tab === 'component'
  return (
    <div className="demo-source">
      <div className="demo-row">
        <SegmentedControl
          aria-label="源码类型"
          size="sm"
          value={tab}
          onValueChange={setTab}
          items={[
            { value: 'component', label: '组件源码' },
            { value: 'example', label: '示例源码' },
          ]}
        />
        <code>{component ? 'components/' + item.file : 'examples/' + item.name + '.tsx'}</code>
      </div>
      <pre>
        <code>{component ? item.source : item.example}</code>
      </pre>
    </div>
  )
}

function Preview({ item }: { item: ExampleItem }) {
  const [source, setSource] = useState(false)
  const [revision, setRevision] = useState(0)
  const { Example, name, label } = item
  return (
    <article id={name} className="demo-sample" aria-labelledby={name + '-name'} tabIndex={-1}>
      <Card size="sm" className="demo-preview">
        <CardHeader className="demo-sample-head">
          <h3 id={name + '-name'}>
            {name} <span>{label}</span>
          </h3>
          <CardAction className="demo-actions">
            <IconButton
              variant="ghost"
              size="icon-sm"
              label={'重置 ' + name}
              title="重置"
              onClick={() => setRevision(revision + 1)}
            >
              <RotateCcw />
            </IconButton>
            <Button
              variant="ghost"
              size="sm"
              aria-label={name + ' 源码'}
              aria-expanded={source}
              onClick={() => setSource(!source)}
            >
              <CodeXml data-icon="inline-start" />
              源码
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <Example key={revision} />
          {source && <Source item={item} />}
        </CardContent>
      </Card>
    </article>
  )
}

function scrollToSample(name: string) {
  document.getElementById(name)?.scrollIntoView({ block: 'start' })
}

function Catalog({ active, close }: { active: string; close?: () => void }) {
  const [query, setQuery] = useState('')
  const link = useRef<HTMLAnchorElement>(null)
  const filter = query.trim().toLowerCase()
  const matches = groups
    .map(({ title, items }) => ({
      title,
      items: items.filter(({ name, label, file }) =>
        [name, label, file, title].some((term) => term.toLowerCase().includes(filter)),
      ),
    }))
    .filter((group) => group.items.length > 0)
  const results = matches.flatMap((group) => group.items)

  useEffect(() => {
    link.current?.scrollIntoView({ block: 'nearest' })
  }, [active, filter])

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
          if (event.key === 'Enter' && results.length === 1) {
            const name = results[0].name
            if (location.hash === '#' + name) scrollToSample(name)
            else location.assign('#' + name)
            close?.()
          }
        }}
      />
      <div className="demo-list">
        {!results.length && <output>没有找到组件，请换个关键词。</output>}
        {matches.map(({ title, items }) => (
          <section key={title}>
            <h2>
              {title}
              <span>{items.length}</span>
            </h2>
            {items.map(({ name, label }) => (
              <a
                key={name}
                href={'#' + name}
                ref={name === active ? link : undefined}
                aria-current={name === active ? 'location' : undefined}
                onClick={close}
              >
                {label}
                <span>{name}</span>
              </a>
            ))}
          </section>
        ))}
      </div>
    </nav>
  )
}

function MobileCatalog({ active }: { active: string }) {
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
        <Button variant="ghost" className="demo-menu" aria-label="选择组件">
          <Menu data-icon="inline-start" />
          组件 {items.length}
        </Button>
      }
    >
      <DialogBody className="demo-drawer">
        <Catalog active={active} close={() => setOpen(false)} />
      </DialogBody>
    </Dialog>
  )
}

export function Gallery() {
  const { t } = useLocale()
  const [dark, setDark] = useState(false)
  const [accent, setAccent] = useState<ThemeAccent>('default')
  const [active, setActive] = useState(() => location.hash.slice(1))
  const mobile = useMediaQuery('(max-width: 719px)')
  useEffect(() => {
    const navigate = () => setActive(location.hash.slice(1))
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  useEffect(() => {
    if (items.some((item) => item.name === active)) scrollToSample(active)
  }, [active])

  return (
    <ThemeScope className="demo" theme={dark ? 'dark' : 'light'} accent={accent}>
      <header className="demo-header">
        {mobile ? (
          <MobileCatalog active={active} />
        ) : (
          <strong>
            <BrandMark size={32} />
            Lohu UI
          </strong>
        )}
        <h1 className={mobile ? 'ha-sr-only' : undefined}>
          组件总览<span>{items.length} 个组件</span>
        </h1>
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
      {!mobile && <Catalog active={active} />}
      <main>
        {groups.map(({ title, items }) => (
          <section className="demo-group" key={title}>
            <h2>{title}</h2>
            <div className="demo-grid">
              {items.map((item) => (
                <Preview key={item.name} item={item} />
              ))}
            </div>
          </section>
        ))}
      </main>
    </ThemeScope>
  )
}
