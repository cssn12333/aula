// Pruebas del cliente de control de LM Studio (bucle local 127.0.0.1): estado con 0 modelos cargados, carga con
// perfiles y parámetros avanzados, descarga de memoria, puerto personalizado, token opcional, CLI `lms`, descargas y búsqueda.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultSettings, type AppSettings } from '@shared/settings'
import { MemorySecretStore } from '../secrets'
import { LMStudioService, loadPresetConfig, parseLMStudioPort } from './lmstudio'

interface MockRequest {
  method: string
  path: string
  headers: Record<string, string | string[] | undefined>
  body?: unknown
}

class FakeLMStudioServer {
  private server: Server | null = null
  port = 0
  requests: MockRequest[] = []
  requireToken?: string
  v1Enabled = true
  models: {
    key: string
    display_name: string
    type: 'llm' | 'vlm' | 'embedding'
    architecture?: string
    params_string?: string
    quantization?: { name: string }
    size_bytes?: number
    max_context_length?: number
    capabilities?: { trained_for_tool_use?: boolean; vision?: boolean; reasoning?: Record<string, unknown> }
    loaded_instances: { id: string; config?: Record<string, unknown> }[]
  }[] = [
    {
      key: 'qwen3-8b-instruct',
      display_name: 'Qwen 3 8B Instruct',
      type: 'llm',
      architecture: 'qwen3',
      params_string: '8B',
      quantization: { name: 'Q4_K_M' },
      size_bytes: 4_900_000_000,
      max_context_length: 32768,
      capabilities: { trained_for_tool_use: true, vision: false },
      loaded_instances: []
    },
    {
      key: 'gemma3-12b-vl',
      display_name: 'Gemma 3 12B VL',
      type: 'vlm',
      architecture: 'gemma3',
      params_string: '12B',
      quantization: { name: 'Q5_K_M' },
      size_bytes: 8_200_000_000,
      max_context_length: 65536,
      capabilities: { trained_for_tool_use: true, vision: true },
      loaded_instances: []
    },
    {
      key: 'nomic-embed-text',
      display_name: 'Nomic Embed',
      type: 'embedding',
      loaded_instances: []
    }
  ]
  jobs = new Map<string, { status: string; total_size_bytes?: number; downloaded_bytes?: number; bytes_per_second?: number }>()

  async start(): Promise<number> {
    this.server = createServer((req, res) => void this.handle(req, res))
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', () => resolve()))
    this.port = (this.server.address() as AddressInfo).port
    return this.port
  }

  async stop(): Promise<void> {
    if (!this.server) return
    const s = this.server
    this.server = null
    await new Promise<void>((resolve) => {
      s.close(() => resolve())
      s.closeAllConnections?.()
    })
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const raw = Buffer.concat(chunks).toString('utf8')
    let body: unknown
    if (raw) {
      try { body = JSON.parse(raw) } catch { body = raw }
    }
    const path = req.url ?? '/'
    const method = req.method ?? 'GET'
    this.requests.push({ method, path, headers: req.headers, body })

    if (this.requireToken && req.headers.authorization !== `Bearer ${this.requireToken}`) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'unauthorized' }))
      return
    }

    const send = (status: number, json: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(json))
    }

    if (method === 'GET' && path === '/api/v1/models') {
      if (!this.v1Enabled) return send(404, { error: 'not found' })
      return send(200, { models: this.models })
    }
    if (method === 'GET' && path === '/api/v0/models') {
      return send(200, {
        data: this.models.map((m) => ({
          id: m.key,
          type: m.type === 'embedding' ? 'embeddings' : m.type,
          state: m.loaded_instances.length > 0 ? 'loaded' : 'not-loaded',
          quantization: m.quantization?.name,
          max_context_length: m.max_context_length,
          capabilities: m.capabilities?.trained_for_tool_use ? ['tool_use'] : []
        }))
      })
    }
    if (method === 'POST' && path === '/api/v1/models/load') {
      if (!this.v1Enabled) return send(404, { error: 'not found' })
      const b = (body ?? {}) as Record<string, unknown>
      const row = this.models.find((m) => m.key === b.model)
      if (!row) return send(404, { error: 'model not found' })
      const instanceId = `${row.key}#${row.loaded_instances.length + 1}`
      const cfg: Record<string, unknown> = {}
      if (b.context_length !== undefined) cfg.context_length = b.context_length
      if (b.flash_attention !== undefined) cfg.flash_attention = b.flash_attention
      if (b.eval_batch_size !== undefined) cfg.eval_batch_size = b.eval_batch_size
      if (b.offload_kv_cache_to_gpu !== undefined) cfg.offload_kv_cache_to_gpu = b.offload_kv_cache_to_gpu
      if (b.num_experts !== undefined) cfg.num_experts = b.num_experts
      row.loaded_instances.push({ id: instanceId, config: cfg })
      return send(200, { instance_id: instanceId, load_config: cfg, load_time_seconds: 1.4 })
    }
    if (method === 'POST' && path === '/api/v1/models/unload') {
      const b = (body ?? {}) as Record<string, unknown>
      for (const m of this.models) m.loaded_instances = m.loaded_instances.filter((i) => i.id !== b.instance_id)
      return send(200, { instance_id: b.instance_id })
    }
    if (method === 'POST' && path === '/api/v1/models/download') {
      const b = (body ?? {}) as Record<string, unknown>
      const jobId = 'job-42'
      this.jobs.set(jobId, { status: 'downloading', total_size_bytes: 1_000_000, downloaded_bytes: 250_000, bytes_per_second: 50_000 })
      return send(200, { job_id: jobId, status: 'downloading', total_size_bytes: 1_000_000, downloaded_bytes: 0, model: b.model, quantization: b.quantization })
    }
    if (method === 'GET' && path.startsWith('/api/v1/models/download/status/')) {
      const jobId = decodeURIComponent(path.slice('/api/v1/models/download/status/'.length))
      const job = this.jobs.get(jobId)
      if (!job) return send(404, { error: 'no job' })
      return send(200, { job_id: jobId, ...job })
    }
    return send(404, { error: 'unknown' })
  }
}

