// Tipos compartidos del control de LM Studio (estado, carga/descarga en memoria, puerto personalizado, búsqueda y descargas).
// Sin Node ni DOM: los usan el proceso principal y la interfaz (vía IPC).

export type LMStudioLoadPreset = 'low-memory' | 'balanced' | 'high-performance'

export interface LMStudioLoadConfig {
  contextLength?: number
  flashAttention?: boolean
  evalBatchSize?: number
  offloadKVCacheToGpu?: boolean
  numExperts?: number
  /** Fracción de capas en GPU ('auto' | 'max' | 'off' | 0..1; se aplica con `lms load --gpu` cuando está disponible). */
  gpuOffload?: 'auto' | 'max' | 'off' | number
}

export interface LMStudioModel {
  id: string
  label: string
  loaded: boolean
  instanceIds: string[]
  type: 'llm' | 'vlm' | 'embedding' | 'other'
  isChat: boolean
  architecture?: string
  parameters?: string
  quantization?: string
  sizeBytes?: number
  context?: number
  contextMax?: number
  tools?: boolean
  vision?: boolean
  thinking?: boolean
  loadConfig?: LMStudioLoadConfig
}

export interface LMStudioStatus {
  connected: boolean
  needsKey: boolean
  port: number
  baseURL: string
  apiVersion?: 'v1' | 'v0' | 'openai'
  cliAvailable: boolean
  appInstalled: boolean
  models: LMStudioModel[]
  loadedCount: number
  error?: string
}

export interface LMStudioLoadArgs {
  model: string
  preset?: LMStudioLoadPreset
  contextLength?: number
  flashAttention?: boolean
  evalBatchSize?: number
  offloadKVCacheToGpu?: boolean
  numExperts?: number
  gpuOffload?: 'auto' | 'max' | 'off' | number
  /** Si es `true`, también selecciona LM Studio con ese modelo como IA activa en Aula. */
  select?: boolean
}

export interface LMStudioLoadResult {
  model: string
  instanceId?: string
  loadConfig?: LMStudioLoadConfig
  loadTimeSec?: number
  status: LMStudioStatus
}

export interface LMStudioUnloadArgs {
  instanceId?: string
  model?: string
  all?: boolean
}

export interface LMStudioSetPortArgs {
  port: number
  /** Si está `lms` instalado, reinicia el servidor local en ese puerto (solo en 127.0.0.1). */
  restartServer?: boolean
}

export interface LMStudioServerActionArgs {
  action: 'start' | 'stop' | 'restart'
  port?: number
}

export interface LMStudioDownloadArgs {
  model: string
  quantization?: string
}

export interface LMStudioDownloadJob {
  jobId?: string
  status: 'downloading' | 'paused' | 'completed' | 'failed' | 'already_downloaded'
  totalBytes?: number
  downloadedBytes?: number
  bytesPerSecond?: number
  estimatedCompletion?: string
  error?: string
}

export interface LMStudioSearchResult {
  id: string
  name: string
  publisher?: string
  source: 'catalog' | 'huggingface'
  format?: 'gguf' | 'mlx' | 'other'
  parameters?: string
  quantizations?: string[]
  sizeBytes?: number
  downloads?: number
  likes?: number
  blurb?: string
  installed?: boolean
}
