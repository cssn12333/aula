// Model provenance & clickable course build colophon helpers (pure & isomorphic).
import type { GenerationRecord } from './pack'

export interface RoleModelGroup {
  roles: string[]
  /** Formatted display model name (e.g. `GPT-6.2 Astra`). */
  label: string
  /** Raw model id without provider wrapper (e.g. `gpt-6.2-astra`). */
  rawModel: string
  provider: string
  detail: string
}

export interface ModelColophon {
  /** Compact badge text (e.g. `GPT-6.2 Astra` or `GPT-6.2 Astra + Sol`). */
  label: string
  /** Full provider/model summary for native titles & accessibility. */
  detail: string
  hybrid: boolean
  /** Ordered unique formatted display model names (used for library filtering). */
  models: string[]
  groups: RoleModelGroup[]
  runId?: string
  date?: string
  depth?: string
  durationSec?: number
  promptTokens?: number
  completionTokens?: number
  cachedTokens?: number
  reasoningTokens?: number
  verified?: number
  fixed?: number
  flagged?: number
  status?: string
}

export interface ColophonRunFallback {
  runId?: string
  date?: string
  startedAt?: string
  finishedAt?: string
  depth?: string
  status?: string
  providerNames?: Readonly<Record<string, string>>
  promptTokens?: number
  completionTokens?: number
  cachedTokens?: number
  reasoningTokens?: number
  durationSec?: number
  verified?: number
  fixed?: number
  flagged?: number
}

export interface ModelProvenance {
  label: string
  detail: string
  provider?: string
  model?: string
  models?: string[]
  hybrid?: boolean
}

const GENERIC_MODEL_NAMES = new Set([
  'default',
  'auto',
  'default model',
  'modelo predeterminado',
  'predeterminado',
  '默认模型',
])

const SUMMARY_ROLE_ORDER = ['author', 'planner', 'extender', 'verifier', 'crossCutting', 'reader', 'gatherer', 'adjudicator'] as const
const CHRONO_ROLE_ORDER = ['gatherer', 'reader', 'planner', 'author', 'crossCutting', 'verifier', 'adjudicator', 'extender'] as const

const isGenericModel = (value: string): boolean => {
  const normalized = value.trim().toLowerCase()
  return !normalized || GENERIC_MODEL_NAMES.has(normalized)
}

/** Split `"Provider · model"` into `{ provider, model }`. */
export function parseProviderModel(raw: string): { provider: string; model: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { provider: '', model: '' }
  const sep = trimmed.indexOf(' · ')
  if (sep < 0) return { provider: '', model: trimmed }
  return {
    provider: trimmed.slice(0, sep).trim(),
    model: trimmed.slice(sep + 3).trim(),
  }
}

function stripNamespace(model: string): string {
  const trimmed = model.trim()
  const slash = trimmed.lastIndexOf('/')
  return slash >= 0 && slash < trimmed.length - 1 ? trimmed.slice(slash + 1).trim() : trimmed
}

function capitalizeWord(word: string): string {
  if (!word) return word
  if (/^(pro|max|mini|nano|flash|lite|plus|turbo|ultra|astra|sol|opus|sonnet|haiku|preview|chat|reasoner|codex|think|fast|instant|air)$/i.test(word)) {
    return word[0].toUpperCase() + word.slice(1).toLowerCase()
  }
  if (/^[rv]\d+(?:\.\d+)?$/i.test(word)) return word.toUpperCase()
  return word[0].toUpperCase() + word.slice(1)
}

