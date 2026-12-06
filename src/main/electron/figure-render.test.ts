import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pngChunk, pngFixture } from '@main/services/figures/testing'
import type { DrawingRenderSceneV1 } from '@shared/figuresDrawing'
import { chartSceneFixture, diagramSceneFixture } from '@engine/figures/testing'
import { FIGURE_LIMITS } from '@shared/figures'

const state = vi.hoisted(() => ({ screenshot: undefined as unknown, screenshotGate: undefined as Promise<void> | undefined, attachError: false, alreadyAttached: false, screenshotError: false, windows: [] as unknown[], sessions: [] as unknown[], normalized: 'good', displayScale: 2, calibrationFailures: 0, calls: [] as string[], renderInputs: [] as unknown[], layoutWidth: 100, layoutHeight: 80, renderGate: undefined as Promise<void> | undefined, cleanup: vi.fn(async () => undefined) }))
vi.mock('@main/services/figures/render-assets', async original => ({ ...await original<object>(), loadFigureAssets: async () => new Map([['figure-render.html', { file: '/fixture/figure-render.html', mime: 'text/html' }], ['assets/scene.js', { file: '/fixture/assets/scene.js', mime: 'text/javascript' }]]) }))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeSession extends EventEmitter {
    permissionCheck?: () => boolean
    permissionRequest?: (wc: unknown, permission: string, callback: (allowed: boolean) => void) => void
    media?: (request: unknown, callback: (streams: unknown) => void) => void
    request?: (details: { url: string; method: string; resourceType: string }, callback: (result: { cancel: boolean }) => void) => void
    protocol = { handle: vi.fn() }
    webRequest = { onBeforeRequest: (fn: FakeSession['request']) => { this.request = fn } }
    setDevicePermissionHandler = vi.fn()
    setPermissionCheckHandler(fn: FakeSession['permissionCheck']): void { this.permissionCheck = fn }
    setPermissionRequestHandler(fn: FakeSession['permissionRequest']): void { this.permissionRequest = fn }
    setDisplayMediaRequestHandler(fn: FakeSession['media']): void { this.media = fn }
    clearStorageData = state.cleanup
    clearCache = vi.fn(async () => undefined)
    closeAllConnections = vi.fn(async () => undefined)
  }
  class FakeDebugger extends EventEmitter {
    attached = state.alreadyAttached
    constructor(private readonly size: () => { width: number; height: number }) { super() }
    isAttached(): boolean { return this.attached }
    attach(version: string): void {
      state.calls.push('attach'); expect(version).toBe('1.3')
      if (state.attachError) throw new Error('Attach failed')
      this.attached = true
    }
    detach(): void { state.calls.push('detach'); this.attached = false; this.emit('detach', {}, 'target closed') }
    async sendCommand(method: string, params: unknown): Promise<unknown> {
      state.calls.push('screenshot')
      expect(this.attached).toBe(true)
      expect(method).toBe('Page.captureScreenshot')
      expect(params).toEqual({ format: 'png', fromSurface: true, captureBeyondViewport: false })
      await state.screenshotGate
      if (state.screenshotError) throw new Error('Screenshot failed')
      return state.screenshot ?? { data: pngFixture({ ...this.size(), before: [pngChunk('iCCP', Buffer.from('private-ICC'))] }).toString('base64') }
    }
  }
  class FakeWindow extends EventEmitter {
    destroyed = false
    width = 128; height = 128
    options: Record<string, unknown>
    captures: Array<{ rect: unknown; opts: unknown }> = []
    webContents = Object.assign(new EventEmitter(), {
      debugger: new FakeDebugger(() => ({ width: this.width * 2, height: this.height * 2 })),
      setWindowOpenHandler: vi.fn(),
      executeJavaScript: async (script: string) => {
        if (script.startsWith('Boolean')) return true
        if (script.startsWith('new Promise')) { state.calls.push('paint'); return undefined }
        const match = /^window\.aulaFigureRender\.(\w+)\(([\s\S]*)\)$/.exec(script)!
        const args = JSON.parse(match[2]) as Record<string, unknown>; state.calls.push(match[1])
        if (match[1] === 'render') { state.renderInputs.push(args); await state.renderGate; return { bounds: { x: -2, y: -2, width: 100, height: 80 }, layoutWidth: state.layoutWidth, layoutHeight: state.layoutHeight } }
        if (match[1] === 'resize') return { width: args.width, height: args.height }
        const native = Buffer.from(args.data as string, 'base64')
        expect(native.includes(Buffer.from('iCCP'))).toBe(true)
        const data = state.normalized === 'icc' ? native : pngFixture({ width: args.width as number, height: args.height as number })
        return { data: data.toString('base64'), width: args.width, height: args.height }
      },
      capturePage: async (rect: { width: number; height: number }, opts: unknown) => {
        state.calls.push('capture'); this.captures.push({ rect, opts })
        if (rect.width === 128 && rect.height === 128 && state.calibrationFailures > 0) { state.calibrationFailures--; throw new Error('UnknownVizError') }
        const width = rect.width * 2, height = rect.height * 2
        return { isEmpty: () => false, getSize: () => ({ width, height }), toPNG: () => pngFixture({ width, height, before: [pngChunk('iCCP', Buffer.from('private-ICC'))] }) }
      }
    })
    constructor(options: Record<string, unknown>) { super(); this.options = options; state.windows.push(this) }
    isDestroyed(): boolean { return this.destroyed }
    destroy(): void { this.destroyed = true; this.webContents.emit('destroyed') }
    async loadURL(): Promise<void> { state.calls.push('load'); this.emit('ready-to-show') }
    setContentSize(width: number, height: number): void { state.calls.push('resizeWindow'); this.width = width; this.height = height }
    getBounds(): { x: number; y: number; width: number; height: number } { return { x: 0, y: 0, width: this.width, height: this.height } }
    getContentSize(): [number, number] { return [this.width, this.height] }
  }
  const screen = Object.assign(new EventEmitter(), { getDisplayMatching: () => ({ id: 1, scaleFactor: 2 }), getAllDisplays: () => [{ id: 1, scaleFactor: state.displayScale, bounds: { x: 0, y: 0, width: 1280, height: 900 } }] })
  return { BrowserWindow: FakeWindow, screen, session: { fromPartition: (name: string, opts: unknown) => { expect(name).not.toMatch(/^persist:/); expect(opts).toEqual({ cache: false }); const session = new FakeSession(); state.sessions.push(session); return session }, get defaultSession() { throw new Error('Default session forbidden') } } }
})
class Owner extends EventEmitter { isDestroyed(): boolean { return false } }
const scene = (): DrawingRenderSceneV1 => ({ version: 1, canvas: { width: 100, height: 80 }, metrics: { pixelWidth: 100, layoutWidth: 100, textK: 1, unitsPerPx: 1, rootFontPx: 16, bodyFont: 'sans', bodyItalic: false, cssZoom: 1 }, appearance: { theme: 'light', language: 'es', direction: 'ltr', palette: { paper: '#ffffff', text: '#000000', text2: '#111111', text3: '#222222', brick: '#aa2211', accent: '#aa2211', link: '#aa2211' } }, items: [], output: { scale: 2 } })
beforeEach(() => { vi.resetModules(); vi.stubEnv('ELECTRON_RENDERER_URL', ''); state.windows = []; state.sessions = []; state.calls = []; state.renderInputs = []; state.layoutWidth = 100; state.layoutHeight = 80; state.renderGate = undefined; state.normalized = 'good'; state.displayScale = 2; state.calibrationFailures = 0; state.screenshot = undefined; state.screenshotGate = undefined; state.attachError = false; state.alreadyAttached = false; state.screenshotError = false; state.cleanup.mockClear() })

