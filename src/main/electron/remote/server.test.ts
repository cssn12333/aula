// El servidor remoto de punta a punta (HTTP de verdad en 127.0.0.1): quién entra, qué puede pedir y qué recibe.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHmac } from 'node:crypto'
import { request } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { on: vi.fn(), handle: vi.fn() },
  net: { fetch: vi.fn() },
  protocol: { handle: vi.fn() }
}))

const KEY = 'k'.repeat(64)
let base = ''
let url = ''
let cookie = ''
let token = ''
let server: import('./server').RemoteServer
let devices: import('@main/services/remote/devices').DeviceRegistry
let seen: { method: string; args: unknown; device?: string }[] = []
/** A quién mandaría Aula ahora los datos (el aviso de la IA de terceros); vacío: a nadie, como en las pruebas de siempre. */
let recipients: { id: string; name: string; product?: string; uses: ('answers' | 'recordings')[] }[] = []

const get = (path: string, headers: Record<string, string> = {}): Promise<Response> => fetch(url + path, { headers, redirect: 'manual' })
/** Lee un flujo de eventos hasta que aparece `word`. */
const until = async (r: ReadableStreamDefaultReader<Uint8Array>, word: string): Promise<string> => {
  let text = ''
  while (!text.includes(word)) text += new TextDecoder().decode((await r.read()).value)
  return text
}
/** Lee un flujo de eventos hasta que el servidor lo cierra (si no lo cierra, la prueba se queda esperando y falla). */
const drain = async (r: ReadableStreamDefaultReader<Uint8Array>): Promise<string> => {
  let text = ''
  for (;;) {
    const { done, value } = await r.read()
    if (done) return text
    text += new TextDecoder().decode(value)
  }
}
const rpc = async (method: string, args?: unknown, headers: Record<string, string> = { cookie }): Promise<{ ok: boolean; value?: unknown; error?: { code: string } }> =>
  (await fetch(url + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ method, args }) })).json() as never

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'aula-remote-srv-'))
  const { setDataRoot } = await import('@main/services/paths')
  setDataRoot(join(base, 'Aula'))
  mkdirSync(join(base, 'Aula', 'Packs', 'curso', 'assets'), { recursive: true })
  writeFileSync(join(base, 'Aula', 'Packs', 'curso', 'assets', 'fig.png'), '0123456789')
  writeFileSync(join(base, 'Aula', 'settings.json'), '{"secreto":true}')
  const renderer = join(base, 'renderer')
  mkdirSync(join(renderer, 'assets'), { recursive: true })
  writeFileSync(join(renderer, 'index.html'), '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>Aula</title></head><body><div id="root"></div></body></html>')
  writeFileSync(join(renderer, 'assets', 'app.js'), 'console.log(1)')
  writeFileSync(join(renderer, 'assets', 'bundle.js'), 'export const x = ' + JSON.stringify('aula '.repeat(600)) + ';\n')

  const { handle } = await import('../rpc')
  const note = (method: string) => (args: unknown, ctx: { remote?: { deviceId: string } }) => { seen.push({ method, args, device: ctx.remote?.deviceId }); return { src: 'aula-asset://pack/curso/assets/fig.png' } }
  for (const m of ['courses.list', 'chat.send', 'create.addFiles', 'documents.import', 'settings.update', 'ai.setKey', 'ai.configure', 'ai.choose', 'ai.choices', 'lmstudio.setPort', 'lmstudio.load', 'memory.add', 'memory.forget', 'memory.clear', 'memory.export', 'data.deleteAll', 'data.exportAll', 'platforms.add']) handle(m as never, note(m) as never)

  const { DeviceRegistry } = await import('@main/services/remote/devices')
  const { UploadStore } = await import('@main/services/remote/uploads')
  const { userFiles } = await import('@main/services/userFiles')
  const { RemoteServer } = await import('./server')
  devices = new DeviceRegistry(join(base, 'devices.json'))
  server = new RemoteServer({ devices, uploads: new UploadStore(join(base, 'uploads'), { grant: (p) => userFiles.grant(p) }), rendererRoot: renderer, language: () => 'es', version: '9.9.9', proxyKey: KEY, aiRecipients: async () => recipients })
  url = `http://127.0.0.1:${await server.start()}`
})
afterAll(async () => { await server.stop() })