function formatSinglePretty(model: string, provider?: string): string {
  const trimmed = model.trim()
  if (isGenericModel(trimmed)) return (provider ?? '').trim()

  const bare = stripNamespace(trimmed).replace(/-\d{8}$/, '')
  if (isGenericModel(bare)) return (provider ?? '').trim()

  const gptMatch = bare.match(/^gpt-([0-9]+(?:\.[0-9]+)?[a-z]?)(?:-(.+))?$/i)
  if (gptMatch) {
    const tail = gptMatch[2]
      ? ' ' + gptMatch[2].split('-').filter(Boolean).map(capitalizeWord).join(' ')
      : ''
    return `GPT-${gptMatch[1]}${tail}`
  }

  const oMatch = bare.match(/^(o\d+)(?:-(.+))?$/i)
  if (oMatch) {
    const tail = oMatch[2]
      ? ' ' + oMatch[2].split('-').filter(Boolean).map(capitalizeWord).join(' ')
      : ''
    return `${oMatch[1].toLowerCase()}${tail}`
  }

  const claudeNew = bare.match(/^claude-(opus|sonnet|haiku)-(\d+)(?:[.-](\d+))?(?:-(.+))?$/i)
  if (claudeNew) {
    const ver = claudeNew[3] ? `${claudeNew[2]}.${claudeNew[3]}` : claudeNew[2]
    const extra = claudeNew[4] ? ' ' + claudeNew[4].split('-').filter(Boolean).map(capitalizeWord).join(' ') : ''
    return `Claude ${capitalizeWord(claudeNew[1])} ${ver}${extra}`
  }

  const claudeOld = bare.match(/^claude-(\d+)(?:[.-](\d+))?-(opus|sonnet|haiku)(?:-(.+))?$/i)
  if (claudeOld) {
    const ver = claudeOld[2] ? `${claudeOld[1]}.${claudeOld[2]}` : claudeOld[1]
    const extra = claudeOld[4] ? ' ' + claudeOld[4].split('-').filter(Boolean).map(capitalizeWord).join(' ') : ''
    return `Claude ${capitalizeWord(claudeOld[3])} ${ver}${extra}`
  }

  const geminiMatch = bare.match(/^gemini-([0-9]+(?:\.[0-9]+)?)(?:-(.+))?$/i)
  if (geminiMatch) {
    const tail = geminiMatch[2]
      ? ' ' + geminiMatch[2].split('-').filter(Boolean).map(capitalizeWord).join(' ')
      : ''
    return `Gemini ${geminiMatch[1]}${tail}`
  }

  const deepseekMatch = bare.match(/^deepseek-(.+)$/i)
  if (deepseekMatch) {
    const tail = deepseekMatch[1].split('-').filter(Boolean).map(capitalizeWord).join(' ')
    return `DeepSeek ${tail}`
  }

  const grokMatch = bare.match(/^grok-(.+)$/i)
  if (grokMatch) {
    const tail = grokMatch[1].split('-').filter(Boolean).map(capitalizeWord).join(' ')
    return `Grok ${tail}`
  }

  const mistralMatch = bare.match(/^(mistral|magistral|codestral|devstral|ministral)-(.+)$/i)
  if (mistralMatch) {
    const head = mistralMatch[1][0].toUpperCase() + mistralMatch[1].slice(1).toLowerCase()
    const tail = mistralMatch[2].split('-').filter(Boolean).map(capitalizeWord).join(' ')
    return `${head} ${tail}`
  }

  if (/^qwen/i.test(bare)) return bare.replace(/^qwen/i, 'Qwen')
  if (/^glm/i.test(bare)) return bare.toUpperCase()
  if (/^kimi/i.test(bare)) return bare.replace(/^kimi/i, 'Kimi')
  return bare
}

/** Combine 1..N formatted display names concisely (e.g. `GPT-6.2 Astra + Sol`). */
export function summarizePrettyModels(models: readonly string[]): string {
  if (models.length === 0) return ''
  if (models.length === 1) return models[0]
  if (models.length === 2) {
    const w1 = models[0].split(/\s+/).filter(Boolean)
    const w2 = models[1].split(/\s+/).filter(Boolean)
    let common = 0
    while (common < w1.length && common < w2.length && w1[common] === w2[common]) common++
    if (common >= 1 && common < w1.length && common < w2.length) {
      const prefix = w1.slice(0, common).join(' ')
      const s1 = w1.slice(common).join(' ')
      const s2 = w2.slice(common).join(' ')
      if (s1 && s2) return `${prefix} ${s1} + ${s2}`
    }
    return `${models[0]} + ${models[1]}`
  }
  return `${models[0]} + ${models[1]} +${models.length - 2}`
}

