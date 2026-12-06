// Registro de pantallas: cada ruta carga su pantalla bajo demanda, pero se puede precargar (al quedar la app en reposo y
// justo antes de navegar), así la pantalla anterior se queda hasta que la nueva está lista y nunca se ve una página vacía.
import { use, type ComponentType } from 'react'
import type { Route, RouteName } from './router'
import { api } from '@renderer/lib/api'
import i18n, { loadNamespaces } from '@renderer/i18n'
import { prefetchCoursePack } from '@renderer/screens/course/data'

export interface ScreenEntry {
  /** La pantalla (suspende solo si su código aún no ha llegado). */
  Component: ComponentType
  /** Trae su código (una sola vez; si falla, se puede volver a intentar). */
  preload: () => Promise<void>
  loaded: () => boolean
}

function screen(factory: () => Promise<{ default: ComponentType }>, namespaces: readonly string[] = []): ScreenEntry {
  let mod: ComponentType | null = null
  let modPending: Promise<ComponentType> | null = null
  let nsPending: Promise<void> | null = null
  let nsPendingLang: string | null = null
  const ensureMod = (): Promise<ComponentType> =>
    (modPending ??= factory().then(
      (m) => {
        mod = m.default
        return m.default
      },
      (err: unknown) => {
        modPending = null
        throw err
      }
    ))
  const nsReady = () => namespaces.every((ns) => i18n.hasLoadedNamespace(ns))
  const ensureNs = (): Promise<void> => {
    if (!namespaces.length || nsReady()) return Promise.resolve()
    if (nsPending && nsPendingLang === i18n.language) return nsPending
    nsPendingLang = i18n.language
    const p = loadNamespaces(namespaces)
      .catch(() => undefined)
      .finally(() => {
        if (nsPending === p) nsPending = null
      })
    nsPending = p
    return p
  }
  const preload = (): Promise<void> => Promise.all([mod ? Promise.resolve(mod) : ensureMod(), ensureNs()]).then(() => undefined)
  function Screen() {
    // ya cargada: se pinta en el acto, sin pasar por Suspense (sin destello del indicador)
    if (!mod) use(ensureMod())
    if (namespaces.length && !nsReady()) use(ensureNs())
    const M = mod!
    return <M />
  }
  return { Component: Screen, preload, loaded: () => mod !== null && nsReady() }
}

export const SCREENS: Record<RouteName, ScreenEntry> = {
  home: screen(() => import('../screens/home'), ['home', 'course', 'calendar']),
  courses: screen(() => import('../screens/courses'), ['home', 'course', 'create']),
  course: screen(() => import('../screens/course'), ['course', 'study', 'documents', 'blocks', 'visual', 'run']),
  study: screen(() => import('../screens/study'), ['study', 'blocks', 'visual', 'chat', 'course', 'tools']),
  calendar: screen(() => import('../screens/calendar'), ['calendar', 'course']),
  chat: screen(() => import('../screens/chat'), ['chat', 'blocks', 'visual', 'study', 'course']),
  create: screen(() => import('../screens/create'), ['create', 'course', 'settings']),
  tools: screen(() => import('../screens/tools'), ['tools']),
  settings: screen(() => import('../screens/settings'), ['settings', 'inbox', 'updates']),
  documents: screen(() => import('../screens/documents'), ['documents', 'course', 'blocks', 'visual']),
  inbox: screen(() => import('../screens/inbox'), ['inbox', 'course', 'calendar', 'settings']),
  stats: screen(() => import('../screens/stats'), ['stats', 'course']),
  run: screen(() => import('../screens/run'), ['run', 'course']),
  gallery: screen(() => import('../screens/gallery'), ['blocks', 'visual', 'course']),
  'blocks-preview': screen(() => import('../blocks/preview/BlocksPreview'), ['blocks', 'visual']),
  'visual-preview': screen(() => import('../blocks/visual/preview/VisualPreview').then((m) => ({ default: () => <m.VisualPreview /> })), ['visual'])
}

/** Lo que una pantalla necesita para pintarse con contenido (no solo su código), con un tope: si tarda, se abre igual. */
const DATA: Partial<Record<RouteName, (r: Route) => Promise<unknown> | undefined>> = {
  course: (r) => (r.name === 'course' ? prefetchCoursePack(r.id) : undefined)
}

/** Espera máxima con la pantalla anterior a la vista mientras llegan los datos de la nueva. */
export const PREPARE_MAX_MS = 320

/** Prepara la pantalla de una ruta: su código (siempre) y sus datos (como mucho `PREPARE_MAX_MS`). */
export function prepareScreen(r: Route): Promise<void> | null {
  const entry = SCREENS[r.name]
  const data = DATA[r.name]?.(r)
  if (entry.loaded() && !data) return null
  const code = entry.preload()
  const capped = data ? Promise.race([data.then(() => undefined, () => undefined), new Promise<void>((ok) => setTimeout(ok, PREPARE_MAX_MS))]) : Promise.resolve()
  return Promise.all([code, capped]).then(() => undefined)
}

const IDLE_ORDER_LOCAL: RouteName[] = ['home', 'courses', 'course', 'chat', 'calendar', 'study', 'create', 'inbox', 'stats', 'documents', 'settings', 'tools', 'run']
// Desde un dispositivo (túnel Tailscale) precargamos solo las pantallas ligeras de entrada para no saturar la red al abrir.
const IDLE_ORDER_REMOTE: RouteName[] = ['home', 'courses', 'calendar']

/** Tras el primer pintado, en reposo, trae el código de las pantallas una a una (la primera visita ya no espera a la red). */
export function preloadScreensWhenIdle(): () => void {
  let cancelled = false
  const order = api.remote ? IDLE_ORDER_REMOTE : IDLE_ORDER_LOCAL
  const idle = (fn: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200))
  const next = (i: number) => {
    if (cancelled || i >= order.length) return
    idle(() => {
      if (cancelled) return
      void SCREENS[order[i]]
        .preload()
        .catch(() => undefined)
        .then(() => next(i + 1))
    })
  }
  const start = setTimeout(() => next(0), api.remote ? 1200 : 600)
  return () => {
    cancelled = true
    clearTimeout(start)
  }
}

// Empieza a traer la pantalla inicial (Hoy) en paralelo con el arranque de React para ahorrar un salto en el arranque.
if (typeof window !== 'undefined') void SCREENS.home.preload().catch(() => undefined)
