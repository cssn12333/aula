// Estado ligero de herramientas fijadas (flotantes): permite que App no importe el catálogo hasta que haya alguna fijada.
import { create } from 'zustand'

interface PinnedState {
  pinned: string[]
  pin: (id: string) => void
  unpin: (id: string) => void
}

const load = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem('aula.tools.pinned') ?? '[]') as string[]
  } catch {
    return []
  }
}

export const usePinnedTools = create<PinnedState>((set, get) => ({
  pinned: load(),
  pin: (id) => {
    const next = [...get().pinned.filter((x) => x !== id), id].slice(-3)
    try { localStorage.setItem('aula.tools.pinned', JSON.stringify(next)) } catch { /* cuota */ }
    set({ pinned: next })
  },
  unpin: (id) => {
    const next = get().pinned.filter((x) => x !== id)
    try { localStorage.setItem('aula.tools.pinned', JSON.stringify(next)) } catch { /* cuota */ }
    set({ pinned: next })
  }
}))
