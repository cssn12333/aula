// Extremo a extremo: LM Studio en puerto personalizado con 0 modelos cargados, carga/descarga remota desde un dispositivo
// móvil, sincronización entre escritorio y móvil, y concesión/revocación en vivo del permiso opcional «Administrar IA».
import { test, expect } from 'playwright/test'
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { go, homeWithDemoCourse, launch } from './helpers'

type Envelope = { ok: boolean; value?: unknown; error?: { code?: string; message?: string } }

function rawHttp(opts: {
  port: number
  method: string
  path: string
  headers?: Record<string, string>
  body?: string
}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((res, rej) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: opts.port, method: opts.method, path: opts.path, headers: opts.headers },
      (r) => {
        const chunks: Buffer[] = []
        r.on('data', (c: Buffer) => chunks.push(c))
        r.on('end', () => res({ status: r.statusCode ?? 0, headers: r.headers, body: Buffer.concat(chunks).toString('utf8') }))
      }
    )
    req.on('error', rej)
    if (opts.body !== undefined) req.write(opts.body)
    req.end()
  })
}

async function startFakeLMStudio(): Promise<{
  port: number
  loadedModels: () => string[]
  stop: () => Promise<void>
}> {
  const models = [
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
      loaded_instances: [] as { id: string; config?: Record<string, unknown> }[]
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
      loaded_instances: [] as { id: string; config?: Record<string, unknown> }[]
    }
  ]

  const server: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const raw = Buffer.concat(chunks).toString('utf8')
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    }

    if (req.method === 'GET' && req.url === '/api/v1/models') return send(200, { models })
    if (req.method === 'GET' && req.url === '/v1/models') {
      return send(200, { data: models.filter((m) => m.loaded_instances.length > 0).map((m) => ({ id: m.key })) })
    }
    if (req.method === 'POST' && req.url === '/api/v1/models/load') {
      const m = models.find((x) => x.key === body.model)
      if (!m) return send(404, { error: 'not found' })
      const instanceId = `${m.key}#1`
      m.loaded_instances = [{ id: instanceId, config: { context_length: body.context_length ?? 16384 } }]
      return send(200, { instance_id: instanceId, load_config: { context_length: body.context_length ?? 16384 }, load_time_seconds: 0.3 })
    }
    if (req.method === 'POST' && req.url === '/api/v1/models/unload') {
      for (const m of models) m.loaded_instances = m.loaded_instances.filter((i) => i.id !== body.instance_id)
      return send(200, { instance_id: body.instance_id })
    }
    if (req.method === 'POST' && req.url === '/api/v1/models/download') {
      return send(200, { job_id: 'e2e-dl-1', status: 'downloading', total_size_bytes: 500_000, downloaded_bytes: 100_000 })
    }
    if (req.method === 'GET' && req.url === '/api/v1/models/download/status/e2e-dl-1') {
      return send(200, { job_id: 'e2e-dl-1', status: 'completed', total_size_bytes: 500_000, downloaded_bytes: 500_000 })
    }
    return send(404, { error: 'unknown' })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as AddressInfo).port
  return {
    port,
    loadedModels: () => models.filter((m) => m.loaded_instances.length > 0).map((m) => m.key),
    stop: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections?.() })
  }
}

