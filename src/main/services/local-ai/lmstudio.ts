// Control completo de LM Studio en este ordenador (bucle local 127.0.0.1): estado, modelos instalados y cargados,
// carga/descarga en memoria con configuración avanzada o perfiles, puerto personalizado, control del servidor por CLI (`lms`),
// búsqueda de modelos compatibles (catálogo de Aula + Hugging Face GGUF/MLX) y descarga con seguimiento de progreso.
import { tmpdir } from 'node:os'
import type { InstalledLocalApp } from '@shared/agents'
import type {
  LMStudioDownloadJob,
  LMStudioLoadArgs,
  LMStudioLoadConfig,
  LMStudioLoadPreset,
  LMStudioLoadResult,
  LMStudioModel,
  LMStudioSearchResult,
  LMStudioServerActionArgs,
  LMStudioStatus,
  LMStudioUnloadArgs
} from '@shared/agents/lmstudio'
import { aiKeyRef } from '@shared/settings/ai'
import { aiLocale, tr } from '@shared/ai/i18n'
import type { AppSettings } from '@shared/settings'
import { AulaError, invalidArgs } from '../errors'
import { log } from '../log'
import { getSettings, updateSettings } from '../settings'
import { secrets as defaultSecrets, type SecretStore } from '../secrets'
import { captureCommand, exitSucceeded, type CaptureOutput } from '../agents/child-process'
import { childEnvironment } from '../agents/locator'
import { invalidateAvailability } from '../ai/registry'
import { BUILTIN_CATALOG } from './catalog'
import type { FetchLike } from './downloader'
import { LoopbackError, LoopbackHTTP } from './loopback'
import { ENGINE_DEFAULT_PORTS, findInstalledLocalApps, parseByteCount } from './servers'

export const LMSTUDIO_MIN_PORT = 1024
export const LMSTUDIO_MAX_PORT = 65535
export const LMSTUDIO_LOAD_PRESETS: readonly LMStudioLoadPreset[] = ['low-memory', 'balanced', 'high-performance']
export const LMSTUDIO_QUANTIZATIONS: readonly string[] = ['Q2_K', 'Q3_K_M', 'Q4_K_M', 'Q5_K_M', 'Q6_K', 'Q8_0']

const MAX_MODELS = 128

type J = Record<string, unknown>

function isObj(v: unknown): v is J {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function at(v: unknown, ...keys: string[]): unknown {
  let cur = v
  for (const k of keys) {
    if (!isObj(cur)) return undefined
    cur = cur[k]
  }
  return cur
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}

function text(v: unknown, limit = 240): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, limit) : undefined
}

function positive(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined
}

function finiteNonNeg(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined
}

function flag(v: unknown): boolean | undefined {
  return typeof v === 'boolean' ? v : undefined
}

function compact<T extends object>(value: T): T {
  for (const key of Object.keys(value) as (keyof T)[]) if (value[key] === undefined) delete value[key]
  return value
}

// MARK: Validación

export function parseLMStudioPort(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < LMSTUDIO_MIN_PORT || raw > LMSTUDIO_MAX_PORT) {
    throw invalidArgs(tr(`El puerto debe ser un número entre ${LMSTUDIO_MIN_PORT} y ${LMSTUDIO_MAX_PORT}.`, `The port must be a number between ${LMSTUDIO_MIN_PORT} and ${LMSTUDIO_MAX_PORT}.`))
  }
  return raw
}

export function validateLMStudioModelKey(raw: unknown, field = 'model'): string {
  if (typeof raw !== 'string') throw invalidArgs(tr(`Falta «${field}».`, `Missing “${field}”.`))
  const s = raw.trim()
  if (!s || s.length > 240 || s.startsWith('-') || s.includes('..') || !/^[A-Za-z0-9._:/@+ -]+$/.test(s)) {
    throw invalidArgs(tr('Identificador de modelo no válido.', 'Invalid model identifier.'))
  }
  return s
}

export function validateLMStudioQuantization(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  if (typeof raw !== 'string') throw invalidArgs(tr('Cuantización no válida.', 'Invalid quantization.'))
  const s = raw.trim()
  if (!s || s.length > 32 || s.startsWith('-') || !/^[A-Za-z0-9._-]+$/.test(s)) {
    throw invalidArgs(tr('Cuantización no válida.', 'Invalid quantization.'))
  }
  return s
}

export function validateLMStudioJobId(raw: unknown): string {
  if (typeof raw !== 'string') throw invalidArgs(tr('Identificador de descarga no válido.', 'Invalid download job id.'))
  const s = raw.trim()
  if (!s || s.length > 120 || !/^[A-Za-z0-9._-]+$/.test(s)) {
    throw invalidArgs(tr('Identificador de descarga no válido.', 'Invalid download job id.'))
  }
  return s
}

export function loadPresetConfig(preset: LMStudioLoadPreset, maxContext?: number): LMStudioLoadConfig {
  const cap = (wanted: number) => (maxContext && maxContext >= 512 ? Math.min(wanted, maxContext) : wanted)
  switch (preset) {
    case 'low-memory':
      return { contextLength: cap(4096), flashAttention: true, offloadKVCacheToGpu: false, evalBatchSize: 256 }
    case 'balanced':
      return { contextLength: cap(16384), flashAttention: true, offloadKVCacheToGpu: true, evalBatchSize: 512 }
    case 'high-performance':
      return { contextLength: cap(32768), flashAttention: true, offloadKVCacheToGpu: true, evalBatchSize: 1024 }
  }
}