describe('LMStudioService', () => {
  let srv: FakeLMStudioServer
  let settings: AppSettings
  let secrets: MemorySecretStore
  let cliCalls: { exe: string; args: string[] }[]

  beforeEach(async () => {
    srv = new FakeLMStudioServer()
    await srv.start()
    settings = defaultSettings()
    secrets = new MemorySecretStore()
    cliCalls = []
  })

  afterEach(async () => {
    await srv.stop()
  })

  function makeService(extra: Partial<ConstructorParameters<typeof LMStudioService>[0]> = {}) {
    return new LMStudioService({
      secrets,
      defaultPort: srv.port,
      getSettings: () => settings,
      updateSettings: (fn) => {
        settings = fn(structuredClone(settings))
        return settings
      },
      findApps: () => [{ kind: 'lmstudio', app: '/Applications/LM Studio.app', cli: '/mock/lms' }],
      runCLI: async (exe, args) => {
        cliCalls.push({ exe, args })
        return { stdout: Buffer.from('ok'), stderr: Buffer.alloc(0), exit: { code: 0 }, timedOut: false }
      },
      fetch: async () => new Response(JSON.stringify([
        { id: 'lmstudio-community/Qwen3-4B-GGUF', downloads: 9000, likes: 120, tags: ['gguf'] },
        { id: 'org/private-model', gated: true, tags: ['gguf'] }
      ]), { status: 200, headers: { 'content-type': 'application/json' } }),
      ...extra
    })
  }

  it('detecta LM Studio conectado incluso con 0 modelos cargados y expone los metadatos completos', async () => {
    const svc = makeService()
    const st = await svc.status()
    expect(st.connected).toBe(true)
    expect(st.needsKey).toBe(false)
    expect(st.apiVersion).toBe('v1')
    expect(st.port).toBe(srv.port)
    expect(st.loadedCount).toBe(0)
    const chat = st.models.filter((m) => m.isChat)
    expect(chat.map((m) => m.id)).toEqual(['gemma3-12b-vl', 'qwen3-8b-instruct'])
    expect(chat[1]).toMatchObject({
      label: 'Qwen 3 8B Instruct',
      loaded: false,
      architecture: 'qwen3',
      parameters: '8B',
      quantization: 'Q4_K_M',
      sizeBytes: 4_900_000_000,
      contextMax: 32768,
      tools: true,
      vision: false
    })
  })

  it('carga modelos con perfil y opciones avanzadas, activa en Aula si select:true, y descarga de memoria', async () => {
    const svc = makeService()
    const res = await svc.load({
      model: 'qwen3-8b-instruct',
      preset: 'balanced',
      contextLength: 24576,
      flashAttention: true,
      offloadKVCacheToGpu: true,
      select: true
    })
    expect(res.instanceId).toBe('qwen3-8b-instruct#1')
    expect(res.status.loadedCount).toBe(1)
    expect(settings.ai.activeProvider).toBe('lmstudio')
    expect(settings.ai.providers.find((p) => p.id === 'lmstudio')?.model).toBe('qwen3-8b-instruct')

    const loadReq = srv.requests.find((r) => r.path === '/api/v1/models/load')!
    expect(loadReq.body).toEqual({
      model: 'qwen3-8b-instruct',
      echo_load_config: true,
      context_length: 24576,
      flash_attention: true,
      eval_batch_size: 512,
      offload_kv_cache_to_gpu: true
    })

    // Cargar segundo modelo y descargar todos
    await svc.load({ model: 'gemma3-12b-vl', preset: 'low-memory' })
    expect((await svc.status()).loadedCount).toBe(2)
    const afterOne = await svc.unload({ model: 'qwen3-8b-instruct' })
    expect(afterOne.loadedCount).toBe(1)
    const afterAll = await svc.unload({ all: true })
    expect(afterAll.loadedCount).toBe(0)
  })

  it('cambia el puerto personalizado en 127.0.0.1, reinicia lms sin --bind 0.0.0.0 y rechaza puertos inválidos', async () => {
    const svc = makeService()
    expect(() => parseLMStudioPort(80)).toThrow()
    expect(() => parseLMStudioPort(70000)).toThrow()
    expect(() => parseLMStudioPort('1234')).toThrow()
    await expect(svc.setPort({ port: 443 })).rejects.toMatchObject({ code: 'invalid_args' })

    const st = await svc.setPort({ port: srv.port, restartServer: true })
    expect(st.connected).toBe(true)
    expect(settings.ai.providers.find((p) => p.id === 'lmstudio')?.baseURL).toBe(`http://127.0.0.1:${srv.port}/v1`)
    expect(cliCalls).toEqual([
      { exe: '/mock/lms', args: ['server', 'stop'] },
      { exe: '/mock/lms', args: ['server', 'start', '--port', String(srv.port)] }
    ])
    for (const c of cliCalls) expect(c.args.join(' ')).not.toContain('0.0.0.0')
  })

  it('usa el token guardado cuando LM Studio exige autenticación', async () => {
    srv.requireToken = 'lms-secret-token-1234'
    const svc = makeService()
    const denied = await svc.status()
    expect(denied.connected).toBe(false)
    expect(denied.needsKey).toBe(true)

    secrets.set('ai.key.lmstudio', 'lms-secret-token-1234')
    const ok = await svc.status()
    expect(ok.connected).toBe(true)
    expect(ok.needsKey).toBe(false)
  })

  it('inicia descargas con cuantización, consulta el progreso y busca en catálogo + Hugging Face', async () => {
    const svc = makeService()
    const started = await svc.download({ model: 'lmstudio-community/Qwen3-4B-GGUF', quantization: 'Q4_K_M' })
    expect(started).toMatchObject({ jobId: 'job-42', status: 'downloading', totalBytes: 1_000_000 })
    const progress = await svc.downloadStatus({ jobId: 'job-42' })
    expect(progress).toMatchObject({ jobId: 'job-42', status: 'downloading', downloadedBytes: 250_000, bytesPerSecond: 50_000 })

    const found = await svc.search({ query: 'qwen' })
    expect(found.some((r) => r.source === 'catalog')).toBe(true)
    expect(found.some((r) => r.id === 'lmstudio-community/Qwen3-4B-GGUF' && r.format === 'gguf')).toBe(true)
    expect(found.some((r) => r.id === 'org/private-model')).toBe(false)
  })

  it('usa respaldo /api/v0/models y lms CLI si /api/v1 no existe, y rechaza argumentos maliciosos', async () => {
    srv.v1Enabled = false
    const svc = makeService()
    const st = await svc.status()
    expect(st.connected).toBe(true)
    expect(st.apiVersion).toBe('v0')
    expect(st.models.filter((m) => m.isChat)).toHaveLength(2)

    await svc.load({ model: 'qwen3-8b-instruct', gpuOffload: 'max', contextLength: 8192 })
    expect(cliCalls[0]).toEqual({ exe: '/mock/lms', args: ['load', 'qwen3-8b-instruct', '--yes', '--context-length', '8192', '--gpu', 'max'] })

    await expect(svc.load({ model: '--evil-flag' })).rejects.toMatchObject({ code: 'invalid_args' })
    await expect(svc.load({ model: '../secret' })).rejects.toMatchObject({ code: 'invalid_args' })
    await expect(svc.load({ model: 'qwen3-8b-instruct', contextLength: 10 })).rejects.toMatchObject({ code: 'invalid_args' })
    await expect(svc.download({ model: 'a/b', quantization: '--bad' })).rejects.toMatchObject({ code: 'invalid_args' })
    expect(loadPresetConfig('low-memory', 2048).contextLength).toBe(2048)
  })

  it('impide activar LM Studio con select:true si está desactivado en el host y borra el token al cambiar de puerto', async () => {
    settings.ai.providers.push({ id: 'lmstudio', kind: 'lmstudio', label: 'LM Studio', baseURL: `http://127.0.0.1:${srv.port}/v1`, enabled: false })
    secrets.set('ai.key.lmstudio', 'tok-old-port')
    const svc = makeService()
    await expect(svc.load({ model: 'qwen3-8b-instruct', select: true })).rejects.toMatchObject({ code: 'forbidden' })
    // Cambiar de puerto borra la clave anterior para no filtrarla a otro servicio local
    await svc.setPort({ port: srv.port + 1 })
    expect(secrets.get('ai.key.lmstudio')).toBeNull()
  })
})
