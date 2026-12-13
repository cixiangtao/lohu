export const readingLayouts = ['compact', 'regular', 'relaxed'] as const
export type ReadingLayout = (typeof readingLayouts)[number]

/** Accent choices supported by the workbench, in display order. */
export const themeAccents = ['default', 'blue', 'violet', 'teal', 'amber', 'rose'] as const

/** A hexadecimal RGB color. Use parseHexColor for untrusted input. */
export type HexColor = `#${string}`

/** A preset or a custom color applied to interactive elements. */
export type ThemeAccent = (typeof themeAccents)[number] | HexColor

/** The active theme setting, independently of the stored custom color. */
export type ThemeAccentChoice = (typeof themeAccents)[number] | 'custom'

/** Normalizes a three- or six-digit RGB value to lowercase #rrggbb. */
export function parseHexColor(value: string | null): HexColor | undefined {
  const digits = value?.trim().replace(/^#/, '').toLowerCase()
  if (!digits || !/^([\da-f]{3}|[\da-f]{6})$/.test(digits)) return undefined
  return `#${digits.length === 3 ? digits.replace(/./g, '$&$&') : digits}`
}

type RGB = readonly [red: number, green: number, blue: number]

const lightForeground: RGB = [255, 255, 255]
const darkForeground: RGB = [23, 23, 23]
const lightTextSurface: RGB = [245, 245, 245]
const darkTextSurface: RGB = [38, 38, 38]
const darkBackground: RGB = [10, 10, 10]
const black: RGB = [0, 0, 0]
const textContrast = 4.6

function mix([r, g, b]: RGB, [otherR, otherG, otherB]: RGB, amount: number): RGB {
  return [r + (otherR - r) * amount, g + (otherG - g) * amount, b + (otherB - b) * amount]
}

function luminance([r, g, b]: RGB) {
  function linear(value: number) {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

function contrast(first: RGB, second: RGB) {
  const a = luminance(first)
  const b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function readableAccent(source: RGB, dark: boolean) {
  const foreground = dark ? darkForeground : lightForeground
  const textSurface = dark ? darkTextSurface : lightTextSurface
  const background = dark ? darkBackground : lightForeground
  const limit = dark ? lightForeground : black
  function at(step: number): RGB {
    const [r, g, b] = mix(source, limit, step / 255)
    return [Math.round(r), Math.round(g), Math.round(b)]
  }
  function readable(color: RGB) {
    return (
      contrast(color, foreground) >= textContrast &&
      contrast(color, textSurface) >= textContrast &&
      // Maia's primary button paints its color at 80% opacity on hover.
      contrast(mix(color, background, 0.2), foreground) >= textContrast
    )
  }

  if (readable(source)) return `rgb(${source.join(' ')})`
  let low = 0
  let high = 255
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (readable(at(middle))) high = middle
    else low = middle
  }
  return `rgb(${at(high).join(' ')})`
}

/** Derives interactive light and dark colors from a normalized hex value. */
export function customAccentPalette(color: HexColor) {
  const packed = Number.parseInt(color.slice(1), 16)
  const rgb: RGB = [packed >> 16, (packed >> 8) & 255, packed & 255]
  return { light: readableAccent(rgb, false), dark: readableAccent(rgb, true) }
}
