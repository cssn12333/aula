// El cursor de Aula, el mismo de los vídeos: un sol pequeño (el del icono) en lugar de la flecha. Al moverse deja una cola de
// cometa cálida que se apaga en un instante, y al pulsar abre una onda ladrillo.
//   · El sol es una imagen de cursor del sistema, así que va sin retraso. Sobre lo que se puede pulsar lleva un aro; en los
//     campos de texto y sobre el texto que se puede seleccionar vuelve la barra de texto, y lo que arrastra o amplía
//     conserva su cursor.
//   · La cola y la onda se pintan en un lienzo encima de todo que no recibe clics y solo trabaja mientras hay algo que pintar.
//   · Con movimiento reducido, solo el sol (sin cola ni onda). En Ajustes → Apariencia se vuelve al cursor del sistema.
import { useEffect } from 'react'
import { addPoint, prune, ribbon, ripple, type TrailPoint } from './trail'

const SUN = {
  light: { sun: '#e2a03e', core: '226,160,62', glow: '239,181,93', rim: 'rgba(120,58,18,0.62)', accent: '#b4502f' },
  dark: { sun: '#f2c275', core: '242,194,117', glow: '242,194,117', rim: 'rgba(0,0,0,0.5)', accent: '#ea9a6c' }
} as const
type Tone = (typeof SUN)[keyof typeof SUN]

/** Lo que se puede pulsar: el sol lleva su aro. Lo deshabilitado y lo que arrastra o amplía, no. */
const PRESSABLE =
  ':is(button, a[href], summary, label, select, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemradio], ' +
  '[role=menuitemcheckbox], [role=option], [role=switch], [role=checkbox], [role=radio], [role=slider], input[type=checkbox], ' +
  'input[type=radio], input[type=range], input[type=button], input[type=submit], input[type=color], input[type=file], ' +
  '.cursor-pointer, .cursor-default)' +
  ':not(:disabled, [aria-disabled=true], .viz-grab, .cursor-grab, .cursor-grabbing, .cursor-crosshair, .cursor-zoom-in, .cursor-zoom-out)'
const TYPING =
  ':is(input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=color], [type=file]), textarea, ' +
  "[contenteditable=true], [contenteditable=''], [contenteditable=plaintext-only])"
/** Lo que se pulsa, arrastra o no se selecciona: dentro, el texto no lleva la barra (conserva su cursor). */
const NOT_TEXT =
  'button, a[href], summary, label, select, [role=button], [role=link], [role=tab], [role=option], [role=radio], [role=checkbox], ' +
  '[role=slider], [role=menuitem], .cursor-pointer, .cursor-default, .viz-grab, .cursor-grab, .cursor-grabbing, .cursor-crosshair, ' +
  '.cursor-zoom-in, .cursor-zoom-out, .select-none'
/** El texto que se puede seleccionar (la lectura de los modos de estudio, el chat, Materiales…): la barra de texto sobre sus
 *  párrafos, como con el cursor del sistema. */
const READING =
  ':is(.selectable, .select-text) :is(p, li, dt, dd, td, th, blockquote, figcaption, h1, h2, h3, h4, h5, h6, pre, .aula-rich-inline)' +
  `:not(:is(${NOT_TEXT}), :is(${NOT_TEXT}) *)`

/** El sol pintado a `scale` (1 o 2) en un cuadrado de 32 px de lado, con el centro como punto activo. */
function sunImage(tone: Tone, scale: number, ring: boolean): string {
  const c = document.createElement('canvas')
  c.width = c.height = 32 * scale
  const g = c.getContext('2d')
  if (!g) return ''
  g.scale(scale, scale)
  const halo = g.createRadialGradient(16, 16, 3, 16, 16, 15)
  halo.addColorStop(0, `rgba(${tone.glow},0.55)`)
  halo.addColorStop(0.45, `rgba(${tone.glow},0.18)`)
  halo.addColorStop(1, `rgba(${tone.glow},0)`)
  g.fillStyle = halo
  g.fillRect(0, 0, 32, 32)
  if (ring) {
    g.beginPath()
    g.arc(16, 16, 9.5, 0, Math.PI * 2)
    g.strokeStyle = tone.accent
    g.globalAlpha = 0.85
    g.lineWidth = 1.5
    g.stroke()
    g.globalAlpha = 1
  }
  g.beginPath()
  g.arc(16, 16, ring ? 6 : 5.5, 0, Math.PI * 2)
  g.fillStyle = tone.sun
  g.fill()
  // un borde fino para que el sol se vea también sobre papel claro o sobre un resaltado amarillo
  g.lineWidth = 1
  g.strokeStyle = tone.rim
  g.stroke()
  return c.toDataURL('image/png')
}

/** Las reglas de cursor con las imágenes ya hechas. Van en una hoja propia (no en variables CSS: un `cursor` inválido en una
 *  variable no deja caer al valor de reserva). */
function cursorCSS(tone: Tone): string {
  const decl = (ring: boolean, fallback: string): string => {
    const one = sunImage(tone, 1, ring)
    const two = sunImage(tone, 2, ring)
    return `cursor: url(${one}) 16 16, ${fallback}; cursor: -webkit-image-set(url(${one}) 1x, url(${two}) 2x) 16 16, ${fallback};`
  }
  const base = decl(false, 'default')
  return [
    `html.sun-cursor, html.sun-cursor body, html.sun-cursor button { ${base} }`,
    `html.sun-cursor ${PRESSABLE} { ${decl(true, 'pointer')} }`,
    `html.sun-cursor ${TYPING} { cursor: text; }`,
    // aparte: si un navegador no entendiera el selector, la regla de los campos no se pierde con ella
    `html.sun-cursor ${READING} { cursor: text; }`
  ].join('\n')
}

