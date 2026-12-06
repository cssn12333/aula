// Indicador de carga: ocho toques de pincel en corro animados con CSS (sin setInterval ni acoplar los sprites de Pixel.tsx).
import { useAmbient } from './ambient'

function dabPath(cx: number, cy: number, r: number, seed: number): string {
  const pts: string[] = []
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2
    const h = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453
    const k = 1 + ((h - Math.floor(h)) - 0.5) * 0.28
    pts.push(`${(cx + Math.cos(a) * r * k).toFixed(2)} ${(cy + Math.sin(a) * r * k * 0.92).toFixed(2)}`)
  }
  return `M${pts.join('L')}Z`
}

const SPIN_DABS = Array.from({ length: 8 }, (_, i) => {
  const a = -Math.PI / 2 + (i / 8) * Math.PI * 2
  return dabPath(12 + Math.cos(a) * 7.6, 12 + Math.sin(a) * 7.6, 2.3 + (i % 2) * 0.25, i + 1)
})

/** Indicador de carga: ocho toques de pincel en corro que se encienden uno tras otro (puro CSS, sin re-renders). */
export function Spinner({ size = 14, className = '' }: { size?: number; className?: string }) {
  // indica que algo se está haciendo: gira también en reposo, pero no con la ventana sin ver
  const moving = useAmbient('activity')
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={`aula-spinner ${className}`.trim()} aria-label="…" role="img">
      {SPIN_DABS.map((d, i) => (
        <path
          key={i}
          d={d}
          fill="currentColor"
          className="aula-spinner-dab"
          style={{
            animationDelay: `${(-8 + i) * 0.11}s`,
            animationPlayState: moving ? 'running' : 'paused'
          }}
        />
      ))}
    </svg>
  )
}