describe('pipeline aislado de figuras', () => {
  it('contrasta el layout aislado con el ancho CSS, conservando la medida original de preparación', async () => {
    const { renderDrawingPng } = await import('./figure-render')
    const nested = scene(); nested.metrics.pixelWidth = 200; nested.metrics.unitsPerPx = .5
    await expect(renderDrawingPng({ jobId: 'nested', scene: nested }, new Owner())).resolves.toMatchObject({ width: 200, height: 160 })
    const wrongLayout = scene(); wrongLayout.metrics.layoutWidth = 120
    await expect(renderDrawingPng({ jobId: 'wrong-layout', scene: wrongLayout }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
  })
  it('calibra antes de crecer, normaliza ICC en entry y valida PNG limpio antes de responder', async () => {
    const { renderDrawingPng } = await import('./figure-render')
    const result = await renderDrawingPng({ jobId: 'one', scene: scene() }, new Owner())
    expect(result).toMatchObject({ width: 200, height: 160 }); expect(Buffer.from(result.data).includes(Buffer.from('iCCP'))).toBe(false)
    expect(state.calls).toEqual(['load', 'render', 'capture', 'resizeWindow', 'resize', 'attach', 'screenshot', 'normalize', 'detach'])
    const win = state.windows[0] as { destroyed: boolean; options: { show: boolean; webPreferences: Record<string, unknown> }; captures: Array<{ rect: unknown; opts: unknown }>; webContents: { debugger: { isAttached(): boolean; listenerCount(event: string): number } } }
    expect(win.destroyed).toBe(true); expect(win.options).toMatchObject({ show: false, width: 128, height: 128, useContentSize: true, frame: false, thickFrame: false })
    expect(win.options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: false })
    expect(win.options.webPreferences).not.toHaveProperty('preload')
    expect(win.captures).toHaveLength(1); expect(win.captures[0].rect).toEqual({ x: 0, y: 0, width: 128, height: 128 })
    expect(win.webContents.debugger.isAttached()).toBe(false); expect(win.webContents.debugger.listenerCount('detach')).toBe(0)
    expect(win.captures.every(c => JSON.stringify(c.opts) === JSON.stringify({ stayHidden: true, stayAwake: false }))).toBe(true)
    expect(state.cleanup).toHaveBeenCalledTimes(1)
    await renderDrawingPng({ jobId: 'two', scene: scene() }, new Owner())
    expect(state.sessions).toHaveLength(1); expect(state.cleanup).toHaveBeenCalledTimes(2)
    expect(state.renderInputs[0]).toEqual({ kind: 'drawing', scene: scene() })
  })
  it('Diagram comparte sesión aislada, calibración, normalización y validación estricta con Drawing', async () => {
    const { renderDrawingPng, renderDiagramPng } = await import('./figure-render')
    const diagram = diagramSceneFixture()
    await expect(renderDiagramPng({ jobId: 'diagram', scene: diagram }, new Owner())).resolves.toMatchObject({ width: 200, height: 160 })
    expect(state.renderInputs[0]).toEqual({ kind: 'diagram', scene: diagram })
    expect(state.calls).toEqual(['load', 'render', 'capture', 'resizeWindow', 'resize', 'attach', 'screenshot', 'normalize', 'detach'])
    await renderDrawingPng({ jobId: 'drawing', scene: scene() }, new Owner())
    expect(state.sessions).toHaveLength(1); expect(state.cleanup).toHaveBeenCalledTimes(2)
    expect(state.windows.every(win => (win as { destroyed: boolean }).destroyed)).toBe(true)
  })
  it('Chart conserva su DTO de presentación y comparte la única sesión con Drawing/Diagram', async () => {
    const { renderDrawingPng, renderDiagramPng, renderChartPng } = await import('./figure-render')
    const chart = chartSceneFixture()
    await expect(renderChartPng({ jobId: 'chart', scene: chart }, new Owner())).resolves.toMatchObject({ width: 200, height: 160 })
    expect(state.renderInputs[0]).toEqual({ kind: 'chart', scene: chart })
    expect(state.calls).toEqual(['load', 'render', 'capture', 'resizeWindow', 'resize', 'attach', 'screenshot', 'normalize', 'detach'])
    await renderDiagramPng({ jobId: 'diagram', scene: diagramSceneFixture() }, new Owner())
    await renderDrawingPng({ jobId: 'drawing', scene: scene() }, new Owner())
    expect(state.sessions).toHaveLength(1); expect(state.cleanup).toHaveBeenCalledTimes(3)
    expect(state.windows.every(win => (win as { destroyed: boolean }).destroyed)).toBe(true)
    const options = (state.windows[0] as { options: { webPreferences: Record<string, unknown> } }).options
    expect(options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: false })
    expect(options.webPreferences).not.toHaveProperty('preload')
  })
  it('Chart rechaza metadata y otras familias antes de crear ventana; un layout alterado nunca se captura', async () => {
    const { renderChartPng, renderDiagramPng } = await import('./figure-render')
    await expect(renderChartPng({ jobId: 'diagram-as-chart', scene: diagramSceneFixture() }, new Owner())).rejects.toMatchObject({ code: 'invalid_args' })
    await expect(renderDiagramPng({ jobId: 'chart-as-diagram', scene: chartSceneFixture() }, new Owner())).rejects.toMatchObject({ code: 'invalid_args' })
    await expect(renderChartPng({ jobId: 'source', scene: { ...chartSceneFixture(), series: [] } }, new Owner())).rejects.toMatchObject({ code: 'invalid_args' })
    const large = chartSceneFixture(); large.canvas.height = 16_385
    await expect(renderChartPng({ jobId: 'large', scene: large }, new Owner())).rejects.toMatchObject({ code: 'too_large' })
    expect(state.windows).toHaveLength(0)
    state.layoutHeight = 81
    await expect(renderChartPng({ jobId: 'layout', scene: chartSceneFixture() }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
    expect(state.calls).not.toContain('resizeWindow')
    expect((state.windows[0] as { destroyed: boolean }).destroyed).toBe(true)
  })
  it('Chart no crea otra cola y conserva cancelación por dueño y reintento', async () => {
    const { renderChartPng, renderDiagramPng, cancelFigureRender } = await import('./figure-render')
    let release!: () => void
    state.renderGate = new Promise<void>(resolve => { release = resolve })
    const owner = new Owner(), other = new Owner(), pending = renderChartPng({ jobId: 'chart', scene: chartSceneFixture() }, owner)
    const rejected = expect(pending).rejects.toMatchObject({ code: 'cancelled' })
    await vi.waitFor(() => expect(state.calls).toContain('render'))
    await expect(renderDiagramPng({ jobId: 'other', scene: diagramSceneFixture() }, other)).rejects.toMatchObject({ code: 'busy' })
    cancelFigureRender({ jobId: 'chart' }, other)
    expect((state.windows[0] as { destroyed: boolean }).destroyed).toBe(false)
    cancelFigureRender({ jobId: 'chart' }, owner)
    await rejected
    release(); state.renderGate = undefined
    await expect(renderChartPng({ jobId: 'retry', scene: chartSceneFixture() }, owner)).resolves.toMatchObject({ width: 200, height: 160 })
  })
  it('rechaza DTO de otra clase y layout Diagram incoherente antes de ampliar superficies', async () => {
    const { renderDrawingPng, renderDiagramPng } = await import('./figure-render')
    await expect(renderDiagramPng({ jobId: 'drawing-as-diagram', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'invalid_args' })
    await expect(renderDrawingPng({ jobId: 'diagram-as-drawing', scene: diagramSceneFixture() }, new Owner())).rejects.toMatchObject({ code: 'invalid_args' })
    const inherited = Object.assign(Object.create({}), { jobId: 'prototype', scene: diagramSceneFixture() })
    await expect(renderDiagramPng(inherited, new Owner())).rejects.toMatchObject({ code: 'invalid_args' })
    expect(state.windows).toHaveLength(0)
    state.layoutHeight = 81
    await expect(renderDiagramPng({ jobId: 'layout', scene: diagramSceneFixture() }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
    expect(state.calls).not.toContain('resizeWindow')
    expect((state.windows[0] as { destroyed: boolean }).destroyed).toBe(true)
  })
  it.each([
    { data: '', extra: true }, { data: 42 }, { data: 'AA=A' }, { data: 'AAB=' }, { data: 'AB==' },
    { data: pngFixture({ width: 202, height: 160 }).toString('base64') }
  ])('rechaza la respuesta CDP inválida antes de normalizar: %j', async response => {
    state.screenshot = response
    const { renderDrawingPng } = await import('./figure-render')
    await expect(renderDrawingPng({ jobId: 'bad-cdp', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
    expect(state.calls).not.toContain('normalize'); expect(state.calls.at(-1)).toBe('detach')
    expect((state.windows[0] as { destroyed: boolean }).destroyed).toBe(true)
  })
  it('no se apropia de un debugger adjunto y limpia attach/send fallidos', async () => {
    const { renderDrawingPng } = await import('./figure-render')
    state.alreadyAttached = true
    await expect(renderDrawingPng({ jobId: 'attached', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
    expect(state.calls).not.toContain('attach'); expect(state.calls).not.toContain('detach')
    state.alreadyAttached = false; state.attachError = true; state.calls = []
    await expect(renderDrawingPng({ jobId: 'attach-error', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
    expect(state.calls).not.toContain('screenshot')
    state.attachError = false; state.screenshotError = true; state.calls = []
    await expect(renderDrawingPng({ jobId: 'send-error', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
    expect(state.calls.at(-1)).toBe('detach')
    expect(state.windows.every(win => (win as { destroyed: boolean }).destroyed)).toBe(true)
  })
  it('aplica presupuesto base64 y límites PNG antes de enviar bytes al normalizador', async () => {
    const { renderDrawingPng } = await import('./figure-render')
    for (const data of ['A'.repeat(Math.ceil(FIGURE_LIMITS.maxPngBytes / 3) * 4 + 4), Buffer.from('not a PNG').toString('base64'), pngFixture({ width: FIGURE_LIMITS.maxDimension + 1, height: 1 }).toString('base64')]) {
      state.screenshot = { data }; state.calls = []
      await expect(renderDrawingPng({ jobId: 'cdp-budget', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
      expect(state.calls).not.toContain('normalize'); expect(state.calls.at(-1)).toBe('detach')
    }
    expect(state.windows.every(win => (win as { destroyed: boolean }).destroyed)).toBe(true)
  })
  it.each(['cancel', 'detach', 'timeout'] as const)('interrumpe CDP pendiente por %s, libera recursos y permite el siguiente trabajo', async interruption => {
    const { renderDrawingPng, cancelFigureRender } = await import('./figure-render')
    let release!: () => void
    state.screenshotGate = new Promise<void>(resolve => { release = resolve })
    const owner = new Owner(), pending = renderDrawingPng({ jobId: 'pending', scene: scene() }, owner)
    const rejected = expect(pending).rejects.toMatchObject({ code: interruption === 'cancel' ? 'cancelled' : interruption === 'timeout' ? 'render_timeout' : 'render_failed' })
    await vi.waitFor(() => expect(state.calls).toContain('screenshot'))
    const win = state.windows[0] as { destroyed: boolean; webContents: { debugger: EventEmitter & { isAttached(): boolean } } }
    if (interruption === 'cancel') cancelFigureRender({ jobId: 'pending' }, owner)
    else if (interruption === 'detach') win.webContents.debugger.emit('detach', {}, 'target closed')
    else {
      // El mismo plazo monotónico del trabajo, sin esperar 19 segundos en el test.
      const originalNow = performance.now.bind(performance), now = originalNow()
      const clock = vi.spyOn(performance, 'now').mockReturnValue(now + 20_001)
      release()
      try { await rejected } finally { clock.mockRestore() }
    }
    await rejected
    expect(win.destroyed).toBe(true); expect(win.webContents.debugger.isAttached()).toBe(false)
    expect(win.webContents.debugger.listenerCount('detach')).toBe(0); expect(state.calls).not.toContain('normalize')
    release(); state.screenshotGate = undefined
    await expect(renderDrawingPng({ jobId: 'next-after-cdp', scene: scene() }, new Owner())).resolves.toMatchObject({ width: 200, height: 160 })
  })
  it('el único slot y la cancelación por dueño se comparten entre Diagram y Drawing', async () => {
    const { renderDrawingPng, renderDiagramPng, cancelFigureRender } = await import('./figure-render')
    let release!: () => void
    state.renderGate = new Promise<void>(resolve => { release = resolve })
    const owner = new Owner(), other = new Owner()
    const pending = renderDiagramPng({ jobId: 'shared', scene: diagramSceneFixture() }, owner)
    const rejected = expect(pending).rejects.toMatchObject({ code: 'cancelled' })
    await vi.waitFor(() => expect(state.calls).toContain('render'))
    await expect(renderDrawingPng({ jobId: 'other', scene: scene() }, other)).rejects.toMatchObject({ code: 'busy' })
    cancelFigureRender({ jobId: 'shared' }, other)
    expect((state.windows[0] as { destroyed: boolean }).destroyed).toBe(false)
    cancelFigureRender({ jobId: 'shared' }, owner)
    await rejected
    release(); state.renderGate = undefined
    await expect(renderDrawingPng({ jobId: 'next', scene: scene() }, other)).resolves.toMatchObject({ width: 200, height: 160 })
  })
  it('reintenta una sola calibración UnknownVizError tras dos frames, sin asumir DPR', async () => {
    const { renderDrawingPng } = await import('./figure-render')
    state.calibrationFailures = 1
    await expect(renderDrawingPng({ jobId: 'retry', scene: scene() }, new Owner())).resolves.toMatchObject({ width: 200, height: 160 })
    expect(state.calls).toEqual(['load', 'render', 'capture', 'paint', 'capture', 'resizeWindow', 'resize', 'attach', 'screenshot', 'normalize', 'detach'])
    state.calls = []; state.calibrationFailures = 2
    await expect(renderDrawingPng({ jobId: 'failed', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
    expect(state.calls).toEqual(['load', 'render', 'capture', 'paint', 'capture'])
    expect((state.windows[1] as { destroyed: boolean }).destroyed).toBe(true)
  })
  it('rechaza DTO antes de crear ventana y no confía en la salida del normalizador', async () => {
    const { renderDrawingPng } = await import('./figure-render')
    await expect(renderDrawingPng({ jobId: 'bad', scene: { ...scene(), url: 'file:///private' } }, new Owner())).rejects.toMatchObject({ code: 'invalid_args' })
    expect(state.windows).toHaveLength(0)
    state.normalized = 'icc'
    await expect(renderDrawingPng({ jobId: 'icc', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'invalid_args' })
    expect((state.windows[0] as { destroyed: boolean }).destroyed).toBe(true)
  })
  it('sesión sólo admite entry/assets exactos; niega red, file, asset, frames, permisos y descargas', async () => {
    const { renderDrawingPng } = await import('./figure-render')
    await renderDrawingPng({ jobId: 'one', scene: scene() }, new Owner())
    const session = state.sessions[0] as EventEmitter & { request: (d: unknown, c: (r: unknown) => void) => void; permissionCheck: () => boolean; permissionRequest: (a: unknown, b: string, c: (v: boolean) => void) => void }
    for (const url of ['https://example.invalid', 'ws://localhost', 'file:///private', 'aula-asset://pack/secret/image.png', 'app://aula/index.html', 'app://aula/assets/other.js']) {
      const callback = vi.fn(); session.request({ url, method: 'GET', resourceType: 'script' }, callback); expect(callback).toHaveBeenCalledWith({ cancel: true })
    }
    const callback = vi.fn(); session.request({ url: 'app://aula/assets/scene.js', method: 'GET', resourceType: 'script' }, callback); expect(callback).toHaveBeenCalledWith({ cancel: false })
    session.request({ url: 'app://aula/figure-render.html', method: 'GET', resourceType: 'subFrame' }, callback); expect(callback).toHaveBeenLastCalledWith({ cancel: true })
    expect(session.permissionCheck()).toBe(false)
    const granted = vi.fn(); session.permissionRequest(null, 'media', granted); expect(granted).toHaveBeenCalledWith(false)
    const preventDefault = vi.fn(), cancel = vi.fn(); session.emit('will-download', { preventDefault }, { cancel }); expect(preventDefault).toHaveBeenCalled(); expect(cancel).toHaveBeenCalled()
  })
  it('no crea siquiera la superficie pequeña si la escala del display es desconocida', async () => {
    state.displayScale = 99
    const { renderDrawingPng } = await import('./figure-render')
    await expect(renderDrawingPng({ jobId: 'one', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'render_failed' })
    expect(state.windows).toHaveLength(0)
  })
  it('tolera limpiezas de sesión de más de 1 s sin envenenar la partición', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let started!: () => void
      const cleanupStarted = new Promise<void>(resolve => { started = resolve })
      state.cleanup.mockImplementationOnce(() => {
        started()
        return new Promise<undefined>(resolve => { setTimeout(() => resolve(undefined), 1500) })
      })
      const { renderChartPng } = await import('./figure-render')
      const first = renderChartPng({ jobId: 'slow-clear', scene: chartSceneFixture() }, new Owner())
      await cleanupStarted
      await vi.advanceTimersByTimeAsync(1600)
      await expect(first).resolves.toMatchObject({ width: 200, height: 160 })
      await expect(renderChartPng({ jobId: 'after-slow-clear', scene: chartSceneFixture() }, new Owner())).resolves.toMatchObject({ width: 200, height: 160 })
    } finally {
      vi.useRealTimers()
    }
  })
  it('el servidor de desarrollo no se convierte en una excepción de red', async () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    const { renderDrawingPng } = await import('./figure-render')
    await expect(renderDrawingPng({ jobId: 'one', scene: scene() }, new Owner())).rejects.toMatchObject({ code: 'render_build_required' })
    expect(state.windows).toHaveLength(0)
  })
})
