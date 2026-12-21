import { api } from './api'
import { logger } from './logger'

export type Rgb = [number, number, number]

// The last corners sent. Undefined means unknown, so the next change sends again.
let sent: string | undefined

let colorCanvas: HTMLCanvasElement | undefined

// CSS colors can use any syntax, including color-mix() and var(). The canvas turns the
// computed colors into channels, each layer painted over the previous ones as on the page.
// Null means the canvas is unavailable.
export function layeredColor(layers: string[]): Rgb | null {
  const probe = document.createElement('div')
  probe.style.display = 'none'
  document.body.append(probe)
  const computed = layers.map((value) => {
    probe.style.backgroundColor = value
    return getComputedStyle(probe).backgroundColor
  })
  probe.remove()

  colorCanvas ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 })
  const context = colorCanvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.fillStyle = '#000'
  context.fillRect(0, 0, 1, 1)
  for (const layer of computed) {
    context.fillStyle = layer
    context.fillRect(0, 0, 1, 1)
  }
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data
  return [red, green, blue]
}

// On Linux GTK draws the window's rounded corners under the page, and the edge pixels of
// each corner show its paint: the chrome colors there, or nothing for a see-through page.
// GTK also draws the hovered close button, which needs its cross's resting color.
export function setFrameTheme(colors: { top: Rgb; bottom: Rgb } | null, cross: Rgb): void {
  const corners: Array<Rgb | null> = colors
    ? [colors.top, colors.top, colors.bottom, colors.bottom]
    : [null, null, null, null]
  const key = JSON.stringify([corners, cross])
  if (key === sent) return
  sent = key
  api.window.setFrameCorners(corners, cross).catch((error) => {
    if (sent === key) sent = undefined
    logger.error('window:frame', error)
  })
}
