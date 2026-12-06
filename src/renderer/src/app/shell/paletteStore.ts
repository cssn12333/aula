// Estado ligero de la paleta de comandos (⌘K): separado de `cmdk` para no cargarla hasta abrir la paleta.
import type { ReactNode } from 'react'
import { create } from 'zustand'
import type { PaletteGroup } from './paletteOrder'

export interface PaletteCommand {
  id: string
  group: PaletteGroup
  label: string
  keywords?: string[]
  icon?: ReactNode
  hint?: string
  run: () => void
}

type Provider = () => PaletteCommand[]

interface PaletteState {
  isOpen: boolean
  query: string
  providers: Map<string, Provider>
  open: () => void
  close: () => void
  setQuery: (q: string) => void
}

export const usePalette = create<PaletteState>((set) => ({
  isOpen: false,
  query: '',
  providers: new Map(),
  open: () => set({ isOpen: true, query: '' }),
  close: () => set({ isOpen: false }),
  setQuery: (q) => set({ query: q })
}))

/** Las pantallas y herramientas registran sus comandos aquí (devuelve la función para quitarlos). */
export function registerCommands(id: string, provider: Provider): () => void {
  const map = new Map(usePalette.getState().providers)
  map.set(id, provider)
  usePalette.setState({ providers: map })
  return () => {
    const m = new Map(usePalette.getState().providers)
    m.delete(id)
    usePalette.setState({ providers: m })
  }
}
