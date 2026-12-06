// Registro de proveedores y elección del modelo activo.
//
// Los proveedores por API (compatibles con OpenAI —también Ollama y LM Studio— y Anthropic) vienen de serie. Los demás tipos los
// registra su módulo con `registerProviderFactory(kind, factory, { probe })`:
//   - agentes CLI (claude-cli, codex-cli, opencode-cli): src/main/services/agents (`registerCLIProviders(registerProviderFactory)`);
//   - motor local de Aula (aula-local) u otros servidores locales con detección propia.
// Un registro sustituye al anterior del mismo tipo (también a los de serie: un módulo local puede mejorar Ollama/LM Studio).
//
// `resolveActiveModel(settings)` devuelve el `ChatModel` que hay que usar: el proveedor elegido o, en automático
// (`activeProvider: null`), el mejor disponible por prioridad (suscripciones → APIs con clave → modelos de este ordenador).
// Por defecto viene MEDIDO (costes y tope diario, ver src/main/services/costs).
import type { AIProviderConfig, AIProviderKind, AISettings } from '@shared/settings/ai'
import { aiKeyRef } from '@shared/settings/ai'
import { maskAPIKey } from '@shared/ai/apiKey'
import { pick, tr } from '@shared/ai/i18n'
import { settingsPath } from '@shared/settings/sections'
import type { AIProviderGroup } from '@shared/ai/views'
import type { ChatRequest, ChatResponse, ModelInfo } from '@shared/ai/types'
import { reasoningCaps, type ReasoningCapabilities } from '@shared/ai/reasoning'
import { getSettings } from '../settings'
import { log } from '../log'
import { costMeter, meteredModel, type CostMeter } from '../costs'
import { AIError } from './errors'
import type { ChatModel, CompleteOptions } from './model'
import { reasoningCapabilitiesFor, type ProviderConfig } from './providers/config'
import { resolveDeps, type ProviderDeps } from './providers/base'
import { hasStoredKey, missingKeyError, needsKey as configNeedsKey } from './providers/keys'
import { noModelError } from './providers/common'
import { OpenAICompatibleModel } from './providers/openai'
import { AnthropicModel } from './providers/anthropic'
import { baseURLParts, hostOf, isLocalOrPrivateHost, openAIModelsURL } from './http/endpoints'
import { likelyChatModels, modelIDs, sortedUnique } from './http/requester'
import { tryParseJSON } from './core/json'
import { configFromPreset, modernized, PROVIDER_PRESETS, presetById, type ProviderPreset } from './presets'
import { cachedCatalog, providerCatalog } from './catalog/cache'

// MARK: Registro

/** ¿Se puede usar ya? (`models`: los que tiene, si se saben). */
export interface ProviderAvailability {
  available: boolean
  /** Por qué no (frase corta para la persona). */
  reason?: string
  models?: string[]
  /** Subconjunto de `models` ya cargados en memoria (p. ej. LM Studio: vacío = hay modelos instalados pero ninguno cargado aún). */
  loadedModels?: string[]
}

export interface ProviderFactoryContext {
  /** Configuración completa (preset + ajustes) en el formato de los proveedores HTTP. */
  provider: ProviderConfig
  deps: ProviderDeps
}

/** Crea el modelo de un proveedor a partir de su configuración ya completa (preset + ajustes). */
export type ProviderFactory = (config: AIProviderConfig, ctx: ProviderFactoryContext) => ChatModel

/** Comprueba si el proveedor se puede usar (CLI instalada y con sesión, servidor en marcha…). Se guarda en caché. */
export type ProviderProbe = (config: AIProviderConfig, ctx: ProviderFactoryContext) => ProviderAvailability | Promise<ProviderAvailability>

/** Lista los modelos disponibles de un proveedor registrado (p. ej. catálogo de una CLI o motor local). */
export type ProviderModelLister = (config: AIProviderConfig, ctx: ProviderFactoryContext) => Promise<ModelInfo[]>

export interface ProviderRegistrationOptions {
  probe?: ProviderProbe
  listModels?: ProviderModelLister
  /** Cuánto vale un resultado de `probe` (ms): 60 s si está disponible, 15 s si no. */
  probeTTLms?: number
}