test('LM Studio en puerto personalizado (0 cargados), carga/descarga remota y permiso opcional manageAI', async () => {
  test.setTimeout(120_000)
  const fakeLms = await startFakeLMStudio()
  const home = homeWithDemoCourse()
  const { app, page } = await launch({ home, env: { AULA_FAKE_AI: '0' } })

  const call = async (method: string, args?: unknown): Promise<Record<string, unknown>> => {
    const r = (await page.evaluate(
      ([m, a]) => (globalThis as unknown as { aula: { invoke(m: unknown, a: unknown): Promise<unknown> } }).aula.invoke(m, a),
      [method, args] as const
    )) as Envelope
    if (!r.ok) throw new Error(`${method}: ${r.error?.message}`)
    return r.value as Record<string, unknown>
  }

  try {
    // 1. Configurar LM Studio en su puerto personalizado (≠ 1234) con 0 modelos cargados
    const lmsStatus = await call('lmstudio.setPort', { port: fakeLms.port })
    expect(lmsStatus.connected).toBe(true)
    expect(lmsStatus.port).toBe(fakeLms.port)
    expect(lmsStatus.loadedCount).toBe(0)
    expect((lmsStatus.models as { id: string }[]).map((m) => m.id)).toContain('qwen3-8b-instruct')

    // 2. Activar acceso remoto y emparejar un dispositivo móvil estándar (manageAI apagado por defecto)
    const enabled = await call('remote.setEnabled', { enabled: true })
    const remotePort = Number(new URL(enabled.localURL as string).port)
    const pairing = await call('remote.startPairing')
    const code = (pairing.pairing as { code: string }).code

    const pairRes = await rawHttp({
      port: remotePort,
      method: 'POST',
      path: '/pair/complete',
      headers: { host: `127.0.0.1:${remotePort}`, 'content-type': 'application/json' },
      body: JSON.stringify({ code, name: 'iPhone E2E', platform: 'iphone' })
    })
    const paired = JSON.parse(pairRes.body) as { ok: boolean; token: string; device: { id: string; manageAI?: boolean } }
    expect(paired.ok).toBe(true)
    expect(paired.device.manageAI).toBeUndefined()

    const mobileRpc = async (method: string, args?: unknown): Promise<Envelope> => {
      const r = await rawHttp({
        port: remotePort,
        method: 'POST',
        path: '/rpc',
        headers: { host: `127.0.0.1:${remotePort}`, authorization: `Bearer ${paired.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ method, args })
      })
      expect(r.status).toBe(200)
      return JSON.parse(r.body) as Envelope
    }

    // 3. Dispositivo normal: LM Studio con 0 modelos cargados SIGUE apareciendo en ai.choices y se puede cargar/descargar
    const choicesEnv = await mobileRpc('ai.choices')
    expect(choicesEnv.ok).toBe(true)
    const choices = choicesEnv.value as { id: string; models?: { id: string }[] }[]
    const lmsChoice = choices.find((c) => c.id === 'lmstudio')
    expect(lmsChoice).toBeDefined()
    expect(lmsChoice?.models?.map((m) => m.id)).toContain('qwen3-8b-instruct')

    // Sin permiso manageAI: cambiar puerto o descargar modelos nuevos se niega
    expect((await mobileRpc('lmstudio.setPort', { port: 1235 })).error?.code).toBe('forbidden')
    expect((await mobileRpc('lmstudio.download', { model: 'lmstudio-community/Qwen3-4B-GGUF' })).error?.code).toBe('forbidden')
    expect((await mobileRpc('ai.setKey', { providerId: 'openai', key: 'sk-test-1234567890abcdef' })).error?.code).toBe('forbidden')

    // Con permiso normal: cargar remotamente qwen3-8b-instruct y seleccionarlo (sincroniza con el host!)
    const loaded = await mobileRpc('lmstudio.load', { model: 'qwen3-8b-instruct', preset: 'balanced', select: true })
    expect(loaded.ok).toBe(true)
    expect(fakeLms.loadedModels()).toEqual(['qwen3-8b-instruct'])

    // Verificar sincronización en el escritorio
    const desktopStatus = await call('ai.status')
    expect(desktopStatus.activeProvider).toBe('lmstudio')
    expect((desktopStatus.resolved as { model: string }).model).toBe('qwen3-8b-instruct')

    // Descargar de memoria remotamente desde el móvil
    const unloaded = await mobileRpc('lmstudio.unload', { model: 'qwen3-8b-instruct' })
    expect(unloaded.ok).toBe(true)
    expect(fakeLms.loadedModels()).toEqual([])

    // 4. Conceder permiso opcional manageAI desde el escritorio
    const permOn = await call('remote.setDevicePermissions', { id: paired.device.id, manageAI: true })
    expect((permOn.devices as { id: string; manageAI?: boolean }[]).find((d) => d.id === paired.device.id)?.manageAI).toBe(true)

    const mobileHtml = await rawHttp({
      port: remotePort,
      method: 'GET',
      path: '/',
      headers: { host: `127.0.0.1:${remotePort}`, authorization: `Bearer ${paired.token}` }
    })
    expect(mobileHtml.body).toContain('<meta name="aula-ai-admin" content="1">')

    // Ahora el móvil SÍ puede iniciar descargas en el host y configurar el puerto de LM Studio
    const dlStart = await mobileRpc('lmstudio.download', { model: 'lmstudio-community/Qwen3-4B-GGUF', quantization: 'Q4_K_M' })
    expect(dlStart.ok).toBe(true)
    expect((dlStart.value as { jobId: string }).jobId).toBe('e2e-dl-1')
    const dlDone = await mobileRpc('lmstudio.downloadStatus', { jobId: 'e2e-dl-1' })
    expect(dlDone.ok).toBe(true)
    expect((dlDone.value as { status: string }).status).toBe('completed')

    // Pero sigue SIN poder borrar datos ni añadir plataformas
    expect((await mobileRpc('data.deleteAll')).error?.code).toBe('forbidden')
    expect((await mobileRpc('platforms.add', { url: 'https://campus.example' })).error?.code).toBe('forbidden')

    // 5. Revocar manageAI: pierde acceso administrativo inmediatamente
    await call('remote.setDevicePermissions', { id: paired.device.id, manageAI: false })
    expect((await mobileRpc('lmstudio.setPort', { port: 1235 })).error?.code).toBe('forbidden')

    // 6. Verificar en la UI real de Ajustes → Tu IA que el panel de LM Studio muestra el puerto y los modelos
    await go(page, { name: 'settings', section: 'ai' })
    await expect(page.getByText('LM Studio', { exact: true }).first()).toBeVisible({ timeout: 10_000 })
    const manageBtn = page.getByRole('button', { name: /Manage models|Gestionar modelos/i })
    await expect(manageBtn).toBeVisible({ timeout: 10_000 })
    await manageBtn.click()
    await expect(page.getByTestId('lmstudio-panel')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('lmstudio-model-qwen3-8b-instruct')).toBeVisible({ timeout: 10_000 })
  } finally {
    await app.close()
    await fakeLms.stop()
  }
})
