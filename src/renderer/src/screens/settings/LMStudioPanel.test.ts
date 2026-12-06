// Utilidades de presentación de modelos en LMStudioPanel (tamaño y metadatos localizados).
import { describe, expect, it } from 'vitest'
import type { LMStudioModel } from '@shared/agents'
import { fmtBytes, modelMeta } from './LMStudioPanel'

describe('LMStudioPanel helpers', () => {
  it('fmtBytes formatea kB, MB y GB', () => {
    expect(fmtBytes(512_000)).toBe('512 kB')
    expect(fmtBytes(42_500_000)).toBe('43 MB')
    expect(fmtBytes(4_750_000_000)).toBe('4.8 GB')
  })

  it('modelMeta combina parámetros, cuantización, tamaño, contexto y capacidades localizadas', () => {
    const full: LMStudioModel = {
      id: 'qwen3-8b',
      label: 'Qwen 3 8B',
      loaded: true,
      instanceIds: ['qwen3-8b'],
      type: 'vlm',
      isChat: true,
      parameters: '8B',
      quantization: 'Q4_K_M',
      sizeBytes: 5_200_000_000,
      context: 32768,
      contextMax: 131072,
      tools: true,
      vision: true
    }
    expect(modelMeta(full, { tools: 'herramientas', vision: 'visión' })).toBe('8B · Q4_K_M · 5.2 GB · 33K · herramientas · visión')
    expect(modelMeta(full)).toBe('8B · Q4_K_M · 5.2 GB · 33K · tools · vision')

    const unloaded: LMStudioModel = {
      id: 'gemma-4b',
      label: 'Gemma 4B',
      loaded: false,
      instanceIds: [],
      type: 'llm',
      isChat: true,
      contextMax: 16384
    }
    expect(modelMeta(unloaded)).toBe('≤16K')
  })
})