export function validateLMStudioLoadArgs(raw: unknown): LMStudioLoadArgs {
  if (!isObj(raw)) throw invalidArgs(tr('Argumentos de carga no válidos.', 'Invalid load arguments.'))
  const model = validateLMStudioModelKey(raw.model, 'model')
  const out: LMStudioLoadArgs = { model }
  if (raw.preset !== undefined && raw.preset !== null && raw.preset !== '') {
    if (typeof raw.preset !== 'string' || !LMSTUDIO_LOAD_PRESETS.includes(raw.preset as LMStudioLoadPreset)) {
      throw invalidArgs(tr('Perfil de carga no válido.', 'Invalid load preset.'))
    }
    out.preset = raw.preset as LMStudioLoadPreset
  }
  if (raw.contextLength !== undefined && raw.contextLength !== null) {
    if (typeof raw.contextLength !== 'number' || !Number.isInteger(raw.contextLength) || raw.contextLength < 512 || raw.contextLength > 1_048_576) {
      throw invalidArgs(tr('Longitud de contexto no válida (512–1 048 576).', 'Invalid context length (512–1,048,576).'))
    }
    out.contextLength = raw.contextLength
  }
  if (raw.flashAttention !== undefined && raw.flashAttention !== null) {
    if (typeof raw.flashAttention !== 'boolean') throw invalidArgs(tr('«flashAttention» no es válido.', 'Invalid “flashAttention”.'))
    out.flashAttention = raw.flashAttention
  }
  if (raw.offloadKVCacheToGpu !== undefined && raw.offloadKVCacheToGpu !== null) {
    if (typeof raw.offloadKVCacheToGpu !== 'boolean') throw invalidArgs(tr('«offloadKVCacheToGpu» no es válido.', 'Invalid “offloadKVCacheToGpu”.'))
    out.offloadKVCacheToGpu = raw.offloadKVCacheToGpu
  }
  if (raw.evalBatchSize !== undefined && raw.evalBatchSize !== null) {
    if (typeof raw.evalBatchSize !== 'number' || !Number.isInteger(raw.evalBatchSize) || raw.evalBatchSize < 32 || raw.evalBatchSize > 16_384) {
      throw invalidArgs(tr('Tamaño de lote no válido (32–16 384).', 'Invalid eval batch size (32–16,384).'))
    }
    out.evalBatchSize = raw.evalBatchSize
  }
  if (raw.numExperts !== undefined && raw.numExperts !== null) {
    if (typeof raw.numExperts !== 'number' || !Number.isInteger(raw.numExperts) || raw.numExperts < 1 || raw.numExperts > 256) {
      throw invalidArgs(tr('Número de expertos no válido (1–256).', 'Invalid number of experts (1–256).'))
    }
    out.numExperts = raw.numExperts
  }
  if (raw.gpuOffload !== undefined && raw.gpuOffload !== null && raw.gpuOffload !== '') {
    const g = raw.gpuOffload
    const valid = g === 'auto' || g === 'max' || g === 'off' || (typeof g === 'number' && Number.isFinite(g) && g >= 0 && g <= 1)
    if (!valid) throw invalidArgs(tr('Configuración de GPU no válida.', 'Invalid GPU offload value.'))
    out.gpuOffload = g as LMStudioLoadConfig['gpuOffload']
  }
  if (raw.select !== undefined) {
    if (typeof raw.select !== 'boolean') throw invalidArgs(tr('«select» no es válido.', 'Invalid “select”.'))
    out.select = raw.select
  }
  return out
}

export function validateLMStudioUnloadArgs(raw: unknown): LMStudioUnloadArgs {
  if (!isObj(raw)) throw invalidArgs(tr('Argumentos de descarga de memoria no válidos.', 'Invalid unload arguments.'))
  const out: LMStudioUnloadArgs = {}
  if (raw.all !== undefined) {
    if (typeof raw.all !== 'boolean') throw invalidArgs(tr('«all» no es válido.', 'Invalid “all”.'))
    out.all = raw.all
  }
  if (raw.instanceId !== undefined && raw.instanceId !== null && raw.instanceId !== '') {
    out.instanceId = validateLMStudioModelKey(raw.instanceId, 'instanceId')
  }
  if (raw.model !== undefined && raw.model !== null && raw.model !== '') {
    out.model = validateLMStudioModelKey(raw.model, 'model')
  }
  if (!out.all && !out.instanceId && !out.model) {
    throw invalidArgs(tr('Indica qué modelo o instancia descargar de memoria.', 'Specify which model or instance to unload.'))
  }
  return out
}

/** Puerto configurado de LM Studio en los ajustes (solo loopback; por defecto 1234). */
export function configuredLMStudioPort(settings: Pick<AppSettings, 'ai'> = getSettings()): number {
  const entry = (settings.ai.providers ?? []).find((p) => p && p.id === 'lmstudio')
  if (entry?.baseURL) {
    const http = LoopbackHTTP.create(entry.baseURL)
    if (http && http.port >= LMSTUDIO_MIN_PORT && http.port <= LMSTUDIO_MAX_PORT) return http.port
  }
  return ENGINE_DEFAULT_PORTS.lmstudio
}

