// Pruebas de `useRpc` en Node: caché SWR, eventos con debounce, reconexión remota y conservación de datos ante error.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Pequeño ejecutor determinista de hooks de React en Node (sin jsdom).
const reactHarness = vi.hoisted(() => {
  interface EffectSlot {
    deps?: unknown[]
    cleanup?: () => void
    fn: () => void | (() => void)
  }
  const state = {
    slots: [] as unknown[],
    effects: [] as EffectSlot[],
    cursor: 0,
    effectCursor: 0,
    pendingEffects: [] as EffectSlot[],
    renderCount: 0,
    reset() {
      this.slots = []
      this.effects = []
      this.cursor = 0
      this.effectCursor = 0
      this.pendingEffects = []
      this.renderCount = 0
    },
    unmount() {
      for (const e of this.effects) e.cleanup?.()
      this.reset()
    },
    flushEffects() {
      const list = this.pendingEffects.splice(0)
      for (const e of list) {
        e.cleanup?.()
        const c = e.fn()
        e.cleanup = typeof c === 'function' ? c : undefined
      }
    }
  }
  const depsEqual = (a?: unknown[], b?: unknown[]): boolean =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])))

  return { state, depsEqual }
})

vi.mock('react', () => ({
  useState: <T,>(init: T | (() => T)) => {
    const idx = reactHarness.state.cursor++
    if (!(idx in reactHarness.state.slots)) {
      reactHarness.state.slots[idx] = typeof init === 'function' ? (init as () => T)() : init
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = reactHarness.state.slots[idx] as T
      reactHarness.state.slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
    }
    return [reactHarness.state.slots[idx], setState]
  },
  useRef: <T,>(init: T) => {
    const idx = reactHarness.state.cursor++
    if (!(idx in reactHarness.state.slots)) reactHarness.state.slots[idx] = { current: init }
    return reactHarness.state.slots[idx]
  },
  useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: unknown[]) => {
    const idx = reactHarness.state.cursor++
    const prev = reactHarness.state.slots[idx] as { fn: T; deps?: unknown[] } | undefined
    if (prev && reactHarness.depsEqual(prev.deps, deps)) return prev.fn
    reactHarness.state.slots[idx] = { fn, deps }
    return fn
  },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
    const idx = reactHarness.state.effectCursor++
    const prev = reactHarness.state.effects[idx]
    if (!prev || !reactHarness.depsEqual(prev.deps, deps)) {
      const slot = prev ?? { fn }
      slot.fn = fn
      slot.deps = deps
      reactHarness.state.effects[idx] = slot
      reactHarness.state.pendingEffects.push(slot)
    }
  }
}))

import { clearRpcCache, useRpc } from './useRpc'

type Listener = (payload: unknown) => void

describe('useRpc', () => {
  const g = globalThis as unknown as { window?: unknown }
  const hadWindow = 'window' in g
  const prevWindow = g.window
  let listeners: Map<string, Set<Listener>>

  function installBridge(opts: { remote?: boolean; invoke: (method: string, args?: unknown) => Promise<unknown> }) {
    listeners = new Map()
    const invoke = vi.fn(opts.invoke)
    const on = vi.fn((ev: string, fn: Listener) => {
      let set = listeners.get(ev)
      if (!set) {
        set = new Set()
        listeners.set(ev, set)
      }
      set.add(fn)
      return () => set!.delete(fn)
    })
    g.window = { aula: { invoke, on, platform: opts.remote ? 'ios' : 'darwin', remote: Boolean(opts.remote) } }
    return { invoke, on, emit: (ev: string, payload?: unknown) => listeners.get(ev)?.forEach((fn) => fn(payload)) }
  }

  function renderHook<T>(fn: () => T): T {
    reactHarness.state.cursor = 0
    reactHarness.state.effectCursor = 0
    reactHarness.state.renderCount++
    const out = fn()
    reactHarness.state.flushEffects()
    return out
  }

  beforeEach(() => {
    vi.useFakeTimers()
    clearRpcCache()
    reactHarness.state.reset()
  })

  afterEach(() => {
    reactHarness.state.unmount()
    clearRpcCache()
    vi.useRealTimers()
    if (hadWindow) g.window = prevWindow
    else delete g.window
  })

  it('carga datos, los guarda en caché SWR y no pisa los datos existentes si falla una recarga', async () => {
    let fail = false
    const bridge = installBridge({
      invoke: async () => (fail ? { ok: false, error: { message: 'sin conexión', code: 'offline' } } : { ok: true, value: [{ id: 'c1' }] })
    })

    const first = renderHook(() => useRpc('courses.list', undefined))
    expect(first.loading).toBe(true)
    await vi.runAllTicks()
    await Promise.resolve()
    await Promise.resolve()

    const loaded = renderHook(() => useRpc('courses.list', undefined))
    expect(loaded.loading).toBe(false)
    expect(loaded.data).toEqual([{ id: 'c1' }])
    expect(loaded.error).toBeNull()
    expect(bridge.invoke).toHaveBeenCalledTimes(1)

    // Un fallo transitorio informa `error` pero conserva `data`
    fail = true
    await loaded.reload()
    const afterFail = renderHook(() => useRpc('courses.list', undefined))
    expect(afterFail.data).toEqual([{ id: 'c1' }])
    expect(afterFail.error?.message).toBe('sin conexión')

    // Nuevo montaje arranca desde la caché SWR sin estado loading
    reactHarness.state.unmount()
    fail = false
    const remount = renderHook(() => useRpc('courses.list', undefined))
    expect(remount.loading).toBe(false)
    expect(remount.data).toEqual([{ id: 'c1' }])
  })

  it('se refresca tras eventos filtrados con debounce y también ante remote.reconnected en clientes remotos', async () => {
    let count = 0
    const bridge = installBridge({
      remote: true,
      invoke: async () => ({ ok: true, value: ++count })
    })

    renderHook(() =>
      useRpc('courses.list', undefined, {
        events: ['calendar.changed'],
        filter: (p) => (p as { keep?: boolean } | undefined)?.keep === true
      })
    )
    await Promise.resolve()
    await Promise.resolve()
    expect(bridge.invoke).toHaveBeenCalledTimes(1)

    // Evento filtrado → no dispara recarga
    bridge.emit('calendar.changed', { keep: false })
    await vi.advanceTimersByTimeAsync(200)
    expect(bridge.invoke).toHaveBeenCalledTimes(1)

    // Dos eventos rápidos que pasan el filtro → una sola recarga con debounce (120 ms)
    bridge.emit('calendar.changed', { keep: true })
    bridge.emit('calendar.changed', { keep: true })
    await vi.advanceTimersByTimeAsync(150)
    expect(bridge.invoke).toHaveBeenCalledTimes(2)

    // Reconexión del flujo SSE remoto → vuelve a sincronizar
    bridge.emit('remote.reconnected')
    await vi.advanceTimersByTimeAsync(150)
    expect(bridge.invoke).toHaveBeenCalledTimes(3)
  })

  it('no invoca cuando skip es true', async () => {
    const bridge = installBridge({ invoke: async () => ({ ok: true, value: 'ok' }) })
    const res = renderHook(() => useRpc('courses.list', undefined, { skip: true }))
    await vi.advanceTimersByTimeAsync(50)
    expect(res.loading).toBe(false)
    expect(bridge.invoke).not.toHaveBeenCalled()
  })
})