/** Short human-readable model label (strips provider prefixes and formats known families). */
export function formatModelPretty(model: string, provider?: string): string {
  const raw = model.trim()
  if (!raw || isGenericModel(raw)) return (provider ?? '').trim()
  if (raw.includes(' + ')) {
    const parts: string[] = []
    const seen = new Set<string>()
    for (const seg of raw.split(' + ')) {
      const formatted = formatSinglePretty(seg, provider)
      if (formatted && !seen.has(formatted)) {
        seen.add(formatted)
        parts.push(formatted)
      }
    }
    return summarizePrettyModels(parts)
  }
  return formatSinglePretty(raw, provider)
}

/** Raw stripped model slug (preserving lowercase ids for tests / logo matching). */
export function formatModelShort(model: string, provider?: string): string {
  const raw = model.trim()
  if (!raw || isGenericModel(raw)) return (provider ?? '').trim()
  if (raw.includes(' + ')) {
    const parts: string[] = []
    const seen = new Set<string>()
    for (const seg of raw.split(' + ')) {
      const bare = stripNamespace(seg)
      const val = isGenericModel(bare) ? (provider ?? '').trim() : bare
      if (val && !seen.has(val)) {
        seen.add(val)
        parts.push(val)
      }
    }
    if (parts.length <= 2) return parts.join(' + ')
    return `${parts[0]} + ${parts[1]} +${parts.length - 2}`
  }
  const bare = stripNamespace(raw)
  return isGenericModel(bare) ? (provider ?? '').trim() : bare
}

function buildDetail(provider: string, model: string): string {
  const p = provider.trim()
  const m = isGenericModel(model) ? '' : model.trim()
  if (p && m) return p.includes(m) ? p : `${p} · ${m}`
  return m || p
}

function orderedEntriesBy(
  providers: Readonly<Record<string, string>>,
  order: readonly string[],
): Array<{ role: string; raw: string }> {
  const out: Array<{ role: string; raw: string }> = []
  const visited = new Set<string>()
  for (const role of order) {
    if (Object.prototype.hasOwnProperty.call(providers, role)) {
      visited.add(role)
      const val = providers[role]
      if (typeof val === 'string' && val.trim()) out.push({ role, raw: val.trim() })
    }
  }
  for (const [role, val] of Object.entries(providers)) {
    if (visited.has(role)) continue
    if (typeof val === 'string' && val.trim()) out.push({ role, raw: val.trim() })
  }
  return out
}