describe('servidor remoto', () => {
  it('solo responde a este ordenador o al proceso de Tailscale (con su clave)', async () => {
    // (fetch no deja cambiar la cabecera Host: con node:http)
    const status = (headers: Record<string, string>): Promise<number> => new Promise((resolve, reject) => {
      request(url + '/health', { headers }, (res) => { res.resume(); resolve(res.statusCode ?? 0) }).on('error', reject).end()
    })
    expect(await status({ host: 'evil.example' })).toBe(421) // otra página que apunta su nombre a 127.0.0.1
    expect(await status({ host: 'aula-mac', 'x-aula-proxy-key': 'otra' })).toBe(421)
    expect(await status({ host: 'aula-mac', 'x-aula-proxy-key': 'é'.repeat(KEY.length) })).toBe(421)
    expect(await status({ host: 'aula-mac', 'x-aula-proxy-key': KEY })).toBe(200)
    expect(await status({})).toBe(200)
  })
  it('demuestra al proceso de Tailscale que es Aula firmando su reto', async () => {
    const challenge = 'r'.repeat(32)
    const body = await (await get(`/health?challenge=${challenge}`)).json() as { app: string; version: string; proof?: { proxy: string } }
    expect(body).toMatchObject({ app: 'aula', version: '9.9.9' })
    expect(body.proof?.proxy).toBe(createHmac('sha256', KEY).update('aula-health:v1:' + challenge).digest('base64url'))
    expect((await (await get('/health?challenge=corto')).json() as { proof?: unknown }).proof).toBeUndefined()
  })
  it('sin vincular: la interfaz manda a /pair y no hay RPC, eventos, recursos ni subidas', async () => {
    const page = await get('/')
    expect([page.status, page.headers.get('location')]).toEqual([302, '/pair'])
    expect((await get('/pair')).headers.get('content-security-policy')).toContain("default-src 'none'")
    expect((await fetch(url + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"method":"courses.list"}' })).status).toBe(401)
    expect((await get('/events')).status).toBe(401)
    expect((await get('/asset/pack/curso/assets/fig.png')).status).toBe(401)
    expect((await fetch(url + `/upload/${'a'.repeat(32)}`, { method: 'PUT', headers: { 'x-aula-filename': 'a.txt' }, body: 'x' })).status).toBe(401)
    // los archivos de la interfaz (sin datos) sí: la página de vincular no los necesita, la app sí
    expect((await get('/assets/app.js')).status).toBe(200)
  })
  it('vincular: código equivocado no; el bueno deja una cookie HttpOnly y una ficha', async () => {
    const pair = (code: string, type = 'application/json'): Promise<Response> => fetch(url + '/pair/complete', { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify({ code, name: 'iPad de prueba', platform: 'ipad' }) })
    expect((await pair('000000')).status).toBe(403) // nadie pidió un código
    const { code } = devices.startPairing()
    expect((await pair(code, 'text/plain')).status).toBe(415) // un formulario de otra página no puede
    const res = await pair(code)
    const body = await res.json() as { ok: boolean; token: string; device: { name: string } }
    expect(body).toMatchObject({ ok: true, device: { name: 'iPad de prueba' } })
    const set = res.headers.get('set-cookie') ?? ''
    expect(set).toMatch(/^aula_device=.+; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Strict$/)
    cookie = set.split(';')[0]
    token = body.token
  })
  it('vinculado: recibe la interfaz con el puente delante y la política del servidor', async () => {
    const page = await get('/', { cookie })
    const html = await page.text()
    expect(page.status).toBe(200)
    expect(html).toMatch(/<head><meta name="viewport"[^>]+viewport-fit=cover">.*<script src="\/remote-bridge\.js"><\/script>/)
    // un solo «viewport» (el de la página de escritorio se quita), permitiendo zoom táctil (WCAG 1.4.4)
    expect(html.match(/name="viewport"/g)).toHaveLength(1)
    expect(html).not.toContain('maximum-scale=1')
    expect(html).not.toContain('user-scalable=no')
    expect(html).not.toContain('http-equiv')
    const csp = page.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("default-src 'self'")
    expect(csp).not.toContain('aula-asset')
    expect(await (await get('/remote-bridge.js')).text()).toContain('window.aula')
  })
  it('RPC: lo permitido llega (con el dispositivo y las direcciones reescritas); lo demás se niega sin llegar', async () => {
    seen = []
    expect(await rpc('courses.list')).toEqual({ ok: true, value: { src: '/asset/pack/curso/assets/fig.png' } })
    expect(seen[0]).toMatchObject({ method: 'courses.list' })
    expect(seen[0].device).toMatch(/^[0-9a-f]{12}$/)
    // también con la ficha en Authorization (la app nativa)
    expect((await rpc('courses.list', undefined, { authorization: `Bearer ${token}` })).ok).toBe(true)
    expect((await rpc('ai.setKey', { providerId: 'x', key: 'y' })).error?.code).toBe('forbidden')
    expect((await rpc('settings.update', { persistent: { enabled: true } })).ok).toBe(true)
    expect(await rpc('app.setTheme', { theme: 'dark' })).toEqual({ ok: true, value: null })
    expect((await rpc('course.inventado')).error?.code).toBe('unknown_method')
    expect(seen.map((s) => s.method)).toEqual(['courses.list', 'courses.list', 'settings.update'])
  })
  it('Ajustes desde el dispositivo: lo de uso diario llega tal cual; lo del Mac se niega sin llegar', async () => {
    seen = []
    const denied = async (method: string, args?: unknown): Promise<void> => expect((await rpc(method, args)).error?.code, `${method} ${JSON.stringify(args)}`).toBe('forbidden')
    // el idioma, el tema y las horas de silencio: sí
    expect((await rpc('settings.update', { general: { language: 'en', theme: 'dark' } })).ok).toBe(true)
    expect((await rpc('settings.update', { persistent: { quietHours: { from: '23:00', to: '07:00' } } })).ok).toBe(true)
    // un campo del Mac anula el cambio entero, aunque venga con uno bueno
    await denied('settings.update', { general: { theme: 'light' }, data: { memory: false } })
    await denied('settings.update', { ai: { providers: [{ id: 'custom', baseURL: 'https://malo.example/v1' }] } })
    await denied('settings.update', { ai: { dailyBudgetUSD: 0 } })
    await denied('settings.update', { platforms: { keepSignedIn: false } })
    await denied('settings.update', { persistent: { enabled: true, openAtLogin: true } })
    await denied('settings.update', { general: { cursor: 'system' } })
    await denied('settings.update', { general: { textScale: 3 } })
    await denied('settings.update')
    // la IA: elegir entre las listas, sí; configurar, dar una dirección o una clave, no
    expect((await rpc('ai.choices')).ok).toBe(true)
    expect((await rpc('ai.choose', { providerId: 'deepseek', model: 'deepseek-v4-pro' })).ok).toBe(true)
    await denied('ai.choose', { providerId: 'custom', baseURL: 'https://malo.example/v1', key: 'sk-1234567890abcdef' })
    await denied('ai.configure', { providerId: 'deepseek' })
    await denied('ai.setKey', { providerId: 'openai', key: 'sk-1234567890abcdef' })
    // la memoria: añadir y olvidar uno, sí; varios de golpe, borrarla entera o exportarla, no
    expect((await rpc('memory.add', { text: 'Me cuesta la trigonometría' })).ok).toBe(true)
    expect((await rpc('memory.forget', { ids: ['m1'] })).ok).toBe(true)
    await denied('memory.forget', { ids: ['m1', 'm2'] })
    await denied('memory.clear')
    await denied('memory.export')
    // los datos
    await denied('data.deleteAll')
    await denied('data.exportAll')
    expect(seen.map((s) => [s.method, s.args])).toEqual([
      ['settings.update', { general: { language: 'en', theme: 'dark' } }],
      ['settings.update', { persistent: { quietHours: { from: '23:00', to: '07:00' } } }],
      ['ai.choices', undefined],
      ['ai.choose', { providerId: 'deepseek', model: 'deepseek-v4-pro' }],
      ['memory.add', { text: 'Me cuesta la trigonometría' }],
      ['memory.forget', { ids: ['m1'] }]
    ])
  })
  it('eventos: lo que emite Aula llega por /events, una línea por evento', async () => {
    const res = await get('/events', { cookie })
    const reader = res.body!.getReader()
    const { emit } = await import('../rpc')
    emit('calendar.changed' as never, { cover: 'aula-asset://pack/curso/assets/fig.png' } as never)
    let text = ''
    while (!text.includes('calendar.changed')) text += new TextDecoder().decode((await reader.read()).value)
    expect(JSON.parse(text.trim())).toEqual({ event: 'calendar.changed', payload: { cover: '/asset/pack/curso/assets/fig.png' } })
    expect(server.listeners).toBe(1)
    await reader.cancel()
  })
  it('eventos: los comandos del menú del Mac (Ayuda → «Apoyar a Aula…», Ir → Hoy…) no llegan a los dispositivos', async () => {
    const reader = (await get('/events', { cookie })).body!.getReader()
    const { emit } = await import('../rpc')
    emit('app.command', { command: 'support' })
    emit('app.command', { command: 'goHome' })
    emit('calendar.changed' as never, {} as never)
    expect(await until(reader, 'calendar.changed')).not.toContain('app.command')
    await reader.cancel()
  })
  it('recursos: los del curso (con rangos) sí; salir de su carpeta, no', async () => {
    const whole = await get('/asset/pack/curso/assets/fig.png', { cookie })
    expect([whole.status, whole.headers.get('content-type'), await whole.text()]).toEqual([200, 'image/png', '0123456789'])
    const part = await get('/asset/pack/curso/assets/fig.png', { cookie, range: 'bytes=2-5' })
    expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-5/10', '2345'])
    expect(part.headers.get('content-security-policy')).toContain('sandbox')
    expect(part.headers.get('referrer-policy')).toBe('no-referrer')
    // formatos web activos (.html/.js) nunca se sirven inline same-origin: van como descarga aislada
    writeFileSync(join(base, 'Aula', 'Packs', 'curso', 'assets', 'evil.html'), '<script>alert(1)</script>')
    const htmlAsset = await get('/asset/pack/curso/assets/evil.html', { cookie })
    expect(htmlAsset.status).toBe(200)
    expect(htmlAsset.headers.get('content-type')).toBe('application/octet-stream')
    expect(htmlAsset.headers.get('content-disposition')).toBe('attachment')
    expect(htmlAsset.headers.get('content-security-policy')).toContain('sandbox')
    expect((await get('/asset/pack/curso/assets/fig.png', { cookie, range: 'bytes=50-60' })).status).toBe(416)
    for (const bad of ['/asset/pack/curso/%2e%2e/%2e%2e/settings.json', '/asset/pack/..%2f..%2fsettings.json', '/asset/settings.json', '/asset/pack/curso/assets/no-existe.png'])
      expect((await get(bad, { cookie })).status, bad).toBe(404)
  })
  it('subidas: el archivo del dispositivo llega a la app como una ruta del Mac permitida', async () => {
    const id = 'e'.repeat(32)
    const up = await fetch(url + `/upload/${id}`, { method: 'PUT', headers: { cookie, 'x-aula-filename': encodeURIComponent('apuntes fotosíntesis.md') }, body: '# Apuntes' })
    expect(up.status).toBe(200)
    expect((await fetch(url + `/upload/${'f'.repeat(32)}`, { method: 'PUT', headers: { cookie }, body: 'x' })).status).toBe(400) // sin nombre
    seen = []
    await rpc('create.addFiles', { paths: [`aula-upload://${id}/apuntes fotosíntesis.md`] })
    const path = (seen[0].args as { paths: string[] }).paths[0]
    expect(path).toMatch(/uploads[\\/][0-9a-f]{12}[\\/]e{32}[\\/]apuntes fotosíntesis\.md$/)
    const { userFiles } = await import('@main/services/userFiles')
    expect(() => userFiles.check([path])).not.toThrow()
  })
  it('el aviso de la IA de terceros: sin aceptarlo no llega nada a la IA; si la IA cambia, se vuelve a pedir', async () => {
    seen = []
    recipients = [{ id: 'anthropic', name: 'Anthropic', product: 'Claude', uses: ['answers'] }]
    const refused = await rpc('chat.send', { threadId: 't', text: 'hola' }) as { ok: boolean; error?: { code: string; details?: { needed: boolean; recipients: { id: string }[] } } }
    expect(refused.ok).toBe(false)
    expect(refused.error?.code).toBe('ai_consent')
    expect(refused.error?.details).toMatchObject({ needed: true, recipients: [{ id: 'anthropic' }] })
    expect((await rpc('settings.update', { persistent: { enabled: true } })).error?.code).toBe('ai_consent')
    // importar a Documentos puede transcribir una grabación con un tercero: también lo pide
    expect((await rpc('documents.import', { paths: [] })).error?.code).toBe('ai_consent')
    // reanudar «Aula siempre activa» o encender una de sus rutinas con IA, también (antes de llegar a las automatizaciones)
    expect((await rpc('automations.pause', { until: null })).error?.code).toBe('ai_consent')
    expect((await rpc('automations.setProactive', { patch: { morningBrief: true } })).error?.code).toBe('ai_consent')
    // lo que no va a la IA nunca se para
    expect((await rpc('courses.list')).ok).toBe(true)
    expect(await rpc('ai.consent')).toMatchObject({ ok: true, value: { needed: true } })
    // aceptar a otra empresa no vale
    expect((await rpc('ai.acceptConsent', { ids: ['openai'] })).error?.code).toBe('ai_consent')
    expect((await rpc('ai.acceptConsent', { ids: ['anthropic'], extra: 1 })).error?.code).toBe('invalid_args')
    expect(await rpc('ai.acceptConsent', { ids: ['anthropic'] })).toMatchObject({ ok: true, value: { needed: false } })
    expect((await rpc('chat.send', { threadId: 't', text: 'hola' })).ok).toBe(true)
    // otra IA: se vuelve a pedir
    recipients = [{ id: 'deepseek', name: 'DeepSeek', uses: ['answers'] }]
    expect((await rpc('chat.send', { threadId: 't', text: 'otra' })).error?.code).toBe('ai_consent')
    expect(seen.map((x) => x.method)).toEqual(['courses.list', 'chat.send'])
    // sin nadie a quien mandar (un modelo en el propio Mac), pasa
    recipients = []
    expect((await rpc('create.addFiles', { paths: [] })).ok).toBe(true)
  })
  it('comprime con gzip los recursos grandes cuando el cliente lo acepta', async () => {
    const raw = await new Promise<{ status: number; enc?: string; body: Buffer }>((resolve, reject) => {
      request(url + '/assets/bundle.js', { headers: { 'accept-encoding': 'gzip, deflate' } }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, enc: res.headers['content-encoding'], body: Buffer.concat(chunks) }))
      }).on('error', reject).end()
    })
    expect(raw.status).toBe(200)
    expect(raw.enc).toBe('gzip')
    expect(raw.body.length).toBeLessThan(300)
    expect(gunzipSync(raw.body).toString('utf8')).toContain('export const x = ')
  })
  it('al retirar el dispositivo, su cookie deja de valer', async () => {
    devices.revoke(devices.list()[0].id)
    expect((await fetch(url + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: '{"method":"courses.list"}' })).status).toBe(401)
    expect((await get('/', { cookie })).status).toBe(302)
  })
})