interface Registration {
  factory: ProviderFactory
  probe?: ProviderProbe
  listModels?: ProviderModelLister
  probeTTLms?: number
}

const BUILTIN_KINDS: readonly AIProviderKind[] = ['openai-compatible', 'anthropic', 'ollama', 'lmstudio']
const registry = new Map<AIProviderKind, Registration>()

/** Registra (o sustituye) la fábrica de un tipo de proveedor. Devuelve la función que lo quita. */
export function registerProviderFactory(kind: AIProviderKind, factory: ProviderFactory, options: ProviderRegistrationOptions = {}): () => void {
  const reg: Registration = { factory, probe: options.probe, listModels: options.listModels, probeTTLms: options.probeTTLms }
  registry.set(kind, reg)
  invalidateAvailability()
  return () => {
    if (registry.get(kind) === reg) {
      registry.delete(kind)
      invalidateAvailability()
    }
  }
}

export function unregisterProviderFactory(kind: AIProviderKind): void {
  registry.delete(kind)
  invalidateAvailability()
}

/** ¿Lo implementa un módulo registrado (y no la API de serie)? */
export function isRegisteredKind(kind: AIProviderKind): boolean {
  return registry.has(kind)
}

/** Función que lista los modelos de un tipo registrado, si declaró una. */
export function registeredModelLister(kind: AIProviderKind): ProviderModelLister | undefined {
  return registry.get(kind)?.listModels
}

/** ¿Hay implementación para este tipo (de serie o registrada)? */
export function isKindSupported(kind: AIProviderKind): boolean {
  return registry.has(kind) || BUILTIN_KINDS.includes(kind)
}

/** El modelo de API de serie para una configuración (OpenAI compatible o Anthropic). */
export function createAPIModel(provider: ProviderConfig, deps: ProviderDeps = {}): ChatModel {
  if (provider.kind === 'anthropic') return new AnthropicModel(provider, deps)
  if (provider.kind === 'openai-compatible' || provider.kind === 'ollama' || provider.kind === 'lmstudio') return new OpenAICompatibleModel(provider, deps)
  throw new AIError('unsupported', tr(`«${provider.label}» no es una API: necesita su módulo (agentes o modelo local).`,
    `“${provider.label}” isn't an API: it needs its module (agents or local model).`))
}

// MARK: Proveedores (presets + ajustes)

/** Un proveedor tal como lo ve Aula: preset y ajustes ya combinados. */
export interface ProviderEntry {
  id: string
  kind: AIProviderKind
  label: string
  group: AIProviderGroup
  priority: number
  preset?: ProviderPreset
  /** Lo guardado en los ajustes (si hay). */
  stored?: AIProviderConfig
  /** Configuración completa en el formato de los ajustes (la que reciben las fábricas). */
  config: AIProviderConfig
  /** Configuración completa en el formato de los proveedores HTTP. */
  provider: ProviderConfig
  enabled: boolean
  needsKey: boolean
  hasKey: boolean
  keyHint?: string
  supported: boolean
}

function storedFor(settings: AISettings, id: string): AIProviderConfig | undefined {
  return (settings.providers ?? []).find((p) => p && p.id === id)
}

/** Nombre visible: el del preset en el idioma actual, salvo que la persona lo cambiara. */
function labelFor(preset: ProviderPreset | undefined, stored: AIProviderConfig | undefined): string {
  const own = stored?.label?.trim()
  if (preset && (!own || own === preset.label.es || own === preset.label.en)) return pick(preset.label)
  return own || stored?.id || preset?.id || ''
}

/** Niveles de razonamiento por modelo del catálogo guardado (API o CLI; mandan sobre la lista conocida). */
export function catalogReasoning(provider: ProviderConfig): Record<string, ReasoningCapabilities> | undefined {
  const catalog = cachedCatalog(provider)
  if (!catalog || (catalog.source !== 'api' && catalog.source !== 'cli')) return undefined
  const out: Record<string, ReasoningCapabilities> = {}
  for (const m of [...catalog.models, ...catalog.popular, ...catalog.free]) if (m.reasoningCapabilities) out[m.id] = m.reasoningCapabilities
  if (catalog.source === 'cli' && catalog.models[0]?.reasoningCapabilities?.efforts.length && !out['']) {
    out[''] = catalog.models[0].reasoningCapabilities
  }
  return Object.keys(out).length ? out : undefined
}