function buildGroupsFromRoles(rolesMap: Readonly<Record<string, string>>): {
  groups: RoleModelGroup[]
  orderedModels: string[]
  details: string[]
  primaryProvider: string
  primaryModel: string
} {
  const chrono = orderedEntriesBy(rolesMap, CHRONO_ROLE_ORDER)
  const priority = orderedEntriesBy(rolesMap, SUMMARY_ROLE_ORDER)
  const groupByKey = new Map<string, RoleModelGroup>()
  const groups: RoleModelGroup[] = []

  for (const { role, raw } of chrono) {
    const parsed = parseProviderModel(raw)
    const label = formatSinglePretty(parsed.model, parsed.provider)
    if (!label) continue
    const detail = buildDetail(parsed.provider, parsed.model) || raw
    const rawModel = isGenericModel(parsed.model) ? '' : stripNamespace(parsed.model)
    const key = `${parsed.provider}::${parsed.model}`
    const existing = groupByKey.get(key)
    if (existing) {
      if (!existing.roles.includes(role)) existing.roles.push(role)
    } else {
      const g: RoleModelGroup = { roles: [role], label, rawModel, provider: parsed.provider, detail }
      groupByKey.set(key, g)
      groups.push(g)
    }
  }

  const orderedModels: string[] = []
  const seenModel = new Set<string>()
  const details: string[] = []
  const seenDetail = new Set<string>()
  let primaryProvider = ''
  let primaryModel = ''

  for (const { raw } of priority) {
    const parsed = parseProviderModel(raw)
    const pretty = formatSinglePretty(parsed.model, parsed.provider)
    if (!pretty) continue
    if (!primaryProvider && parsed.provider) primaryProvider = parsed.provider
    if (!primaryModel && !isGenericModel(parsed.model)) primaryModel = parsed.model
    if (!seenModel.has(pretty)) {
      seenModel.add(pretty)
      orderedModels.push(pretty)
    }
    const d = buildDetail(parsed.provider, parsed.model) || raw
    if (!seenDetail.has(d)) {
      seenDetail.add(d)
      details.push(d)
    }
  }

  return { groups, orderedModels, details, primaryProvider, primaryModel }
}

/** Compact token formatting (e.g. `13651383` -> `13.7M`, `137878` -> `138K`). */
export function formatTokenCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 10_000) return `${Math.round(n / 1000)}K`
  if (n >= 1_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return String(Math.round(n))
}

function durationFromFallback(fb?: ColophonRunFallback): number | undefined {
  if (!fb) return undefined
  if (fb.durationSec !== undefined && fb.durationSec >= 0) return fb.durationSec
  if (fb.startedAt && fb.finishedAt) {
    const a = Date.parse(fb.startedAt)
    const b = Date.parse(fb.finishedAt)
    if (Number.isFinite(a) && Number.isFinite(b) && b >= a) return Math.round((b - a) / 1000)
  }
  return undefined
}

function pickLatestRecord(generation: readonly GenerationRecord[] | undefined): GenerationRecord | undefined {
  if (!generation || generation.length === 0) return undefined
  const valid = generation.filter((r) => !isGenericModel(r.model) || !!r.provider.trim() || !!(r.roles && Object.keys(r.roles).length))
  if (valid.length === 0) return undefined
  for (let i = valid.length - 1; i >= 0; i--) {
    if (valid[i].status === 'done') return valid[i]
  }
  return valid[valid.length - 1]
}

/**
 * Resolve full clickable colophon provenance for a course (from `pack.generation`,
 * merged with or falling back to legacy `runs/*.json` metadata).
 */
