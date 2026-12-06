// Cliente de la capa de IA para la interfaz (un solo sitio con los nombres de los métodos de IPC).
import type { AIProviderView, AIStatus, AITestResult, AICostsView, ModelCatalogView } from '@shared/ai/views'
import type {
  AgentsDetection,
  LMStudioDownloadArgs,
  LMStudioDownloadJob,
  LMStudioLoadArgs,
  LMStudioLoadResult,
  LMStudioSearchResult,
  LMStudioServerActionArgs,
  LMStudioSetPortArgs,
  LMStudioStatus,
  LMStudioUnloadArgs
} from '@shared/agents'
import { api } from './api'
import { settingsElsewhere, type DeviceRole } from './device'

const invoke = api.invoke as unknown as (m: string, a?: unknown) => Promise<unknown>

export const aiClient = {
  status: (refresh = false) => invoke('ai.status', refresh ? { refresh: true } : undefined) as Promise<AIStatus>,
  providers: (refresh = false) => invoke('ai.providers', refresh ? { refresh: true } : undefined) as Promise<AIProviderView[]>,
  setKey: (providerId: string, key: string) => invoke('ai.setKey', { providerId, key }) as Promise<AIProviderView[]>,
  removeKey: (providerId: string) => invoke('ai.removeKey', { providerId }) as Promise<AIProviderView[]>,
  configure: (args: { providerId: string | null; model?: string; reasoning?: string; baseURL?: string; key?: string; activate?: boolean }) => invoke('ai.configure', args) as Promise<AIStatus>,
  /** Las IA que ya están listas en el Mac (lo que se puede elegir desde un dispositivo). */
  choices: () => invoke('ai.choices') as Promise<AIProviderView[]>,
  /** Usar un proveedor o cambiar su modelo o su razonamiento (con el método que toca según quién lo pide: aiSelectMethod). */
  select: (args: { providerId: string; model?: string; reasoning?: string; activate?: boolean }) => invoke(aiSelectMethod(api.role, api.manageAI), args) as Promise<AIStatus>,
  models: (providerId: string, refresh = false) => invoke('ai.models', { providerId, refresh }) as Promise<ModelCatalogView>,
  test: (providerId: string) => invoke('ai.test', { providerId }) as Promise<AITestResult>,
  costs: () => invoke('ai.costs') as Promise<AICostsView>,
  detect: (refresh = false) => api.invoke('agents.detect', { refresh }) as Promise<AgentsDetection>
}

export const lmstudioClient = {
  status: (refresh = false) => invoke('lmstudio.status', { refresh }) as Promise<LMStudioStatus>,
  load: (args: LMStudioLoadArgs) => invoke('lmstudio.load', args) as Promise<LMStudioLoadResult>,
  unload: (args: LMStudioUnloadArgs) => invoke('lmstudio.unload', args) as Promise<LMStudioStatus>,
  setPort: (args: LMStudioSetPortArgs) => invoke('lmstudio.setPort', args) as Promise<LMStudioStatus>,
  server: (args: LMStudioServerActionArgs) => invoke('lmstudio.server', args) as Promise<LMStudioStatus>,
  download: (args: LMStudioDownloadArgs) => invoke('lmstudio.download', args) as Promise<LMStudioDownloadJob>,
  downloadStatus: (jobId: string) => invoke('lmstudio.downloadStatus', { jobId }) as Promise<LMStudioDownloadJob>,
  search: (query = '') => invoke('lmstudio.search', { query }) as Promise<LMStudioSearchResult[]>
}

/**
 * Con qué método se cambia la IA. Un dispositivo con solo lo de uso diario elige entre lo ya listo ('ai.choose', que
 * exige que el proveedor esté listo); la ventana, un propietario o un dispositivo con permiso `manageAI` ven el selector
 * completo y configuran con 'ai.configure'.
 */
export function aiSelectMethod(role: DeviceRole, manageAI = false): 'ai.choose' | 'ai.configure' {
  if (manageAI) return 'ai.configure'
  return settingsElsewhere(role) ? 'ai.choose' : 'ai.configure'
}

/** Proveedor probable a partir del prefijo de una clave pegada (para no preguntar). */
export function guessProviderFromKey(key: string): string | null {
  const k = key.trim()
  if (k.startsWith('sk-ant-')) return 'anthropic'
  if (k.startsWith('sk-or-')) return 'openrouter'
  if (k.startsWith('gsk_')) return 'groq'
  if (k.startsWith('AIza')) return 'gemini'
  if (k.startsWith('xai-')) return 'xai'
  if (k.startsWith('sk-proj-') || k.startsWith('sk-svcacct-')) return 'openai'
  if (/^sk-[a-f0-9]{32}$/.test(k)) return 'deepseek'
  if (k.startsWith('sk-')) return 'openai'
  return null
}