function buildProvider(id: string, kind: AIProviderKind, label: string, preset: ProviderPreset | undefined, stored: AIProviderConfig | undefined): ProviderConfig {
  const base: ProviderConfig = preset
    ? configFromPreset(preset, label)
    : {
      id, kind, label, model: '', secretRef: aiKeyRef(id), extraHeaders: {}, supportsTools: true, supportsVision: false,
      supportsStreaming: true, supportsJSONMode: false, enabled: true
    }
  const c: ProviderConfig = { ...base, label, kind }
  if (stored) {
    if (stored.baseURL?.trim()) c.baseURL = stored.baseURL.trim()
    if (stored.model?.trim()) c.model = stored.model.trim()
    if (stored.reasoning) c.reasoning = stored.reasoning
    if (stored.executable) c.executable = stored.executable
    if (stored.secretRef) c.secretRef = stored.secretRef
    if (stored.headers) c.extraHeaders = { ...c.extraHeaders, ...stored.headers }
    if (typeof stored.supportsTools === 'boolean') c.supportsTools = stored.supportsTools
    if (typeof stored.supportsVision === 'boolean') c.supportsVision = stored.supportsVision
    if (typeof stored.contextWindow === 'number' && stored.contextWindow > 0) c.contextWindow = stored.contextWindow
    if (typeof stored.maxOutputTokens === 'number' && stored.maxOutputTokens > 0) c.maxOutputTokens = stored.maxOutputTokens
    c.enabled = stored.enabled !== false
  }
  const modern = modernized(c)
  const reasoning = catalogReasoning(modern)
  return reasoning ? { ...modern, reasoningCapabilitiesByModel: reasoning } : modern
}

function entryFor(id: string, settings: AISettings, deps: ProviderDeps): ProviderEntry | undefined {
  const preset = presetById(id)
  const stored = storedFor(settings, id)
  if (!preset && !stored) return undefined
  const kind: AIProviderKind = preset?.kind ?? (stored!.kind === 'auto' ? 'openai-compatible' : stored!.kind)
  const label = labelFor(preset, stored)
  const provider = buildProvider(id, kind, label, preset, stored)
  const secrets = resolveDeps(deps).secrets
  const usesKey = provider.secretRef !== null
  const hasKey = usesKey && hasStoredKey(provider, secrets)
  let keyHint: string | undefined
  if (hasKey && provider.secretRef) {
    try {
      keyHint = maskAPIKey(secrets.get(provider.secretRef) ?? '')
    } catch {
      keyHint = undefined
    }
  }
  const config: AIProviderConfig = {
    ...(stored ?? {}),
    id, kind, label,
    model: provider.model,
    ...(provider.baseURL ? { baseURL: provider.baseURL } : {}),
    ...(provider.reasoning ? { reasoning: provider.reasoning as AIProviderConfig['reasoning'] } : {}),
    ...(provider.executable ? { executable: provider.executable } : {}),
    ...(provider.secretRef ? { secretRef: provider.secretRef } : {}),
    enabled: provider.enabled
  }
  const group: AIProviderGroup = preset?.group ?? 'custom'
  return {
    id, kind, label, group,
    priority: preset?.priority ?? 30,
    preset, stored, config, provider,
    enabled: provider.enabled,
    needsKey: usesKey && kind !== 'aula-local' && configNeedsKey(provider),
    hasKey,
    ...(keyHint ? { keyHint } : {}),
    supported: isKindSupported(kind)
  }
}

/** Todos los proveedores: los presets (con lo que haya cambiado la persona) y los personalizados de los ajustes. */
export function providerEntries(settings: AISettings = getSettings().ai, deps: ProviderDeps = {}): ProviderEntry[] {
  const ids: string[] = PROVIDER_PRESETS.map((p) => p.id)
  for (const p of settings.providers ?? []) if (p?.id && !ids.includes(p.id)) ids.push(p.id)
  return ids.map((id) => entryFor(id, settings, deps)).filter((e): e is ProviderEntry => !!e)
}

export function providerEntry(id: string, settings: AISettings = getSettings().ai, deps: ProviderDeps = {}): ProviderEntry | undefined {
  return entryFor(id, settings, deps)
}