export function resolveCourseColophon(
  generation: readonly GenerationRecord[] | undefined,
  fallbackRun?: ColophonRunFallback,
): ModelColophon | undefined {
  const chosen = pickLatestRecord(generation)
  // Un registro antiguo y la última ejecución pueden ser de modelos distintos.
  if (chosen && chosen.id !== fallbackRun?.runId) fallbackRun = undefined
  const rolesMap = chosen?.roles && Object.keys(chosen.roles).length > 0
    ? chosen.roles
    : fallbackRun?.providerNames && Object.keys(fallbackRun.providerNames).length > 0
      ? fallbackRun.providerNames
      : undefined

  let label = ''
  let detail = ''
  let models: string[] = []
  let groups: RoleModelGroup[] = []

  if (rolesMap) {
    const built = buildGroupsFromRoles(rolesMap)
    groups = built.groups
    models = built.orderedModels
    label = summarizePrettyModels(models)
    detail = built.details.join(', ') || label
  } else if (chosen) {
    const rawModels = chosen.model.includes(' + ') ? chosen.model.split(' + ') : [chosen.model]
    const providers = chosen.provider.includes(' + ') ? chosen.provider.split(' + ') : [chosen.provider]
    for (let i = 0; i < Math.max(rawModels.length, providers.length); i++) {
      const m = (rawModels[i] ?? '').trim()
      const p = (providers[i] ?? providers[0] ?? '').trim()
      const pretty = formatSinglePretty(m, p)
      if (pretty && !models.includes(pretty)) models.push(pretty)
    }
    label = formatModelPretty(chosen.model, chosen.provider)
    detail = buildDetail(chosen.provider, chosen.model) || label
    if (label) {
      groups = [{
        roles: ['author'],
        label,
        rawModel: isGenericModel(chosen.model) ? '' : stripNamespace(chosen.model),
        provider: chosen.provider.trim(),
        detail,
      }]
    }
  }

  if (!label) return undefined

  const colophon: ModelColophon = {
    label,
    detail: detail || label,
    hybrid: models.length > 1,
    models,
    groups,
  }

  const runId = chosen?.id || fallbackRun?.runId
  const date = chosen?.date || fallbackRun?.finishedAt || fallbackRun?.date
  const depth = chosen?.depth || fallbackRun?.depth
  const status = chosen?.status || fallbackRun?.status
  const durationSec = chosen?.durationSec ?? durationFromFallback(fallbackRun)
  const promptTokens = chosen?.promptTokens ?? fallbackRun?.promptTokens
  const completionTokens = chosen?.completionTokens ?? fallbackRun?.completionTokens
  const cachedTokens = chosen?.cachedTokens ?? fallbackRun?.cachedTokens
  const reasoningTokens = chosen?.reasoningTokens ?? fallbackRun?.reasoningTokens
  const verified = chosen?.verified ?? fallbackRun?.verified
  const fixed = chosen?.fixed ?? fallbackRun?.fixed
  const flagged = chosen?.flagged ?? fallbackRun?.flagged

  if (runId) colophon.runId = runId
  if (date) colophon.date = date
  if (depth) colophon.depth = depth
  if (status) colophon.status = status
  if (durationSec !== undefined && durationSec > 0) colophon.durationSec = durationSec
  if (promptTokens !== undefined && promptTokens > 0) colophon.promptTokens = promptTokens
  if (completionTokens !== undefined && completionTokens > 0) colophon.completionTokens = completionTokens
  if (cachedTokens !== undefined && cachedTokens > 0) colophon.cachedTokens = cachedTokens
  if (reasoningTokens !== undefined && reasoningTokens > 0) colophon.reasoningTokens = reasoningTokens
  if (verified !== undefined && verified > 0) colophon.verified = verified
  if (fixed !== undefined && fixed > 0) colophon.fixed = fixed
  if (flagged !== undefined && flagged > 0) colophon.flagged = flagged

  return colophon
}

/** Concise provenance summary for cards, summaries, and backwards-compatible helpers. */
export function resolvePackModel(
  generation: readonly GenerationRecord[] | undefined,
  fallbackProviders?: Readonly<Record<string, string>>,
): ModelProvenance | undefined {
  const chosen = pickLatestRecord(generation)
  if (chosen) {
    const colophon = resolveCourseColophon([chosen])
    if (colophon) {
      const out: ModelProvenance = {
        label: colophon.label,
        detail: colophon.detail,
        models: colophon.models,
        hybrid: colophon.hybrid,
      }
      if (chosen.provider.trim()) out.provider = chosen.provider.trim()
      if (!isGenericModel(chosen.model)) out.model = chosen.model.trim()
      return out
    }
  }

  if (fallbackProviders && Object.keys(fallbackProviders).length > 0) {
    const built = buildGroupsFromRoles(fallbackProviders)
    const label = summarizePrettyModels(built.orderedModels)
    if (label) {
      const out: ModelProvenance = {
        label,
        detail: built.details.join(', ') || label,
        models: built.orderedModels,
        hybrid: built.orderedModels.length > 1,
      }
      if (built.primaryProvider) out.provider = built.primaryProvider
      if (built.primaryModel) out.model = built.primaryModel
      return out
    }
  }

  return undefined
}