// MARK: Análisis de respuestas

function parseLoadConfig(raw: unknown): LMStudioLoadConfig | undefined {
  if (!isObj(raw)) return undefined
  const cfg = compact<LMStudioLoadConfig>({
    contextLength: positive(raw.context_length),
    flashAttention: flag(raw.flash_attention),
    evalBatchSize: positive(raw.eval_batch_size),
    offloadKVCacheToGpu: flag(raw.offload_kv_cache_to_gpu),
    numExperts: positive(raw.num_experts)
  })
  return Object.keys(cfg).length ? cfg : undefined
}

function parseV1Models(rawList: unknown[]): LMStudioModel[] {
  const rows = rawList.slice(0, MAX_MODELS).flatMap((item): LMStudioModel[] => {
    const id = text(at(item, 'key'))
    if (!id) return []
    const rawType = text(at(item, 'type'), 32)?.toLowerCase()
    const type: LMStudioModel['type'] = rawType === 'llm' ? 'llm' : rawType === 'vlm' ? 'vlm' : rawType === 'embedding' ? 'embedding' : 'other'
    const instances = arr(at(item, 'loaded_instances'))
    const instanceIds = instances.map((i) => text(at(i, 'id'))).filter((s): s is string => !!s)
    const firstCfg = instances.map((i) => parseLoadConfig(at(i, 'config'))).find((c) => c !== undefined)
    const ctx = firstCfg?.contextLength
    return [
      compact<LMStudioModel>({
        id,
        label: text(at(item, 'display_name')) ?? id,
        loaded: instances.length > 0,
        instanceIds,
        type,
        isChat: type === 'llm' || type === 'vlm',
        architecture: text(at(item, 'architecture'), 60),
        parameters: text(at(item, 'params_string'), 40),
        quantization: text(at(item, 'quantization', 'name'), 40) ?? text(at(item, 'quantization'), 40),
        sizeBytes: parseByteCount(at(item, 'size_bytes')),
        context: ctx,
        contextMax: positive(at(item, 'max_context_length')),
        tools: flag(at(item, 'capabilities', 'trained_for_tool_use')),
        vision: flag(at(item, 'capabilities', 'vision')) ?? (type === 'vlm' ? true : undefined),
        thinking: isObj(at(item, 'capabilities', 'reasoning')) ? true : undefined,
        loadConfig: firstCfg
      })
    ]
  })
  return sortLMStudioModels(rows)
}

function parseV0Models(rawList: unknown[]): LMStudioModel[] {
  const rows = rawList.slice(0, MAX_MODELS).flatMap((item): LMStudioModel[] => {
    const id = text(at(item, 'id'))
    if (!id) return []
    const rawType = text(at(item, 'type'), 32)?.toLowerCase()
    const type: LMStudioModel['type'] = rawType === 'llm' ? 'llm' : rawType === 'vlm' ? 'vlm' : rawType === 'embeddings' || rawType === 'embedding' ? 'embedding' : 'other'
    const caps = arr(at(item, 'capabilities')).filter((c): c is string => typeof c === 'string')
    const loaded = at(item, 'state') === 'loaded'
    return [
      compact<LMStudioModel>({
        id,
        label: id,
        loaded,
        instanceIds: loaded ? [id] : [],
        type,
        isChat: type === 'llm' || type === 'vlm',
        architecture: text(at(item, 'arch'), 60),
        quantization: text(at(item, 'quantization'), 40),
        context: positive(at(item, 'loaded_context_length')),
        contextMax: positive(at(item, 'max_context_length')),
        tools: Array.isArray(at(item, 'capabilities')) ? caps.includes('tool_use') : undefined,
        vision: type === 'vlm' ? true : undefined
      })
    ]
  })
  return sortLMStudioModels(rows)
}

function parseOpenAIModels(rawList: unknown[]): LMStudioModel[] {
  const rows = rawList.slice(0, MAX_MODELS).flatMap((item): LMStudioModel[] => {
    const id = text(at(item, 'id'))
    if (!id) return []
    const isEmbed = /embed|rerank/i.test(id)
    return [{
      id,
      label: id,
      loaded: true,
      instanceIds: [id],
      type: isEmbed ? 'embedding' : 'llm',
      isChat: !isEmbed
    }]
  })
  return sortLMStudioModels(rows)
}

function sortLMStudioModels(models: LMStudioModel[]): LMStudioModel[] {
  return [...models].sort((a, b) => {
    if (a.isChat !== b.isChat) return a.isChat ? -1 : 1
    if (a.loaded !== b.loaded) return a.loaded ? -1 : 1
    return a.label.localeCompare(b.label, 'en', { numeric: true, sensitivity: 'base' })
  })
}