// MARK: Disponibilidad

export interface ProviderState extends ProviderEntry {
  available: boolean
  availability?: string
  /** Modelos que dijo tener (servidores locales, CLIs), si se sabe. */
  models?: string[]
  /** Modelos ya cargados en memoria (p. ej. LM Studio). */
  loadedModels?: string[]
}

interface CacheItem {
  at: number
  ttl: number
  value?: ProviderAvailability
  pending?: Promise<ProviderAvailability>
}

const availabilityCache = new Map<string, CacheItem>()
let availabilityEpoch = 0
const lmstudioLoading = new Map<string, Promise<void>>()

/** Olvida las comprobaciones guardadas (de un proveedor o de todos). */
export function invalidateAvailability(providerId?: string): void {
  availabilityEpoch++
  if (!providerId) availabilityCache.clear()
  else for (const k of [...availabilityCache.keys()]) if (k.startsWith(providerId + '|')) availabilityCache.delete(k)
}

const cacheKey = (e: ProviderEntry) => [e.id, e.kind, e.provider.baseURL ?? '', e.provider.executable ?? '', e.hasKey ? 'k' : ''].join('|')

function isLoopbackURL(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined
    const h = u.hostname.toLowerCase()
    if (h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]') return u.origin
  } catch {
    /* dirección no válida */
  }
  return undefined
}

function lmStudioHeaders(entry: Pick<ProviderEntry, 'hasKey' | 'provider'>, deps: ProviderDeps): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (entry.hasKey && entry.provider.secretRef) {
    const key = resolveDeps(deps).secrets.get(entry.provider.secretRef)
    if (key) headers.Authorization = `Bearer ${key.trim()}`
  }
  return headers
}

/** Comprueba la API nativa de LM Studio (`/api/v1/models` y `/api/v0/models`) para incluir modelos instalados aunque no haya ninguno cargado. */
async function probeLMStudioNative(entry: ProviderEntry, deps: ProviderDeps, headers: Record<string, string>, signal: AbortSignal): Promise<ProviderAvailability | undefined> {
  const origin = isLoopbackURL(entry.provider.baseURL)
  if (!origin) return undefined
  const http = resolveDeps(deps).http
  const v1 = await http.fetch(`${origin}/api/v1/models`, { method: 'GET', headers, signal })
  if (v1.status === 401 || v1.status === 403) {
    return { available: false, reason: tr('El servidor pide una clave: pégala en los ajustes de IA.', 'The server asks for a key: paste it in AI settings.') }
  }
  if (v1.status >= 200 && v1.status < 300) {
    const json = tryParseJSON(await v1.text()) as { models?: unknown } | undefined
    if (json && typeof json === 'object' && Array.isArray(json.models)) {
      const loaded: string[] = []
      const unloaded: string[] = []
      for (const item of json.models) {
        if (!item || typeof item !== 'object') continue
        const m = item as Record<string, unknown>
        const key = typeof m.key === 'string' ? m.key.trim() : ''
        if (!key) continue
        const type = typeof m.type === 'string' ? m.type.toLowerCase() : undefined
        if (type && type !== 'llm' && type !== 'vlm') continue
        const instances = Array.isArray(m.loaded_instances) ? m.loaded_instances : []
        if (instances.length > 0) loaded.push(key)
        else unloaded.push(key)
      }
      const models = sortedUnique(loaded).concat(sortedUnique(unloaded).filter((k) => !loaded.includes(k)))
      if (!models.length) {
        return {
          available: false,
          reason: tr('LM Studio está en marcha pero no tiene ningún modelo de chat descargado.', 'LM Studio is running but has no chat models downloaded.'),
          models: [],
          loadedModels: []
        }
      }
      return { available: true, models, loadedModels: sortedUnique(loaded) }
    }
  }
  const v0 = await http.fetch(`${origin}/api/v0/models`, { method: 'GET', headers, signal })
  if (v0.status === 401 || v0.status === 403) {
    return { available: false, reason: tr('El servidor pide una clave: pégala en los ajustes de IA.', 'The server asks for a key: paste it in AI settings.') }
  }
  if (v0.status >= 200 && v0.status < 300) {
    const json = tryParseJSON(await v0.text()) as { data?: unknown } | undefined
    if (json && typeof json === 'object' && Array.isArray(json.data) && json.data.some((x) => x && typeof x === 'object' && ('state' in x || 'type' in x))) {
      const loaded: string[] = []
      const unloaded: string[] = []
      for (const item of json.data) {
        if (!item || typeof item !== 'object') continue
        const m = item as Record<string, unknown>
        const id = typeof m.id === 'string' ? m.id.trim() : ''
        if (!id) continue
        const type = typeof m.type === 'string' ? m.type.toLowerCase() : undefined
        if (type && type !== 'llm' && type !== 'vlm') continue
        if (m.state === 'loaded') loaded.push(id)
        else unloaded.push(id)
      }
      const models = sortedUnique(loaded).concat(sortedUnique(unloaded).filter((k) => !loaded.includes(k)))
      if (!models.length) {
        return {
          available: false,
          reason: tr('LM Studio está en marcha pero no tiene ningún modelo de chat descargado.', 'LM Studio is running but has no chat models downloaded.'),
          models: [],
          loadedModels: []
        }
      }
      return { available: true, models, loadedModels: sortedUnique(loaded) }
    }
  }
  return undefined
}

