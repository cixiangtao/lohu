import { useLocale } from './locale.js'
import {
  lazy,
  Suspense,
  useContext,
  useMemo,
  useRef,
  useState,
  useId,
  type ComponentProps,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react'
import { AlertCircle, X } from 'lucide-react'
import { cn } from '#lib/utils'
import { PortalTarget } from './lib/portal-target.js'
import { customAccentPalette, parseHexColor, type ThemeAccent } from './theme.js'
import { Alert as AlertRoot, AlertDescription } from './components/alert.js'
import { Button } from './components/button.js'
import {
  Dialog as Modal,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './components/dialog.js'
import { Popover as FloatingPanel, PopoverContent, PopoverTrigger } from './components/popover.js'
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from './components/sheet.js'
import {
  Tooltip as TooltipRoot,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './components/tooltip.js'

export { Button } from './components/button.js'
export {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from './components/card.js'
export { Input } from './components/input.js'
export { Textarea } from './components/textarea.js'

export { CheckboxField } from './components/checkbox-field.js'
export * from './components/collapsible.js'
export * from './components/field.js'
export * from './components/input-group.js'
export { Label } from './components/label.js'
export { SearchInput } from './components/search-input.js'
export { SegmentedControl } from './components/segmented-control.js'
export { Separator } from './components/separator.js'
export { Tabs, TabsList, TabsTrigger, TabsContent } from './components/tabs.js'
export { Toggle } from './components/toggle.js'
export { ToggleGroup, ToggleGroupItem } from './components/toggle-group.js'
export { PreferenceSelect, type PreferenceOption } from './preference-select.js'
export { OptionSelect } from './option-select.js'
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from './components/select.js'
export { Slider } from './components/slider.js'

const LazyColorPicker = lazy(() => import('./components/color-picker.js'))

export function ColorPicker(props: ComponentProps<typeof LazyColorPicker>) {
  const { t } = useLocale()
  return (
    <Suspense fallback={<output>{t('loadingColorPicker')}</output>}>
      <LazyColorPicker {...props} />
    </Suspense>
  )
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <AlertRoot variant="destructive" className="ha-alert">
      <AlertCircle aria-hidden="true" />
      <AlertDescription>{children}</AlertDescription>
    </AlertRoot>
  )
}

export function DialogBody({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('ha-dialog-body', className)} />
}

export type Theme = 'light' | 'dark' | (string & {})

interface AccentStyle extends CSSProperties {
  '--lohu-palette-light': string
  '--lohu-palette-dark': string
}

/** Portalled children inherit this scope's CSS variables, including custom themes. */
export function ThemeScope({
  theme = 'light',
  accent = 'default',
  children,
  className,
  style,
  ...rest
}: ComponentProps<'div'> & { theme?: Theme; accent?: ThemeAccent }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const custom = parseHexColor(accent)
  const paletteStyle = useMemo((): AccentStyle | undefined => {
    if (!custom) return undefined
    const { light, dark } = customAccentPalette(custom)
    return { '--lohu-palette-light': light, '--lohu-palette-dark': dark }
  }, [custom])
  const palette = custom ? 'custom' : accent !== 'default' && !accent.startsWith('#') ? accent : undefined
  return (
    <div
      {...rest}
      ref={setContainer}
      data-lohu-theme={theme}
      data-lohu-accent={palette}
      className={cn('ha-root', className)}
      style={paletteStyle ? { ...paletteStyle, ...style } : style}
    >
      <PortalTarget.Provider value={container}>
        <TooltipProvider delay={350}>{children}</TooltipProvider>
      </PortalTarget.Provider>
    </div>
  )
}
/** A button with an accessible name for its icon. */
export function IconButton({
  label,
  className,
  ...props
}: ComponentProps<typeof Button> & { label: string }) {
  return <Button size="icon-lg" {...props} aria-label={label} className={cn('ha-icon', className)} />
}
/** Shows a tooltip in the trigger's theme scope. */
export function Tooltip({
  label,
  side,
  children,
}: {
  label: string
  side?: ComponentProps<typeof TooltipContent>['side']
  children: ReactElement
}) {
  const container = useContext(PortalTarget)
  return (
    <TooltipRoot>
      <TooltipTrigger render={children} />
      <TooltipContent portalContainer={container} side={side} sideOffset={side === 'right' ? 10 : 6}>
        {label}
      </TooltipContent>
    </TooltipRoot>
  )
}

/** Renders anchored content within the trigger's theme scope. */
export function Popover({
  trigger,
  children,
  open,
  onOpenChange,
  label,
  className,
}: {
  trigger: ReactElement
  children: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
  label: string
  className?: string
}) {
  const container = useContext(PortalTarget)
  return (
    <FloatingPanel open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        portalContainer={container}
        className={cn('ha-popover', className)}
        aria-label={label}
        side="top"
        align="start"
        sideOffset={7}
        collisionPadding={12}
      >
        {children}
      </PopoverContent>
    </FloatingPanel>
  )
}

/** Opens a centered dialog or an edge sheet within the surrounding theme. */
export function Dialog({
  title,
  trigger,
  children,
  open,
  onOpenChange,
  side = 'center',
  className,
  initialFocus,
  finalFocus,
}: {
  title: string
  trigger?: ReactElement
  children: ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
  side?: 'left' | 'right' | 'center'
  className?: string
  initialFocus?: ComponentProps<typeof DialogContent>['initialFocus']
  finalFocus?: ComponentProps<typeof DialogContent>['finalFocus']
}) {
  const { t } = useLocale()
  const portalContainer = useContext(PortalTarget)
  const triggerRef = useRef<HTMLButtonElement>(null)
  // Controlled sheets can open from a message as well as from their header trigger.
  const contentProps = {
    className: cn('ha-dialog', className),
    initialFocus,
    finalFocus: finalFocus ?? (trigger ? triggerRef : undefined),
    portalContainer,
    showCloseButton: false,
  }
  const closeButton = <IconButton label={t('close')} variant="ghost" />
  // Base UI nests descendant portals in this dialog when no container is supplied.
  const content = <PortalTarget.Provider value={undefined}>{children}</PortalTarget.Provider>

  return side === 'center' ? (
    <Modal open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger ref={triggerRef} render={trigger} />}
      <DialogContent {...contentProps}>
        <DialogHeader className="ha-dialog-head">
          <DialogTitle title={title}>{title}</DialogTitle>
          <DialogClose render={closeButton}>
            <X aria-hidden="true" />
          </DialogClose>
        </DialogHeader>
        {content}
      </DialogContent>
    </Modal>
  ) : (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {trigger && <SheetTrigger ref={triggerRef} render={trigger} />}
      <SheetContent {...contentProps} side={side}>
        <SheetHeader className="ha-dialog-head">
          <SheetTitle title={title}>{title}</SheetTitle>
          <SheetClose render={closeButton}>
            <X aria-hidden="true" />
          </SheetClose>
        </SheetHeader>
        {content}
      </SheetContent>
    </Sheet>
  )
}
const brandPetalColors = ['#874efe', '#7c3aed', '#6d28d9', '#a78bfa', '#c4b5fd', '#9f7aea']

/** Six separate keys form the Lohu mark. */
export function BrandMark({ size = 30 }: { size?: number }) {
  const id = useId()
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" className="ha-mark">
      <defs>
        <path id={id} d="M31 5 Q33 3 35 6 L43 17 Q44 19 42 21 L35 29 Q33 31 31 29 L23 21 Q21 19 23 16Z" />
      </defs>
      {brandPetalColors.map((color, index) => (
        <g
          key={color}
          transform={'rotate(' + index * 60 + ' 32 32)'}
          style={{ '--ha-petal': index } as CSSProperties}
        >
          <use href={'#' + id} fill={color} />
        </g>
      ))}
    </svg>
  )
}