describe('servidor remoto de Aula como servidor (sin ventana)', () => {
  const ADMIN = 'a'.repeat(43)
  let srv: import('./server').RemoteServer
  let reg: import('@main/services/remote/devices').DeviceRegistry
  let surl = ''
  let links: boolean[] = []
  const call = async (method: string, args: unknown, c: string): Promise<{ ok: boolean; value?: unknown; error?: { code: string; message: string } }> =>
    (await fetch(surl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ method, args }) })).json() as never
  const link = async (owner: boolean): Promise<string> => {
    const { code } = reg.startPairing({ owner })
    const res = await fetch(surl + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: owner ? 'iPad' : 'Móvil', platform: owner ? 'ipad' : 'android' }) })
    const set = res.headers.get('set-cookie') ?? ''
    expect(set).toMatch(/^aula_device_abc123def456=.+; HttpOnly; SameSite=Strict$/)
    return set.split(';')[0]
  }

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aula-remote-headless-'))
    const renderer = join(dir, 'renderer')
    mkdirSync(renderer, { recursive: true })
    writeFileSync(join(renderer, 'index.html'), '<!doctype html><html><head><title>Aula</title></head><body></body></html>')
    const { DeviceRegistry } = await import('@main/services/remote/devices')
    const { UploadStore } = await import('@main/services/remote/uploads')
    const { RemoteServer } = await import('./server')
    reg = new DeviceRegistry(join(dir, 'devices.json'))
    srv = new RemoteServer({
      devices: reg, uploads: new UploadStore(join(dir, 'uploads'), { grant: () => true }), rendererRoot: renderer, language: () => 'es', version: '9.9.9', proxyKey: KEY,
      cookieName: 'aula_device_abc123def456', host: 'server',
      admin: { token: ADMIN, status: () => ({ server: true }), link: (owner) => { links.push(owner); return { code: '123456', owner } } }
    })
    surl = `http://127.0.0.1:${await srv.start()}`
  })
  afterAll(async () => { await srv.stop() })

  it('la consola del servidor: solo desde este ordenador, con su clave y nunca por la red privada', async () => {
    const admin = (path: string, headers: Record<string, string>, body?: unknown): Promise<Response> =>
      fetch(surl + path, body === undefined ? { headers } : { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    expect((await admin('/admin/status', {})).status).toBe(404)
    expect((await admin('/admin/status', { authorization: 'Bearer ' + 'b'.repeat(43) })).status).toBe(404)
    expect((await admin('/admin/status', { authorization: 'Bearer ' + ADMIN, 'x-aula-proxy-key': KEY })).status).toBe(404)
    expect(await (await admin('/admin/status', { authorization: 'Bearer ' + ADMIN })).json()).toEqual({ ok: true, value: { server: true } })
    links = []
    expect(await (await admin('/admin/link', { authorization: 'Bearer ' + ADMIN }, {})).json()).toEqual({ ok: true, value: { code: '123456', owner: true } })
    expect(await (await admin('/admin/link', { authorization: 'Bearer ' + ADMIN }, { owner: false })).json()).toEqual({ ok: true, value: { code: '123456', owner: false } })
    expect(links).toEqual([true, false])
  })
  it('la página de vincular habla del servidor, no del Mac', async () => {
    const html = await (await fetch(surl + '/pair')).text()
    expect(html).toContain('aula-server link')
    expect(html).not.toContain('En tu Mac')
  })
  it('el propietario hace de ventana (claves, dispositivos); un dispositivo normal no', async () => {
    seen = []
    const owner = await link(true)
    const phone = await link(false)
    const page = await (await fetch(surl + '/', { headers: { cookie: owner } })).text()
    expect(page).toContain('<meta name="aula-host" content="server"><meta name="aula-device" content="owner"><script src="/remote-bridge.js">')
    const plain = await (await fetch(surl + '/', { headers: { cookie: phone } })).text()
    expect(plain).toContain('<meta name="aula-host" content="server">')
    expect(plain).not.toContain('aula-device')
    expect((await call('ai.setKey', { providerId: 'deepseek', key: 'sk-1234567890abcdef' }, owner)).ok).toBe(true)
    expect((await call('ai.configure', { providerId: 'custom', baseURL: 'https://ia.example/v1' }, owner)).ok).toBe(true)
    expect((await call('memory.clear', undefined, owner)).ok).toBe(true)
    const no = await call('data.deleteAll', undefined, owner)
    expect(no.error).toMatchObject({ code: 'forbidden', message: expect.stringContaining('consola del servidor') })
    const phoneNo = await call('ai.setKey', { providerId: 'deepseek', key: 'sk-1234567890abcdef' }, phone)
    expect(phoneNo.error).toMatchObject({ code: 'forbidden', message: expect.stringContaining('propietario') })
    expect(seen.map((s) => s.method)).toEqual(['ai.setKey', 'ai.configure', 'memory.clear'])
  })
  const open = async (c: string): Promise<ReadableStreamDefaultReader<Uint8Array>> => (await fetch(surl + '/events', { headers: { cookie: c } })).body!.getReader()
  /** El dispositivo de una cookie («aula_device_…=<ficha>»). */
  const idOf = (c: string): string => reg.authenticate(decodeURIComponent(c.slice(c.indexOf('=') + 1)))!.id

  it('los eventos de los dispositivos (con sus códigos) solo llegan al propietario', async () => {
    const owner = await link(true)
    const phone = await link(false)
    const ro = await open(owner)
    const rp = await open(phone)
    const { emit } = await import('../rpc')
    emit('remote.changed' as never, { pairing: { code: '654321' } } as never)
    emit('calendar.changed' as never, {} as never)
    expect(await until(ro, 'calendar.changed')).toContain('654321')
    expect(await until(rp, 'calendar.changed')).not.toContain('654321')
    await ro.cancel()
    await rp.cancel()
  })
  it('un dispositivo retirado deja de recibir eventos y se le corta el flujo: ni el código del propietario que lo sustituye', async () => {
    const owner = await link(true)
    const phone = await link(false)
    const [ownerId, phoneId] = [idOf(owner), idOf(phone)]
    const ro = await open(owner)
    const rp = await open(phone)
    const { emit } = await import('../rpc')
    // retirado del registro y nada más: el evento siguiente ya no le llega, y su flujo se cierra
    reg.revoke(ownerId)
    emit('remote.changed' as never, { pairing: { code: '777777', owner: true } } as never)
    emit('calendar.changed' as never, { curso: 'secreto' } as never)
    const got = await drain(ro)
    expect(got).not.toContain('777777')
    expect(got).not.toContain('calendar.changed')
    // el otro, aún vinculado, sí lo recibió (sin el código: no es propietario)
    expect(await until(rp, 'calendar.changed')).not.toContain('777777')
    // «Retirar» (RemoteAccess.revoke) además lo corta en el acto, sin esperar a ningún evento
    reg.revoke(phoneId)
    srv.disconnect(phoneId)
    await drain(rp)
  })
  it('un dispositivo con la cookie de antes («aula_device») sigue entrando y recibe la de esta instalación', async () => {
    const t = reg.completePairing(reg.startPairing().code, 'iPad viejo', 'ipad').token
    const res = await fetch(surl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: `aula_device=${t}` }, body: '{"method":"courses.list"}' })
    expect((await res.json() as { ok: boolean }).ok).toBe(true)
    expect(res.headers.get('set-cookie')).toMatch(/^aula_device_abc123def456=/)
    // y una cookie de otra Aula (con otro nombre) no estorba: cada una lleva la suya
    const both = await fetch(surl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: `aula_device_ffffffffffff=otra; aula_device_abc123def456=${t}` }, body: '{"method":"courses.list"}' })
    expect((await both.json() as { ok: boolean }).ok).toBe(true)
  })
})