/** Carga el modelo en LM Studio bajo demanda (v1 REST, solo en loopback) si está instalado pero aún no cargado en memoria.
 *  Deduplica cargas concurrentes por (origin, model) para evitar cargar varias instancias en VRAM a la vez. */
async function ensureLMStudioModelLoaded(provider: ProviderConfig, model: string, deps: ProviderDeps, signal?: AbortSignal): Promise<void> {
  if (!model) return
  if (signal?.aborted) throw new AIError('cancelled', tr('Cancelado.', 'Cancelled.'), { code: 'cancelled' })
  const origin = isLoopbackURL(provider.baseURL)
  if (!origin) return
  const key = `${origin}|${model}`
  let task = lmstudioLoading.get(key)
  if (!task) {
    task = (async () => {
      const d = resolveDeps(deps)
      const headers: Record<string, string> = { Accept: 'application/json' }
      if (provider.secretRef) {
        const secret = d.secrets.get(provider.secretRef)
        if (secret) headers.Authorization = `Bearer ${secret.trim()}`
      }
      const probeCtl = new AbortController()
      const probeTimer = setTimeout(() => probeCtl.abort(), 2000)
      let needsLoad = false
      try {
        const res = await d.http.fetch(`${origin}/api/v1/models`, { method: 'GET', headers, signal: probeCtl.signal })
        if (res.status < 200 || res.status >= 300) return
        const json = tryParseJSON(await res.text()) as { models?: unknown } | undefined
        if (!json || !Array.isArray(json.models)) return
        const row = json.models.find((item) => item && typeof item === 'object' && (item as Record<string, unknown>).key === model) as Record<string, unknown> | undefined
        if (!row) return
        const instances = Array.isArray(row.loaded_instances) ? row.loaded_instances : []
        needsLoad = instances.length === 0
      } catch {
        return
      } finally {
        clearTimeout(probeTimer)
      }
      if (!needsLoad) return
      const loadCtl = new AbortController()
      const loadTimer = setTimeout(() => loadCtl.abort(), 180_000)
      try {
        const res = await d.http.fetch(`${origin}/api/v1/models/load`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model }),
          signal: loadCtl.signal
        })
        if (res.status >= 200 && res.status < 300) invalidateAvailability(provider.id)
      } catch (err) {
        log.warn(`IA: no se pudo cargar automáticamente «${model}» en LM Studio`, err)
      } finally {
        clearTimeout(loadTimer)
      }
    })().finally(() => {
      if (lmstudioLoading.get(key) === task) lmstudioLoading.delete(key)
    })
    lmstudioLoading.set(key, task)
  }
  if (!signal) return task
  let onAbort: (() => void) | undefined
  try {
    await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new AIError('cancelled', tr('Cancelado.', 'Cancelled.'), { code: 'cancelled' }))
        signal.addEventListener('abort', onAbort, { once: true })
      })
    ])
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