export function SunCursor({ enabled, dark, reducedMotion }: { enabled: boolean; dark: boolean; reducedMotion: boolean }) {
  // el sol
  useEffect(() => {
    if (!enabled) return
    const style = document.createElement('style')
    style.dataset.aulaCursor = ''
    style.textContent = cursorCSS(dark ? SUN.dark : SUN.light)
    document.head.appendChild(style)
    document.documentElement.classList.add('sun-cursor')
    return () => {
      style.remove()
      document.documentElement.classList.remove('sun-cursor')
    }
  }, [enabled, dark])

  // la cola y la onda
  useEffect(() => {
    if (!enabled || reducedMotion) return
    const tone = dark ? SUN.dark : SUN.light
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    // Oculto en reposo para no mantener una textura GPU a pantalla completa Retina sin nada que dibujar
    Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '2147483647', display: 'none' })
    document.body.appendChild(canvas)
    const ctx = canvas.getContext('2d')
    let points: TrailPoint[] = []
    let ripples: { x: number; y: number; t: number }[] = []
    let raf = 0
    let dpr = 1
    let visible = false
    // Solo limpiamos la región sucia del fotograma anterior en vez de toda la pantalla Retina (ahorra decenas de millones de px/s).
    let dirty: { x: number; y: number; w: number; h: number } | null = null

    const size = (): void => {
      dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(window.innerWidth * dpr)
      canvas.height = Math.round(window.innerHeight * dpr)
      dirty = null
    }
    const showCanvas = (): void => {
      if (visible) return
      visible = true
      if (canvas.width === 0 || canvas.height === 0) size()
      canvas.style.display = ''
    }
    const hideCanvas = (): void => {
      if (!visible) return
      visible = false
      canvas.style.display = 'none'
      dirty = null
    }
    const draw = (): void => {
      raf = 0
      if (!ctx) return
      const now = performance.now()
      points = prune(points, now)
      ripples = ripples.filter((r) => ripple(r.t, now))
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      if (dirty) {
        const x = Math.max(0, Math.floor(dirty.x * dpr))
        const y = Math.max(0, Math.floor(dirty.y * dpr))
        const w = Math.min(canvas.width - x, Math.ceil(dirty.w * dpr))
        const h = Math.min(canvas.height - y, Math.ceil(dirty.h * dpr))
        if (w > 0 && h > 0) ctx.clearRect(x, y, w, h)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      const expand = (x0: number, y0: number, x1: number, y1: number) => {
        if (x0 < minX) minX = x0
        if (y0 < minY) minY = y0
        if (x1 > maxX) maxX = x1
        if (y1 > maxY) maxY = y1
      }
      // la cola: una cinta con degradado de la punta vieja al sol y halo ligero en dos pasadas (sin shadowBlur costoso en CPU/GPU)
      const rib = ribbon(points, now)
      if (rib) {
        const grad = (rgb: string, k: number): CanvasGradient => {
          const g = ctx.createLinearGradient(rib.tail.x, rib.tail.y, rib.head.x, rib.head.y)
          g.addColorStop(0, `rgba(${rgb},0)`)
          g.addColorStop(1, `rgba(${rgb},${rib.alpha * k})`)
          return g
        }
        ctx.beginPath()
        for (let i = 0; i < rib.outline.length; i++) {
          const [x, y] = rib.outline[i]
          if (i) ctx.lineTo(x, y)
          else ctx.moveTo(x, y)
          expand(x - 10, y - 10, x + 10, y + 10)
        }
        ctx.closePath()
        ctx.lineWidth = 7
        ctx.strokeStyle = grad(tone.glow, 0.24)
        ctx.stroke()
        ctx.fillStyle = grad(tone.core, 1)
        ctx.fill()
      }
      for (const r of ripples) {
        const w = ripple(r.t, now)
        if (!w) continue
        ctx.beginPath()
        ctx.arc(r.x, r.y, w.r, 0, Math.PI * 2)
        ctx.strokeStyle = tone.accent
        ctx.globalAlpha = w.alpha
        ctx.lineWidth = 2.2
        ctx.stroke()
        ctx.globalAlpha = 1
        const pad = w.r + 5
        expand(r.x - pad, r.y - pad, r.x + pad, r.y + pad)
      }
      dirty = minX <= maxX ? { x: minX - 2, y: minY - 2, w: maxX - minX + 4, h: maxY - minY + 4 } : null
      // solo sigue mientras quede algo que pintar; en reposo ocultamos el lienzo
      if (points.length > 1 || ripples.length) raf = requestAnimationFrame(draw)
      else hideCanvas()
    }
    const wake = (): void => {
      showCanvas()
      if (!raf) raf = requestAnimationFrame(draw)
    }
    const move = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') return
      const all = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
      for (const c of all.length ? all : [e]) points = addPoint(points, { x: c.clientX, y: c.clientY, t: performance.now() })
      wake()
    }
    const down = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') return
      ripples.push({ x: e.clientX, y: e.clientY, t: performance.now() })
      wake()
    }
    const clear = (): void => {
      points = []
      wake()
    }
    size()
    window.addEventListener('resize', size)
    window.addEventListener('pointermove', move, { capture: true, passive: true })
    window.addEventListener('pointerdown', down, { capture: true, passive: true })
    document.documentElement.addEventListener('pointerleave', clear)
    window.addEventListener('blur', clear)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('resize', size)
      window.removeEventListener('pointermove', move, { capture: true })
      window.removeEventListener('pointerdown', down, { capture: true })
      document.documentElement.removeEventListener('pointerleave', clear)
      window.removeEventListener('blur', clear)
      canvas.remove()
    }
  }, [enabled, reducedMotion, dark])

  return null
}