function parseDownloadJob(raw: unknown): LMStudioDownloadJob {
  if (!isObj(raw)) throw new AulaError('other', tr('LM Studio devolvió una respuesta de descarga no válida.', 'LM Studio returned an invalid download response.'))
  const rawStatus = text(raw.status, 40)?.toLowerCase() ?? 'downloading'
  let status: LMStudioDownloadJob['status']
  if (rawStatus === 'completed' || rawStatus === 'paused' || rawStatus === 'failed' || rawStatus === 'already_downloaded') {
    status = rawStatus
  } else if (rawStatus === 'downloading' || rawStatus === 'queued' || rawStatus === 'starting' || rawStatus === 'pending') {
    status = 'downloading'
  } else {
    // Estados terminales como 'cancelled' / 'canceled' / 'error' / 'not_found' cortan el polling en vez de quedar atascados
    status = 'failed'
  }
  const errText = text(raw.error, 300) ?? (status === 'failed' && rawStatus !== 'failed' ? tr(`Descarga interrumpida (${rawStatus}).`, `Download stopped (${rawStatus}).`) : undefined)
  return compact<LMStudioDownloadJob>({
    jobId: text(raw.job_id, 120),
    status,
    totalBytes: parseByteCount(raw.total_size_bytes, true),
    downloadedBytes: parseByteCount(raw.downloaded_bytes, true),
    bytesPerSecond: finiteNonNeg(raw.bytes_per_second),
    estimatedCompletion: text(raw.estimated_completion, 60),
    error: errText
  })
}

// MARK: Servicio

export type RunCLIFn = (executable: string, args: string[], timeoutMs: number) => Promise<CaptureOutput | null>

export interface LMStudioServiceOptions {
  secrets?: SecretStore
  fetch?: FetchLike
  findApps?: () => InstalledLocalApp[]
  runCLI?: RunCLIFn
  getSettings?: () => AppSettings
  updateSettings?: (fn: (s: AppSettings) => AppSettings) => AppSettings
  /** Solo para pruebas: sustituye el puerto por defecto si no hay uno en ajustes. */
  defaultPort?: number
}

export class LMStudioService {
  private readonly getSecrets: () => SecretStore
  private readonly fetchImpl: FetchLike
  private readonly findApps: () => InstalledLocalApp[]
  private readonly runCLI: RunCLIFn
  private readonly readSettings: () => AppSettings
  private readonly mutateSettings: (fn: (s: AppSettings) => AppSettings) => AppSettings
  private readonly defaultPort?: number