/** Envuelve `OpenAICompatibleModel` para LM Studio: si el modelo elegido está instalado pero descargado de memoria, lo carga primero. */
function wrapLMStudioAutoLoad(inner: ChatModel, provider: ProviderConfig, deps: ProviderDeps): ChatModel {
  return {
    providerId: inner.providerId,
    providerName: inner.providerName,
    kind: inner.kind,
    model: inner.model,
    capabilities: inner.capabilities,
    async complete(request: ChatRequest, options?: CompleteOptions): Promise<ChatResponse> {
      await ensureLMStudioModelLoaded(provider, request.model || provider.model, deps, options?.signal)
      return inner.complete(request, options)
    }
  }
}

/** ¿Responde un servidor local compatible con OpenAI? (GET /models, 1,5 s). */
async function probeLocalServer(entry: ProviderEntry, deps: ProviderDeps): Promise<ProviderAvailability> {
  const http = resolveDeps(deps).http
  let url: string
  try {
    url = openAIModelsURL(entry.provider.baseURL)
  } catch (err) {
    return { available: false, reason: err instanceof Error ? err.message : String(err) }
  }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 1500)
  try {
    const headers = lmStudioHeaders(entry, deps)
    if (entry.kind === 'lmstudio') {
      const native = await probeLMStudioNative(entry, deps, headers, ctl.signal)
      if (native) return native
    }
    const res = await http.fetch(url, { method: 'GET', headers, signal: ctl.signal })
    if (res.status === 401 || res.status === 403) {
      return { available: false, reason: tr('El servidor pide una clave: pégala en los ajustes de IA.', 'The server asks for a key: paste it in AI settings.') }
    }
    if (res.status < 200 || res.status >= 300) return { available: false, reason: tr(`El servidor respondió ${res.status}.`, `The server responded ${res.status}.`) }
    const json = tryParseJSON(await res.text())
    const models = json === undefined ? [] : likelyChatModels(sortedUnique(modelIDs(json)))
    if (!models.length) return { available: false, reason: tr('El servidor está en marcha pero no tiene ningún modelo cargado.', 'The server is running but has no model loaded.'), models }
    return { available: true, models }
  } catch {
    return { available: false, reason: tr(`${entry.label} no está en marcha en este ordenador.`, `${entry.label} isn't running on this computer.`) }
  } finally {
    clearTimeout(timer)
  }
}

function isLocalEntry(e: ProviderEntry): boolean {
  return e.kind === 'ollama' || e.kind === 'lmstudio' || (e.kind === 'openai-compatible' && isLocalOrPrivateHost(hostOf(e.provider.baseURL)))
}

/** Comprobación sin red de un proveedor por API remoto. */
function apiAvailability(e: ProviderEntry): ProviderAvailability {
  try {
    baseURLParts(e.provider.baseURL)
  } catch (err) {
    return { available: false, reason: err instanceof AIError ? err.message : tr('Falta la dirección del servicio.', 'The service address is missing.') }
  }
  if (e.needsKey && !e.hasKey) return { available: false, reason: tr('Falta la clave de API.', 'The API key is missing.') }
  return { available: true }
}

async function probeEntry(e: ProviderEntry, deps: ProviderDeps, refresh: boolean): Promise<ProviderAvailability> {
  if (!e.enabled) return { available: false, reason: tr('Desactivado en los ajustes.', 'Disabled in settings.') }
  if (!e.supported) return { available: false, reason: tr('Esta versión de Aula aún no lo puede usar.', "This version of Aula can't use it yet.") }
  const reg = registry.get(e.kind)
  const remoteAPI = !reg && !isLocalEntry(e)
  if (remoteAPI) return apiAvailability(e)
  const key = cacheKey(e)
  const now = Date.now()
  const cached = availabilityCache.get(key)
  if (!refresh && cached) {
    if (cached.pending) return cached.pending
    if (cached.value && now - cached.at < cached.ttl) return cached.value
  }
  const run = async (): Promise<ProviderAvailability> => {
    try {
      if (reg?.probe) return await reg.probe(e.config, { provider: e.provider, deps })
      if (reg) return { available: true } // registrado sin comprobación: se da por bueno
      return await probeLocalServer(e, deps)
    } catch (err) {
      log.warn(`IA: no se pudo comprobar ${e.label}`, err)
      return { available: false, reason: err instanceof Error ? err.message : String(err) }
    }
  }
  const epoch = availabilityEpoch
  const pending = run()
  availabilityCache.set(key, { at: now, ttl: 0, pending })
  const value = await pending
  // Si se invalidó la caché mientras el sondeo estaba en vuelo, no guardamos el resultado obsoleto
  if (epoch === availabilityEpoch) {
    const ttl = reg?.probeTTLms ?? (value.available ? 60_000 : 15_000)
    availabilityCache.set(key, { at: Date.now(), ttl, value })
  }
  return value
}

