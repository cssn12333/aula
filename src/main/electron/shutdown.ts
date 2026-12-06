// Coordinador único de cierre limpio (`before-quit` → `will-quit`): evita que varios módulos registren
// `will-quit` independientes que llamen `app.exit(0)` antes de que terminen los demás (p. ej. `remote.shutdown()`,
// `platformBrowser.shutdown()` y `generation.shutdown()`).
import { app } from 'electron'
import { log } from '@main/services/log'

interface AsyncHook {
  name: string
  fn: () => Promise<void>
}

interface FinalHook {
  name: string
  fn: () => void
}

const asyncHooks: AsyncHook[] = []
const finalHooks: FinalHook[] = []
let installed = false
let pending: Promise<void> | null = null
let exited = false

/** Registra una tarea asíncrona de cierre que se inicia en `before-quit` y se espera (con tope) en `will-quit`. */
export function registerShutdownHook(name: string, fn: () => Promise<void>): void {
  asyncHooks.push({ name, fn })
  installShutdownCoordinator()
}

/** Registra una limpieza síncrona final que corre justo antes de `app.exit(0)` (p. ej. `terminateSidecar`). */
export function registerFinalShutdownHook(name: string, fn: () => void): void {
  finalHooks.push({ name, fn })
  installShutdownCoordinator()
}

function runAllAsync(): Promise<void> {
  if (pending) return pending
  pending = Promise.allSettled(
    asyncHooks.map((h) => Promise.resolve().then(h.fn).catch((err) => log.warn(`[cierre] ${h.name}:`, err)))
  ).then(() => undefined)
  return pending
}

function runAllFinal(): void {
  for (const h of finalHooks) {
    try { h.fn() } catch (err) { log.warn(`[cierre] ${h.name}:`, err) }
  }
}

/** Instala la barrera única de cierre en Electron (idempotente). */
export function installShutdownCoordinator(capMs = 10_000): void {
  if (installed) return
  installed = true
  app.on('before-quit', () => { void runAllAsync() })
  app.on('will-quit', (e) => {
    if (exited) return
    if (!asyncHooks.length && !finalHooks.length) return
    e.preventDefault()
    const cap = new Promise<void>((r) => {
      const t = setTimeout(r, capMs)
      t.unref?.()
    })
    void Promise.race([runAllAsync(), cap]).finally(() => {
      runAllFinal()
      exited = true
      app.exit(0)
    })
  })
}