describe('servidor remoto en el Mac: sin propietarios, y una ficha caducada corta su flujo', () => {
  let srv: import('./server').RemoteServer
  let reg: import('@main/services/remote/devices').DeviceRegistry
  let murl = ''
  let now = Date.now()
  const pair = async (owner: boolean): Promise<string> => {
    const { code } = reg.startPairing({ owner })
    const res = await fetch(murl + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'iPad', platform: 'ipad' }) })
    return (res.headers.get('set-cookie') ?? '').split(';')[0]
  }
  const open = async (c: string): Promise<ReadableStreamDefaultReader<Uint8Array>> => (await fetch(murl + '/events', { headers: { cookie: c } })).body!.getReader()

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aula-remote-mac-'))
    const renderer = join(dir, 'renderer')
    mkdirSync(renderer, { recursive: true })
    writeFileSync(join(renderer, 'index.html'), '<!doctype html><html><head><title>Aula</title></head><body></body></html>')
    const { DeviceRegistry } = await import('@main/services/remote/devices')
    const { UploadStore } = await import('@main/services/remote/uploads')
    const { RemoteServer } = await import('./server')
    reg = new DeviceRegistry(join(dir, 'devices.json'), () => now)
    srv = new RemoteServer({ devices: reg, uploads: new UploadStore(join(dir, 'uploads'), { grant: () => true }), rendererRoot: renderer, language: () => 'es', version: '9.9.9', proxyKey: KEY })
    murl = `http://127.0.0.1:${await srv.start()}`
  })
  afterAll(async () => { await srv.stop() })

  it('un dispositivo marcado como propietario (la carpeta de datos de un servidor) es en el Mac un dispositivo más', async () => {
    const c = await pair(true)
    expect(reg.list()[0].owner).toBe(true)
    const page = await (await fetch(murl + '/', { headers: { cookie: c } })).text()
    expect(page).toContain('<script src="/remote-bridge.js">')
    expect(page).not.toContain('aula-device')
    seen = []
    const res = await (await fetch(murl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ method: 'ai.setKey', args: { providerId: 'deepseek', key: 'sk-1234567890abcdef' } }) })).json() as { ok: boolean; error?: { code: string; message: string } }
    expect(res.error).toMatchObject({ code: 'forbidden', message: expect.stringContaining('Mac') })
    expect(seen).toEqual([])
    // ni los avisos de los dispositivos (con el código que enseña la ventana)
    const r = await open(c)
    const { emit } = await import('../rpc')
    emit('remote.changed' as never, { pairing: { code: '424242' } } as never)
    emit('calendar.changed' as never, {} as never)
    expect(await until(r, 'calendar.changed')).not.toContain('424242')
    await r.cancel()
  })
  it('una ficha que pasa 90 días sin usarse deja de recibir eventos y su flujo se cierra', async () => {
    const { TOKEN_DAYS } = await import('@main/services/remote/devices')
    const r = await open(await pair(false))
    now += TOKEN_DAYS * 86_400_000 + 1
    const { emit } = await import('../rpc')
    emit('calendar.changed' as never, { curso: 'secreto' } as never)
    expect(await drain(r)).not.toContain('calendar.changed')
  })
})