  constructor(options: LMStudioServiceOptions = {}) {
    this.getSecrets = () => options.secrets ?? defaultSecrets()
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init))
    this.findApps = options.findApps ?? (() => findInstalledLocalApps())
    this.runCLI = options.runCLI ?? ((exe, args, timeoutMs) => captureCommand(exe, args, { env: childEnvironment(), cwd: tmpdir(), timeoutMs }))
    this.readSettings = options.getSettings ?? (() => getSettings())
    this.mutateSettings = options.updateSettings ?? ((fn) => updateSettings(fn))
    this.defaultPort = options.defaultPort
  }

  currentPort(): number {
    const s = this.readSettings()
    const entry = (s.ai.providers ?? []).find((p) => p && p.id === 'lmstudio')
    if (entry?.baseURL) {
      const http = LoopbackHTTP.create(entry.baseURL)
      if (http && http.port >= LMSTUDIO_MIN_PORT && http.port <= LMSTUDIO_MAX_PORT) return http.port
    }
    return this.defaultPort ?? ENGINE_DEFAULT_PORTS.lmstudio
  }

  private installedApp(): InstalledLocalApp | undefined {
    return this.findApps().find((a) => a.kind === 'lmstudio')
  }

  private authHeaders(): Record<string, string> {
    try {
      const key = this.getSecrets().get(aiKeyRef('lmstudio'))
      if (key?.trim()) return { Authorization: `Bearer ${key.trim()}` }
    } catch {
      /* sin clave legible */
    }
    return {}
  }

  private client(port = this.currentPort(), timeoutMs = 2500): LoopbackHTTP {
    const http = LoopbackHTTP.create(`http://127.0.0.1:${port}`, timeoutMs)
    if (!http) throw invalidArgs(tr('Puerto de LM Studio no válido.', 'Invalid LM Studio port.'))
    return http
  }

  /** Estado completo de LM Studio en el puerto configurado (incluye modelos instalados aunque haya 0 cargados). */
  async status(port = this.currentPort(), opts: { withAuth?: boolean } = {}): Promise<LMStudioStatus> {
    const app = this.installedApp()
    const baseURL = `http://127.0.0.1:${port}/v1`
    const base: Pick<LMStudioStatus, 'port' | 'baseURL' | 'cliAvailable' | 'appInstalled'> = {
      port,
      baseURL,
      cliAvailable: !!app?.cli,
      appInstalled: !!app?.app || !!app?.cli
    }
    const http = this.client(port, 2000)
    const headers = opts.withAuth === false ? {} : this.authHeaders()

    // 1. API nativa v1 (/api/v1/models) — LM Studio v0.4+
    try {
      const v1 = await http.json('/api/v1/models', { headers })
      const rawModels = at(v1, 'models')
      if (Array.isArray(rawModels)) {
        const models = parseV1Models(rawModels)
        return { ...base, connected: true, needsKey: false, apiVersion: 'v1', models, loadedCount: models.filter((m) => m.loaded).length }
      }
    } catch (err) {
      if (err instanceof LoopbackError && err.kind === 'unreachable') {
        return {
          ...base,
          connected: false,
          needsKey: false,
          models: [],
          loadedCount: 0,
          error: tr(`LM Studio no responde en el puerto ${port}.`, `LM Studio isn’t responding on port ${port}.`)
        }
      }
      if (err instanceof LoopbackError && err.kind === 'status' && (err.status === 401 || err.status === 403)) {
        return {
          ...base,
          connected: false,
          needsKey: true,
          models: [],
          loadedCount: 0,
          error: tr('LM Studio pide un token de API: pégalo en los ajustes de LM Studio.', 'LM Studio requires an API token: paste it in LM Studio settings.')
        }
      }
    }

    // 2. API nativa v0 (/api/v0/models) — LM Studio v0.3.x
    try {
      const v0 = await http.json('/api/v0/models', { headers })
      const rawData = at(v0, 'data')
      if (Array.isArray(rawData)) {
        const models = parseV0Models(rawData)
        return { ...base, connected: true, needsKey: false, apiVersion: 'v0', models, loadedCount: models.filter((m) => m.loaded).length }
      }
    } catch (err) {
      if (err instanceof LoopbackError && err.kind === 'status' && (err.status === 401 || err.status === 403)) {
        return {
          ...base,
          connected: false,
          needsKey: true,
          models: [],
          loadedCount: 0,
          error: tr('LM Studio pide un token de API: pégalo en los ajustes de LM Studio.', 'LM Studio requires an API token: paste it in LM Studio settings.')
        }
      }
    }

    // 3. Respaldo OpenAI (/v1/models)
    try {
      const oa = await http.json('/v1/models', { headers })
      const rawData = at(oa, 'data')
      if (Array.isArray(rawData)) {
        const models = parseOpenAIModels(rawData)
        return { ...base, connected: true, needsKey: false, apiVersion: 'openai', models, loadedCount: models.filter((m) => m.loaded).length }
      }
    } catch (err) {
      if (err instanceof LoopbackError && err.kind === 'status' && (err.status === 401 || err.status === 403)) {
        return {
          ...base,
          connected: false,
          needsKey: true,
          models: [],
          loadedCount: 0,
          error: tr('LM Studio pide un token de API: pégalo en los ajustes de LM Studio.', 'LM Studio requires an API token: paste it in LM Studio settings.')
        }
      }
    }

    return {
      ...base,
      connected: false,
      needsKey: false,
      models: [],
      loadedCount: 0,
      error: tr(`El servicio en el puerto ${port} no parece ser LM Studio.`, `The service on port ${port} doesn’t look like LM Studio.`)
    }
  }

  /** Carga un modelo en memoria en LM Studio (por REST `/api/v1/models/load` o, si hace falta `gpuOffload` o no hay v1, por `lms load`). */
  async load(raw: unknown): Promise<LMStudioLoadResult> {
    const args = validateLMStudioLoadArgs(raw)
    const port = this.currentPort()
    const before = await this.status(port)
    if (!before.connected) {
      throw new AulaError('other', before.error ?? tr(`LM Studio no está en marcha en el puerto ${port}.`, `LM Studio isn’t running on port ${port}.`))
    }
    const existing = before.models.find((m) => m.id === args.model)
    const presetCfg = args.preset ? loadPresetConfig(args.preset, existing?.contextMax) : {}
    const effective = compact<LMStudioLoadConfig>({
      contextLength: args.contextLength ?? presetCfg.contextLength,
      flashAttention: args.flashAttention ?? presetCfg.flashAttention,
      evalBatchSize: args.evalBatchSize ?? presetCfg.evalBatchSize,
      offloadKVCacheToGpu: args.offloadKVCacheToGpu ?? presetCfg.offloadKVCacheToGpu,
      numExperts: args.numExperts ?? presetCfg.numExperts,
      gpuOffload: args.gpuOffload
    })

    const app = this.installedApp()
    let instanceId: string | undefined
    let loadConfig: LMStudioLoadConfig | undefined = effective
    let loadTimeSec: number | undefined

    const shouldUseCLI = (effective.gpuOffload !== undefined && !!app?.cli) || (before.apiVersion !== 'v1' && !!app?.cli)
    if (shouldUseCLI && app?.cli) {
      const cliArgs = ['load', args.model, '--yes']
      if (effective.contextLength) cliArgs.push('--context-length', String(effective.contextLength))
      if (effective.gpuOffload !== undefined) cliArgs.push('--gpu', String(effective.gpuOffload))
      const out = await this.runCLI(app.cli, cliArgs, 180_000)
      if (!out?.exit || !exitSucceeded(out.exit)) {
        const detail = text(out?.stderr.toString('utf8') || out?.stdout.toString('utf8'), 300)
        throw new AulaError('other', detail
          ? tr(`No se pudo cargar «${args.model}» en LM Studio: ${detail}`, `Couldn’t load “${args.model}” in LM Studio: ${detail}`)
          : tr(`No se pudo cargar «${args.model}» en LM Studio.`, `Couldn’t load “${args.model}” in LM Studio.`))
      }
    } else {
      const body: Record<string, unknown> = { model: args.model, echo_load_config: true }
      if (effective.contextLength !== undefined) body.context_length = effective.contextLength
      if (effective.flashAttention !== undefined) body.flash_attention = effective.flashAttention
      if (effective.evalBatchSize !== undefined) body.eval_batch_size = effective.evalBatchSize
      if (effective.offloadKVCacheToGpu !== undefined) body.offload_kv_cache_to_gpu = effective.offloadKVCacheToGpu
      if (effective.numExperts !== undefined) body.num_experts = effective.numExperts
      try {
        const res = await this.client(port, 180_000).json('/api/v1/models/load', { method: 'POST', headers: this.authHeaders(), body })
        instanceId = text(at(res, 'instance_id'))
        loadConfig = parseLoadConfig(at(res, 'load_config')) ?? effective
        loadTimeSec = finiteNonNeg(at(res, 'load_time_seconds'))
      } catch (err) {
        throw toLMStudioError(err, tr(`No se pudo cargar «${args.model}» en LM Studio.`, `Couldn’t load “${args.model}” in LM Studio.`))
      }
    }

    if (args.select) this.selectLMStudioModel(args.model)
    invalidateAvailability('lmstudio')
    const status = await this.status(port)
    return compact<LMStudioLoadResult>({ model: args.model, instanceId, loadConfig, loadTimeSec, status })
  }

  /** Descarga de memoria una instancia, todas las de un modelo o todos los modelos cargados en LM Studio. */
  async unload(raw: unknown): Promise<LMStudioStatus> {
    const args = validateLMStudioUnloadArgs(raw)
    const port = this.currentPort()
    const before = await this.status(port)
    if (!before.connected) {
      throw new AulaError('other', before.error ?? tr(`LM Studio no está en marcha en el puerto ${port}.`, `LM Studio isn’t running on port ${port}.`))
    }

    const targets = new Set<string>()
    if (args.instanceId) targets.add(args.instanceId)
    if (args.model) {
      const row = before.models.find((m) => m.id === args.model)
      if (row) for (const id of row.instanceIds) targets.add(id)
    }
    if (args.all) {
      for (const m of before.models) for (const id of m.instanceIds) targets.add(id)
    }

    const app = this.installedApp()
    try {
      if (before.apiVersion === 'v1') {
        const http = this.client(port, 30_000)
        const headers = this.authHeaders()
        for (const instanceId of targets) {
          try {
            await http.json('/api/v1/models/unload', { method: 'POST', headers, body: { instance_id: instanceId } })
          } catch (err) {
            throw toLMStudioError(err, tr('No se pudo descargar el modelo de memoria en LM Studio.', 'Couldn’t unload the model from memory in LM Studio.'))
          }
        }
      } else if (app?.cli) {
        const cliArgs = args.all ? ['unload', '--all'] : ['unload', args.model ?? args.instanceId ?? '']
        const out = await this.runCLI(app.cli, cliArgs, 30_000)
        if (!out?.exit || !exitSucceeded(out.exit)) {
          throw new AulaError('other', tr('No se pudo descargar el modelo de memoria con la CLI de LM Studio.', 'Couldn’t unload the model with the LM Studio CLI.'))
        }
      } else if (targets.size > 0) {
        throw new AulaError('unsupported', tr('Esta versión de LM Studio no permite descargar modelos por API (actualiza a LM Studio 0.4 o instala su CLI `lms`).', 'This version of LM Studio doesn’t support unloading via API (update to LM Studio 0.4 or install the `lms` CLI).'))
      }
    } finally {
      invalidateAvailability('lmstudio')
    }

    return this.status(port)
  }

  /** Cambia el puerto loopback de LM Studio en Aula (y, si se pide y existe `lms`, reinicia el servidor local en ese puerto). */
  async setPort(raw: unknown): Promise<LMStudioStatus> {
    if (!isObj(raw)) throw invalidArgs(tr('Puerto no válido.', 'Invalid port.'))
    const prevPort = this.currentPort()
    const port = parseLMStudioPort(raw.port)
    const restartServer = raw.restartServer === true
    const baseURL = `http://127.0.0.1:${port}/v1`
    try {
      if (restartServer) {
        const app = this.installedApp()
        if (app?.cli) {
          await this.runServerCommand(app.cli, 'restart', port)
        }
      }
      // Al cambiar de puerto (otro origen loopback), borramos el token guardado para no filtrarlo a otro servicio local
      if (port !== prevPort) {
        try { this.getSecrets().delete(aiKeyRef('lmstudio')) } catch { /* sin secreto */ }
      }
      this.mutateSettings((s) => {
        const list = [...(s.ai.providers ?? [])]
        const i = list.findIndex((p) => p && p.id === 'lmstudio')
        const entry = i >= 0 ? { ...list[i], baseURL } : { id: 'lmstudio', kind: 'lmstudio' as const, label: 'LM Studio', baseURL }
        if (i >= 0) list[i] = entry
        else list.push(entry)
        s.ai.providers = list
        return s
      })
    } finally {
      invalidateAvailability('lmstudio')
    }
    return this.status(port)
  }

  /** Inicia, detiene o reinicia el servidor local de LM Studio (siempre solo en bucle local 127.0.0.1). */
  async serverControl(raw: unknown): Promise<LMStudioStatus> {
    if (!isObj(raw)) throw invalidArgs(tr('Acción no válida.', 'Invalid action.'))
    const action = raw.action
    if (action !== 'start' && action !== 'stop' && action !== 'restart') {
      throw invalidArgs(tr('Acción de servidor no válida.', 'Invalid server action.'))
    }
    const configuredPort = this.currentPort()
    const port = raw.port !== undefined ? parseLMStudioPort(raw.port) : configuredPort
    const app = this.installedApp()
    if (!app?.cli) {
      throw new AulaError(
        'other',
        tr(
          'No se encontró la CLI de LM Studio (`lms`). Abre LM Studio en el ordenador host y activa «Developer ▸ Start server».',
          'The LM Studio CLI (`lms`) wasn’t found. Open LM Studio on the host computer and enable “Developer ▸ Start server”.'
        )
      )
    }
    await this.runServerCommand(app.cli, action, port)
    invalidateAvailability('lmstudio')
    return this.status(port, { withAuth: port === configuredPort })
  }

  private async runServerCommand(cli: string, action: LMStudioServerActionArgs['action'], port: number): Promise<void> {
    if (action === 'stop' || action === 'restart') {
      const stopped = await this.runCLI(cli, ['server', 'stop'], 15_000)
      if (action === 'stop' && (!stopped?.exit || !exitSucceeded(stopped.exit))) {
        const detail = text(stopped?.stderr.toString('utf8') || stopped?.stdout.toString('utf8'), 240)
        // Si ya estaba detenido, no falla; un fallo silencioso o timeout sí debe informarse
        if (!detail || !/not running/i.test(detail)) {
          throw new AulaError('other', detail
            ? tr(`No se pudo detener LM Studio: ${detail}`, `Couldn’t stop LM Studio: ${detail}`)
            : tr('No se pudo detener el servidor de LM Studio.', 'Couldn’t stop the LM Studio server.'))
        }
      }
    }
    if (action === 'start' || action === 'restart') {
      // Sin `--bind 0.0.0.0`: `lms server start` escucha únicamente en 127.0.0.1
      const started = await this.runCLI(cli, ['server', 'start', '--port', String(port)], 25_000)
      if (!started?.exit || !exitSucceeded(started.exit)) {
        const detail = text(started?.stderr.toString('utf8') || started?.stdout.toString('utf8'), 240)
        throw new AulaError(
          'other',
          detail
            ? tr(`No se pudo iniciar el servidor de LM Studio en el puerto ${port}: ${detail}`, `Couldn’t start LM Studio server on port ${port}: ${detail}`)
            : tr(`No se pudo iniciar el servidor de LM Studio en el puerto ${port}.`, `Couldn’t start LM Studio server on port ${port}.`)
        )
      }
    }
  }

  /** Inicia la descarga de un modelo en LM Studio (`POST /api/v1/models/download`). */
  async download(raw: unknown): Promise<LMStudioDownloadJob> {
    if (!isObj(raw)) throw invalidArgs(tr('Argumentos de descarga no válidos.', 'Invalid download arguments.'))
    const model = validateLMStudioModelKey(raw.model, 'model')
    const quantization = validateLMStudioQuantization(raw.quantization)
    const port = this.currentPort()
    const body: Record<string, unknown> = { model }
    if (quantization) body.quantization = quantization
    try {
      const res = await this.client(port, 30_000).json('/api/v1/models/download', { method: 'POST', headers: this.authHeaders(), body })
      return parseDownloadJob(res)
    } catch (err) {
      throw toLMStudioError(err, tr(`No se pudo iniciar la descarga de «${model}» en LM Studio.`, `Couldn’t start downloading “${model}” in LM Studio.`))
    }
  }

  /** Consulta el progreso de una descarga en curso (`GET /api/v1/models/download/status/:jobId`). */
  async downloadStatus(raw: unknown): Promise<LMStudioDownloadJob> {
    const jobId = validateLMStudioJobId(isObj(raw) ? raw.jobId : raw)
    const port = this.currentPort()
    try {
      const res = await this.client(port, 10_000).json(`/api/v1/models/download/status/${encodeURIComponent(jobId)}`, { headers: this.authHeaders() })
      const job = parseDownloadJob(res)
      if (job.status === 'completed' || job.status === 'already_downloaded') invalidateAvailability('lmstudio')
      return job
    } catch (err) {
      throw toLMStudioError(err, tr('No se pudo consultar el estado de la descarga en LM Studio.', 'Couldn’t check download status in LM Studio.'))
    }
  }

  /** Busca modelos compatibles con LM Studio (catálogo curado de Aula + Hugging Face GGUF/MLX). Nunca falla si no hay internet. */
  async search(raw?: unknown): Promise<LMStudioSearchResult[]> {
    const rawQuery = isObj(raw) ? raw.query : typeof raw === 'string' ? raw : ''
    if (rawQuery !== undefined && typeof rawQuery !== 'string') throw invalidArgs(tr('Búsqueda no válida.', 'Invalid search query.'))
    const query = (rawQuery ?? '').trim().slice(0, 120)
    const q = query.toLowerCase()
    const locale = aiLocale()

    let installedIds = new Set<string>()
    try {
      const st = await this.status()
      installedIds = new Set(st.models.map((m) => m.id.toLowerCase()))
    } catch {
      /* sin estado de LM Studio */
    }

    const results: LMStudioSearchResult[] = []
    const seen = new Set<string>()

    // 1. Catálogo curado de Aula (GGUF verificados y MLX)
    for (const card of BUILTIN_CATALOG) {
      const repo = card.gguf?.repo ?? card.mlxRepo
      if (!repo) continue
      const haystack = `${card.name} ${card.publisher} ${repo} ${card.blurb ?? ''} ${card.blurbEn ?? ''}`.toLowerCase()
      if (q && !haystack.includes(q)) continue
      seen.add(repo.toLowerCase())
      results.push(compact<LMStudioSearchResult>({
        id: repo,
        name: card.name,
        publisher: card.publisher,
        source: 'catalog',
        format: card.gguf ? 'gguf' : 'mlx',
        parameters: `${card.parametersB}B`,
        quantizations: card.gguf?.quantization ? [card.gguf.quantization, ...LMSTUDIO_QUANTIZATIONS.filter((x) => x !== card.gguf?.quantization)] : [...LMSTUDIO_QUANTIZATIONS],
        sizeBytes: card.gguf?.bytes,
        blurb: locale === 'en' ? (card.blurbEn ?? card.blurb) : (card.blurb ?? card.blurbEn),
        installed: installedIds.has(repo.toLowerCase()) || installedIds.has(card.id.toLowerCase())
      }))
    }

    // 2. Búsqueda en Hugging Face (solo HTTPS de lectura, GGUF y MLX, con plazo corto)
    if (query.length >= 2) {
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), 6000)
      try {
        const url = `https://huggingface.co/api/models?search=${encodeURIComponent(query)}&filter=gguf&sort=downloads&direction=-1&limit=12`
        const res = await this.fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' }, signal: ctl.signal })
        if (res.ok) {
          const json = await res.json()
          for (const item of arr(json)) {
            if (!isObj(item)) continue
            const id = text(item.id)
            if (!id || seen.has(id.toLowerCase())) continue
            if (item.gated === true || item.private === true) continue
            seen.add(id.toLowerCase())
            const [publisher, ...rest] = id.split('/')
            const name = rest.join('/') || id
            const tags = arr(item.tags).filter((t): t is string => typeof t === 'string').map((t) => t.toLowerCase())
            const format: LMStudioSearchResult['format'] = tags.includes('mlx') || /mlx/i.test(id) ? 'mlx' : tags.includes('gguf') || /gguf/i.test(id) ? 'gguf' : 'other'
            const paramMatch = /(\d+(?:\.\d+)?)\s*[bB]\b/.exec(name)
            results.push(compact<LMStudioSearchResult>({
              id,
              name,
              publisher: rest.length ? publisher : undefined,
              source: 'huggingface',
              format,
              parameters: paramMatch ? `${paramMatch[1]}B` : undefined,
              quantizations: format === 'gguf' ? [...LMSTUDIO_QUANTIZATIONS] : undefined,
              downloads: positive(item.downloads),
              likes: positive(item.likes),
              installed: installedIds.has(id.toLowerCase())
            }))
          }
        }
      } catch (err) {
        log.debug('[lmstudio] búsqueda en Hugging Face omitida', err)
      } finally {
        clearTimeout(timer)
      }
    }

    return results
  }

  private selectLMStudioModel(model: string): void {
    const existing = (this.readSettings().ai.providers ?? []).find((p) => p && p.id === 'lmstudio')
    if (existing?.enabled === false) {
      throw new AulaError('forbidden', tr('LM Studio está desactivado en los ajustes del equipo.', 'LM Studio is disabled in the host settings.'))
    }
    this.mutateSettings((s) => {
      const list = [...(s.ai.providers ?? [])]
      const i = list.findIndex((p) => p && p.id === 'lmstudio')
      const entry = i >= 0
        ? { ...list[i], model }
        : { id: 'lmstudio', kind: 'lmstudio' as const, label: 'LM Studio', baseURL: `http://127.0.0.1:${this.currentPort()}/v1`, model }
      if (i >= 0) list[i] = entry
      else list.push(entry)
      s.ai.providers = list
      s.ai.activeProvider = 'lmstudio'
      return s
    })
  }
}

function toLMStudioError(err: unknown, fallback: string): AulaError {
  if (err instanceof AulaError) return err
  if (err instanceof LoopbackError) {
    if (err.kind === 'status' && (err.status === 401 || err.status === 403)) {
      return new AulaError('other', tr('LM Studio pide un token de API: pégalo en los ajustes de LM Studio.', 'LM Studio requires an API token: paste it in LM Studio settings.'))
    }
    if (err.kind === 'status' && err.status === 404) {
      return new AulaError('unsupported', tr('Esta versión de LM Studio no admite esa operación por API (actualiza a LM Studio 0.4 o posterior).', 'This version of LM Studio doesn’t support that API operation (update to LM Studio 0.4 or later).'))
    }
    return new AulaError('other', err.message)
  }
  return new AulaError('other', err instanceof Error && err.message ? err.message : fallback)
}
