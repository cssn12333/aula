// Los personajes de Aula, dibujados a mano a partir de su pixel art (./pixel/brush): iconos de asignatura que cobran vida
// (cada uno con su historia: reposo de vez en cuando, la historia completa al pasar el ratón y una celebración al entrar
// en el curso), la loseta del curso, el indicador de carga a pincel y la ráfaga de pintura de los logros. Formato de las historias: ./pixel/README.md.
import { memo, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { motion } from 'motion/react'
import { toneForHue } from './pixel/tones'
import { resolveIconId } from './pixel/resolve'
import { iconAnim } from './pixel/characters'
import { PixelPlayer, type Entrance, type PlayerOptions } from './pixel/player'
import type { CompiledAnim } from './pixel/anim'
import { useTheme } from './theme'
export { Spinner } from './Spinner'

export type PixelAnimation = 'none' | 'drop' | 'dissolve'

/** Crea (y recrea al cambiar lo esencial) el reproductor de un personaje sobre su canvas. */
export function usePixelPlayer(ref: RefObject<HTMLCanvasElement | null>, anim: CompiledAnim, size: number, opts: Omit<PlayerOptions, 'anim' | 'size' | 'reduced' | 'dark'>, celebrate?: boolean | number): RefObject<PixelPlayer | null> {
  const { reducedMotion, dark } = useTheme()
  const player = useRef<PixelPlayer | null>(null)
  const first = useRef(true)
  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const p = new PixelPlayer(canvas, { ...opts, anim, size, reduced: reducedMotion, dark, celebrate: !!celebrate && opts.celebrate })
    player.current = p
    return () => {
      p.destroy()
      player.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anim, size, reducedMotion, dark, opts.entrance])
  // celebrar otra vez cuando cambia el contador
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (celebrate) player.current?.play('celebrate')
  }, [celebrate])
  return player
}

/** El lienzo de un personaje: ocupa `size`×`size` y deja `margin` píxeles de aire alrededor para chispas y saltos. */
export function PixelCanvas({ canvasRef, anim, size, className }: { canvasRef: RefObject<HTMLCanvasElement | null>; anim: CompiledAnim; size: number; className?: string }) {
  const unit = size / anim.size
  return (
    <span aria-hidden className={className} style={{ position: 'relative', display: 'inline-block', verticalAlign: 'middle', width: size, height: size, flexShrink: 0 }}>
      <canvas
        ref={canvasRef}
        style={{ position: 'absolute', left: -anim.margin * unit, top: -anim.margin * unit, width: anim.stride * unit, height: anim.stride * unit, pointerEvents: 'none' }}
      />
    </span>
  )
}

/**
 * Icono pixel-art de una asignatura, con vida propia: de vez en cuando hace algo pequeño (`idle`), al pasar el ratón por
 * encima (de él o de la fila/botón que lo contiene) cuenta su historia, y `celebrate` (true o un contador que cambia)
 * lanza su celebración (tras la entrada, si la hay).
 * - `animation="drop"`: las filas caen en su sitio (al aparecer en listas y tarjetas).
 * - `animation="dissolve"`: los píxeles se encienden uno a uno (al abrir un curso).
 */
export const PixelIcon = memo(function PixelIcon({ icon, hue, size = 32, title = '', animation = 'none', delay = 0, celebrate, idle = true, interactive = true }: { icon: string; hue?: number; size?: number; title?: string; animation?: PixelAnimation; delay?: number; celebrate?: boolean | number; idle?: boolean; interactive?: boolean }) {
  const id = resolveIconId(icon, title)
  const anim = iconAnim(id, toneForHue(hue))
  const ref = useRef<HTMLCanvasElement>(null)
  usePixelPlayer(ref, anim, size, { entrance: animation as Entrance, delay, celebrate: true, idle, hoverTarget: interactive ? undefined : null }, celebrate)
  return <PixelCanvas canvasRef={ref} anim={anim} size={size} />
})

/** Loseta del curso: plana, con el tono del curso al 16 % (22 % en oscuro). Da un saltito al pasar el ratón. */
export function CourseIcon({ icon, hue, size = 40, title = '', animation = 'none', className = '', radius, celebrate }: { icon: string; hue?: number; size?: number; title?: string; animation?: PixelAnimation; className?: string; radius?: number; celebrate?: boolean | number }) {
  const tone = toneForHue(hue)
  const { dark } = useTheme()
  return (
    <motion.div
      className={`relative grid place-items-center shrink-0 ${className}`}
      style={{ width: size, height: size, borderRadius: radius ?? Math.round(size * 0.27), background: `color-mix(in oklab, ${dark ? tone.fillDark : tone.fillLight} ${dark ? 22 : 16}%, transparent)` }}
      whileHover={{ y: -1.5 }}
      transition={{ type: 'spring', stiffness: 439, damping: 20 }}
    >
      <PixelIcon icon={icon} hue={hue} size={Math.round(size * 0.66)} title={title} animation={animation} celebrate={celebrate} />
    </motion.div>
  )
}

/** Ráfaga de pintura (logro: dominar una habilidad, acertar seguido, terminar un simulacro): gotas que salen del elemento. */
export function pixelBurst(from: Element | { x: number; y: number }, opts: { count?: number; colors?: string[] } = {}): void {
  if (document.documentElement.classList.contains('reduce-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const p = 'getBoundingClientRect' in from ? from.getBoundingClientRect() : null
  const x0 = p ? p.left + p.width / 2 : (from as { x: number }).x
  const y0 = p ? p.top + p.height / 2 : (from as { y: number }).y
  const colors = opts.colors ?? ['var(--accent)', 'var(--sun)', 'var(--accent-text)', '#ffe2a8']
  const n = opts.count ?? 14
  const r = () => 38 + Math.round(Math.random() * 24)
  for (let i = 0; i < n; i++) {
    const el = document.createElement('div')
    const s = 5 + Math.round(Math.random() * 4)
    // una gota de pintura: borde irregular, un poco alargada en la dirección en que sale
    const a = (Math.PI * 2 * i) / n + Math.random() * 0.4
    el.style.cssText = `position:fixed;left:${x0}px;top:${y0}px;width:${s * 1.25}px;height:${s}px;background:${colors[i % colors.length]};border-radius:${r()}% ${r()}% ${r()}% ${r()}% / ${r()}% ${r()}% ${r()}% ${r()}%;z-index:200;pointer-events:none`
    document.body.appendChild(el)
    const dist = 34 + Math.random() * 46
    const dx = Math.cos(a) * dist
    const dy = Math.sin(a) * dist - 18
    const rot = (a * 180) / Math.PI
    const anim = el.animate(
      [
        { transform: `translate(-50%,-50%) rotate(${rot}deg) scale(0.6, 1)`, opacity: 1 },
        { transform: `translate(calc(-50% + ${dx * 0.7}px), calc(-50% + ${dy * 0.7}px)) rotate(${rot}deg) scale(1.15, 0.9)`, opacity: 1, offset: 0.6 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 26}px)) rotate(${rot + 40}deg) scale(0.7)`, opacity: 0 }
      ],
      { duration: 700 + Math.random() * 300, easing: 'cubic-bezier(.2,.7,.2,1)' }
    )
    anim.onfinish = () => el.remove()
  }
}

export { toneForHue }