describe('servidor remoto en Windows: mismos controles que en Mac, sin propietarios y textos de Windows', () => {
  let srv: import('./server').RemoteServer
  let reg: import('@main/services/remote/devices').DeviceRegistry
  let wurl = ''
  const pair = async (owner: boolean): Promise<string> => {
    const { code } = reg.startPairing({ owner })
    const res = await fetch(wurl + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Pixel', platform: 'android' }) })
    return (res.headers.get('set-cookie') ?? '').split(';')[0]
  }
  const open = async (c: string): Promise<ReadableStreamDefaultReader<Uint8Array>> => (await fetch(wurl + '/events', { headers: { cookie: c } })).body!.getReader()

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aula-remote-win-'))
    const renderer = join(dir, 'renderer')
    mkdirSync(renderer, { recursive: true })
    writeFileSync(join(renderer, 'index.html'), '<!doctype html><html><head><title>Aula</title></head><body></body></html>')
    const { DeviceRegistry } = await import('@main/services/remote/devices')
    const { UploadStore } = await import('@main/services/remote/uploads')
    const { RemoteServer } = await import('./server')
    reg = new DeviceRegistry(join(dir, 'devices.json'))
    srv = new RemoteServer({ devices: reg, uploads: new UploadStore(join(dir, 'uploads'), { grant: () => true }), rendererRoot: renderer, language: () => 'es', version: '9.9.9', proxyKey: KEY, host: 'windows' })
    wurl = `http://127.0.0.1:${await srv.start()}`
  })
  afterAll(async () => { await srv.stop() })

  it('acepta aula-windows solo con la clave del proxy y muestra la página de vincular de Windows', async () => {
    const status = (headers: Record<string, string>): Promise<number> => new Promise((resolve, reject) => {
      request(wurl + '/health', { headers }, (res) => { res.resume(); resolve(res.statusCode ?? 0) }).on('error', reject).end()
    })
    expect(await status({ host: 'aula-windows' })).toBe(421)
    expect(await status({ host: 'aula-windows', 'x-aula-proxy-key': 'otra' })).toBe(421)
    expect(await status({ host: 'aula-windows', 'x-aula-proxy-key': KEY })).toBe(200)
    const html = await (await fetch(wurl + '/pair')).text()
    expect(html).toContain('PC con Windows')
    expect(html).not.toContain('En tu Mac')
  })

  it('conserva la lista blanca y no concede rol de propietario a dispositivos en Windows', async () => {
    const c = await pair(true)
    const page = await (await fetch(wurl + '/', { headers: { cookie: c } })).text()
    expect(page).toContain('<meta name="aula-host" content="windows"><script src="/remote-bridge.js">')
    expect(page).not.toContain('aula-device')
    seen = []
    const denied = await (await fetch(wurl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ method: 'ai.setKey', args: { providerId: 'deepseek', key: 'sk-1234567890abcdef' } }) })).json() as { ok: boolean; error?: { code: string; message: string } }
    expect(denied.error).toMatchObject({ code: 'forbidden', message: expect.stringContaining('Windows') })
    const allowed = await (await fetch(wurl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ method: 'courses.list' }) })).json() as { ok: boolean }
    expect(allowed.ok).toBe(true)
    expect(seen.map((s) => s.method)).toEqual(['courses.list'])
    const r = await open(c)
    const { emit } = await import('../rpc')
    emit('remote.changed' as never, { pairing: { code: '989898' } } as never)
    emit('calendar.changed' as never, {} as never)
    expect(await until(r, 'calendar.changed')).not.toContain('989898')
    await r.cancel()
  })

  it('el permiso opcional manageAI en Windows habilita gestión de IA/LM Studio sin abrir plataformas ni borrado de datos', async () => {
    const c = await pair(false)
    const dev = reg.list().at(-1)!
    expect(reg.setManageAI(dev.id, true)).toBe(true)
    const page = await (await fetch(wurl + '/', { headers: { cookie: c } })).text()
    expect(page).toContain('<meta name="aula-ai-admin" content="1">')
    expect(page).not.toContain('aula-device')
    seen = []
    const okKey = await (await fetch(wurl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ method: 'ai.setKey', args: { providerId: 'deepseek', key: 'sk-1234567890abcdef' } }) })).json() as { ok: boolean }
    expect(okKey.ok).toBe(true)
    const okPort = await (await fetch(wurl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ method: 'lmstudio.setPort', args: { port: 1235 } }) })).json() as { ok: boolean }
    expect(okPort.ok).toBe(true)
    const deniedData = await (await fetch(wurl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ method: 'data.deleteAll' }) })).json() as { ok: boolean; error?: { code: string } }
    expect(deniedData.error?.code).toBe('forbidden')
    const deniedPlatform = await (await fetch(wurl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ method: 'platforms.add', args: { url: 'https://campus.example' } }) })).json() as { ok: boolean; error?: { code: string } }
    expect(deniedPlatform.error?.code).toBe('forbidden')
    expect(seen.map((s) => s.method)).toEqual(['ai.setKey', 'lmstudio.setPort'])
    // El evento dirigido de permisos llega solo al dispositivo concreto
    const r = await open(c)
    srv.notifyDevice(dev.id, 'remote.permissions', { manageAI: false })
    expect(await until(r, 'remote.permissions')).toContain('"manageAI":false')
    await r.cancel()
  })
})