export interface AvailabilityOptions {
  /** Volver a comprobar aunque haya un resultado reciente. */
  refresh?: boolean
  deps?: ProviderDeps
}

/** Todos los proveedores con su disponibilidad, del más preferido al menos (por prioridad). */
export async function listAvailableProviders(settings: AISettings = getSettings().ai, opts: AvailabilityOptions = {}): Promise<ProviderState[]> {
  const deps = opts.deps ?? {}
  const entries = providerEntries(settings, deps)
  const states = await Promise.all(entries.map(async (e): Promise<ProviderState> => {
    const a = await probeEntry(e, deps, opts.refresh === true)
    const s: ProviderState = { ...e, available: a.available }
    if (a.reason && !a.available) s.availability = a.reason
    if (a.models) s.models = a.models
    if (a.loadedModels) s.loadedModels = a.loadedModels
    return s
  }))
  return states.sort((a, b) => b.priority - a.priority)
}

/** El que se usaría en automático: el primero disponible por prioridad (prefiere modelos ya cargados en memoria). */
export function pickAutomatic(states: ProviderState[]): ProviderState | undefined {
  const ready = states.filter((s) => s.available && s.enabled && s.supported)
  return ready.find((s) => s.loadedModels === undefined || s.loadedModels.length > 0) ?? ready[0]
}

// MARK: Modelo activo

export interface ResolveOptions {
  /** Usar este proveedor (si no, el de los ajustes o el automático). */
  providerId?: string
  /** Otro modelo del proveedor. */
  model?: string
  /** Otro nivel de razonamiento ('auto' = el del proveedor). */
  reasoning?: string
  deps?: ProviderDeps
  /** Medir costes y aplicar el tope diario (por defecto, sí). */
  metered?: boolean
  meter?: CostMeter
  signal?: AbortSignal
}

export function noProviderError(): AIError {
  return new AIError('other', tr(
    `No hay ninguna IA lista para usar. Ve a ${settingsPath('ai', 'es')}: conecta tu suscripción de Claude o ChatGPT, pega una clave de API o usa un modelo en este ordenador.`,
    `No AI is ready to use. Go to ${settingsPath('ai', 'en')}: connect your Claude or ChatGPT subscription, paste an API key, or use a model on this computer.`
  ), { code: 'ai_no_provider' })
}

function unknownProviderError(id: string): AIError {
  return new AIError('other', tr(`El proveedor de IA «${id}» no existe. Elige otro en ${settingsPath('ai', 'es')}.`,
    `The AI provider “${id}” doesn’t exist. Choose another one in ${settingsPath('ai', 'en')}.`), { code: 'ai_no_provider' })
}

function unsupportedError(e: ProviderEntry): AIError {
  return new AIError('unsupported', tr(`Esta versión de Aula aún no puede usar «${e.label}». Elige otro proveedor en ${settingsPath('ai', 'es')}.`,
    `This version of Aula can’t use “${e.label}” yet. Choose another provider in ${settingsPath('ai', 'en')}.`))
}

/** Primer modelo de chat de un catálogo (los que admiten herramientas van primero). */
function firstUsable(models: ModelInfo[]): string | undefined {
  return models.find((m) => m.supportsTools !== false)?.id ?? models[0]?.id
}

