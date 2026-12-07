import { describe, expect, it } from 'vitest'
import {
  formatModelPretty,
  formatModelShort,
  formatTokenCount,
  parseProviderModel,
  resolveCourseColophon,
  resolvePackModel,
  summarizePrettyModels
} from './modelBadge'
import type { GenerationRecord } from './pack'

describe('modelBadge & ModelColophon helpers', () => {
  it('splits Provider · model cleanly', () => {
    expect(parseProviderModel('ChatGPT (Codex) · gpt-6.2-astra')).toEqual({
      provider: 'ChatGPT (Codex)',
      model: 'gpt-6.2-astra'
    })
    expect(parseProviderModel('claude-sonnet-4-6')).toEqual({
      provider: '',
      model: 'claude-sonnet-4-6'
    })
  })

  it('formats model names nicely across families', () => {
    expect(formatModelPretty('gpt-6.2-astra', 'ChatGPT (Codex)')).toBe('GPT-6.2 Astra')
    expect(formatModelPretty('gpt-6.2-sol', 'ChatGPT (Codex)')).toBe('GPT-6.2 Sol')
    expect(formatModelPretty('anthropic/claude-sonnet-4-6')).toBe('Claude Sonnet 4.6')
    expect(formatModelPretty('google/gemini-2.5-pro')).toBe('Gemini 2.5 Pro')
    expect(formatModelPretty('deepseek/deepseek-r1')).toBe('DeepSeek R1')
    expect(formatModelPretty('qwen/qwen3-coder')).toBe('Qwen3-coder')
    expect(formatModelPretty('default', 'Claude (CLI)')).toBe('Claude (CLI)')
    expect(formatModelShort('openai/gpt-6.2-astra + openai/gpt-6.2-sol')).toBe('gpt-6.2-astra + gpt-6.2-sol')
  })

  it('summarizes shared prefixes for hybrid collaborations', () => {
    expect(summarizePrettyModels(['GPT-6.2 Astra'])).toBe('GPT-6.2 Astra')
    expect(summarizePrettyModels(['GPT-6.2 Astra', 'GPT-6.2 Sol'])).toBe('GPT-6.2 Astra + Sol')
    expect(summarizePrettyModels(['Claude Opus 4.6', 'Gemini 2.5 Flash'])).toBe('Claude Opus 4.6 + Gemini 2.5 Flash')
    expect(summarizePrettyModels(['GPT-6.2 Astra', 'GPT-6.2 Sol', 'Claude Sonnet 4.6'])).toBe('GPT-6.2 Astra + GPT-6.2 Sol +1')
  })

  it('formats large token counts compactly', () => {
    expect(formatTokenCount(0)).toBe('0')
    expect(formatTokenCount(950)).toBe('950')
    expect(formatTokenCount(1000)).toBe('1K')
    expect(formatTokenCount(1520)).toBe('1.5K')
    expect(formatTokenCount(137878)).toBe('138K')
    expect(formatTokenCount(13651383)).toBe('13.7M')
  })

  it('resolves legacy hybrid run metadata (e.g. ED course) into grouped colophon', () => {
    const colophon = resolveCourseColophon([], {
      runId: 'run-20261128-164612-dq1',
      date: '2026-11-28T08:52:40Z',
      startedAt: '2026-11-28T08:46:12Z',
      finishedAt: '2026-11-28T08:52:40Z',
      depth: 'standard',
      status: 'done',
      providerNames: {
        gatherer: 'ChatGPT (Codex) · gpt-6.2-sol',
        reader: 'ChatGPT (Codex) · gpt-6.2-sol',
        planner: 'ChatGPT (Codex) · gpt-6.2-astra',
        author: 'ChatGPT (Codex) · gpt-6.2-astra',
        crossCutting: 'ChatGPT (Codex) · gpt-6.2-astra',
        verifier: 'ChatGPT (Codex) · gpt-6.2-astra'
      },
      promptTokens: 13651383,
      completionTokens: 137878,
      cachedTokens: 12467968,
      reasoningTokens: 155,
      verified: 113,
      fixed: 0,
      flagged: 0
    })

    expect(colophon).toBeDefined()
    expect(colophon?.hybrid).toBe(true)
    expect(colophon?.label).toBe('GPT-6.2 Astra + Sol')
    expect(colophon?.models).toEqual(['GPT-6.2 Astra', 'GPT-6.2 Sol'])
    expect(colophon?.groups).toHaveLength(2)
    expect(colophon?.groups[0]).toMatchObject({
      label: 'GPT-6.2 Sol',
      rawModel: 'gpt-6.2-sol',
      provider: 'ChatGPT (Codex)',
      roles: ['gatherer', 'reader']
    })
    expect(colophon?.groups[1]).toMatchObject({
      label: 'GPT-6.2 Astra',
      rawModel: 'gpt-6.2-astra',
      provider: 'ChatGPT (Codex)',
      roles: ['planner', 'author', 'crossCutting', 'verifier']
    })
    expect(colophon?.durationSec).toBe(388)
    expect(colophon?.verified).toBe(113)
    expect(colophon?.cachedTokens).toBe(12467968)
  })

  it('keeps roles and token counts with their own recorded run', () => {
    const record: GenerationRecord = {
      id: 'first', date: '2026-11-28T09:00:00Z', provider: 'LM Studio', model: 'alpha',
      summary: '', promptTokens: 12, completionTokens: 3, status: 'done'
    }
    const legacy = { runId: 'second', providerNames: { author: 'Ollama · beta' }, cachedTokens: 500 }
    const result = resolveCourseColophon([record], legacy)
    expect(result?.runId).toBe('first')
    expect(result?.groups[0]?.rawModel).toBe('alpha')
    expect(result?.cachedTokens).toBeUndefined()
    expect(resolveCourseColophon([record], { ...legacy, runId: 'first' })?.cachedTokens).toBe(500)
  })

  it('resolves Pack.generation records with roles & telemetry, and falls back for resolvePackModel', () => {
    const gen: GenerationRecord[] = [
      {
        id: 'run-1',
        date: '2026-11-28T09:00:00Z',
        provider: 'ChatGPT (Codex)',
        model: 'gpt-6.2-astra',
        summary: 'Create course',
        promptTokens: 500000,
        completionTokens: 12000,
        status: 'done',
        roles: {
          planner: 'ChatGPT (Codex) · gpt-6.2-astra',
          author: 'ChatGPT (Codex) · gpt-6.2-astra'
        },
        depth: 'deep',
        cachedTokens: 320000,
        durationSec: 215,
        verified: 42
      }
    ]
    const colophon = resolveCourseColophon(gen)
    expect(colophon).toMatchObject({
      runId: 'run-1',
      label: 'GPT-6.2 Astra',
      hybrid: false,
      models: ['GPT-6.2 Astra'],
      depth: 'deep',
      durationSec: 215,
      verified: 42
    })

    const summary = resolvePackModel(gen)
    expect(summary).toMatchObject({
      label: 'GPT-6.2 Astra',
      hybrid: false,
      models: ['GPT-6.2 Astra']
    })
  })
})