describe('servidor remoto en Linux: textos de Linux y meta aula-host=linux', () => {
  let srv: import('./server').RemoteServer
  let reg: import('@main/services/remote/devices').DeviceRegistry
  let lurl = ''

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aula-remote-linux-'))
    const renderer = join(dir, 'renderer')
    mkdirSync(renderer, { recursive: true })
    writeFileSync(join(renderer, 'index.html'), '<!doctype html><html><head><title>Aula</title></head><body></body></html>')
    const { DeviceRegistry } = await import('@main/services/remote/devices')
    const { UploadStore } = await import('@main/services/remote/uploads')
    const { RemoteServer } = await import('./server')
    reg = new DeviceRegistry(join(dir, 'devices.json'))
    srv = new RemoteServer({ devices: reg, uploads: new UploadStore(join(dir, 'uploads'), { grant: () => true }), rendererRoot: renderer, language: () => 'es', version: '9.9.9', proxyKey: KEY, host: 'linux' })
    lurl = `http://127.0.0.1:${await srv.start()}`
  })
  afterAll(async () => { await srv.stop() })

  it('muestra la página de vincular de Linux, inyecta aula-host=linux y bloquea RPC de escritorio con texto de Linux', async () => {
    const pairHtml = await (await fetch(lurl + '/pair')).text()
    expect(pairHtml).toContain('equipo Linux')
    expect(pairHtml).not.toContain('En tu Mac')
    const { code } = reg.startPairing()
    const pairRes = await fetch(lurl + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Pixel', platform: 'android' }) })
    const c = (pairRes.headers.get('set-cookie') ?? '').split(';')[0]
    const page = await (await fetch(lurl + '/', { headers: { cookie: c } })).text()
    expect(page).toContain('<meta name="aula-host" content="linux"><script src="/remote-bridge.js">')
    const denied = await (await fetch(lurl + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', cookie: c }, body: JSON.stringify({ method: 'ai.setKey', args: { providerId: 'deepseek', key: 'sk-1234567890abcdef' } }) })).json() as { error?: { code: string; message: string } }
    expect(denied.error).toMatchObject({ code: 'forbidden', message: expect.stringContaining('Linux') })
  })
})