/** El modelo que se enviará: el pedido, el configurado o, si no hay, el primero que ofrezca el proveedor. */
async function modelFor(state: ProviderEntry & { models?: string[] }, options: ResolveOptions): Promise<string> {
  const explicit = options.model?.trim()
  if (explicit) return explicit
  const configured = state.provider.model
  const isAPI = BUILTIN_KINDS.includes(state.kind) && !registry.has(state.kind)
  if (!isAPI) return configured
  // servidor local: si el modelo del preset no está, el primero que tenga cargado
  if (state.models?.length && (!configured || (isLocalEntry(state) && !state.models.includes(configured)))) return state.models[0]
  if (configured) return configured
  const cached = cachedCatalog(state.provider)
  const fromCache = cached ? firstUsable(cached.models) : undefined
  if (fromCache) return fromCache
  const catalog = await providerCatalog(state.provider, { deps: options.deps, signal: options.signal })
  const fromAPI = firstUsable(catalog.models)
  if (fromAPI) return fromAPI
  throw noModelError(state.provider)
}

/** Crea el modelo de un proveedor ya elegido. */
export async function createModelFor(state: ProviderEntry & { models?: string[] }, options: ResolveOptions = {}): Promise<ChatModel> {
  if (!state.supported) throw unsupportedError(state)
  if (state.needsKey && !state.hasKey) throw missingKeyError(state.provider)
  const deps = options.deps ?? {}
  const model = await modelFor(state, options)
  const reasoning = options.reasoning?.trim()
  const provider: ProviderConfig = { ...state.provider, model, ...(reasoning ? { reasoning } : {}) }
  const config: AIProviderConfig = { ...state.config, model, ...(reasoning ? { reasoning: reasoning as AIProviderConfig['reasoning'] } : {}) }
  const reg = registry.get(state.kind)
  const rawBase = reg ? reg.factory(config, { provider, deps }) : createAPIModel(provider, deps)
  const base = !reg && state.kind === 'lmstudio' ? wrapLMStudioAutoLoad(rawBase, provider, deps) : rawBase
  if (options.metered === false) return base
  const meter = options.meter
  return meteredModel(base, { id: state.id, kind: state.kind, label: state.label, baseURL: provider.baseURL, model }, meter ?? (() => costMeter()))
}

let override: (() => ChatModel) | null = null

/** Sustituye el modelo de toda la app (IA simulada de las pruebas: `AULA_FAKE_AI=1`). `null` lo quita. */
export function setModelOverride(factory: (() => ChatModel) | null): void {
  override = factory
}

/** El modelo que sustituye a todos, si hay uno. */
export function modelOverride(): ChatModel | undefined {
  return override ? override() : undefined
}

/**
 * El modelo que hay que usar ahora: el proveedor elegido en los ajustes (o `options.providerId`) o, en automático, el mejor
 * disponible. Lanza un `AIError` con código estable si no hay ninguno (`ai_no_provider`), falta la clave (`ai_missing_key`), no
 * hay modelo (`ai_no_model`) o el tipo no tiene implementación (`ai_unsupported`).
 */
export async function resolveActiveModel(settings: AISettings = getSettings().ai, options: ResolveOptions = {}): Promise<ChatModel> {
  if (override) return override()
  const id = options.providerId ?? settings.activeProvider
  if (id) {
    const entry = providerEntry(id, settings, options.deps)
    if (!entry) throw unknownProviderError(id)
    // un servidor local: se mira qué modelos tiene (rápido y en caché) para no pedir uno que no está
    const local = isLocalEntry(entry) && !registry.has(entry.kind) ? await probeEntry(entry, options.deps ?? {}, false) : undefined
    return createModelFor({ ...entry, ...(local?.models ? { models: local.models } : {}) }, options)
  }
  const states = await listAvailableProviders(settings, { deps: options.deps })
  const best = pickAutomatic(states)
  if (!best) throw noProviderError()
  return createModelFor(best, options)
}

/** Lo que se usaría ahora (sin crear el modelo): el proveedor y su estado, o `undefined`. */
export async function resolveActiveProvider(settings: AISettings = getSettings().ai, opts: AvailabilityOptions = {}): Promise<ProviderState | undefined> {
  const states = await listAvailableProviders(settings, opts)
  if (settings.activeProvider) return states.find((s) => s.id === settings.activeProvider)
  return pickAutomatic(states)
}

/** Niveles de razonamiento conocidos de un proveedor y modelo (vacío = no se puede elegir). */
export function reasoningFor(entry: ProviderEntry, model?: string): ReasoningCapabilities {
  return reasoningCapabilitiesFor(entry.provider, model) ?? reasoningCaps([])
}
