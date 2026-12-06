// Proceso principal de Aula.
import { app, BrowserWindow, protocol, session } from 'electron'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { homedir } from 'node:os'
import electronLog from 'electron-log/main'
import { emit, installRpc, setTrustedPage } from './electron/rpc'
import { createMainWindow, getMainWindow, isAppURL } from './electron/window'
import { guardHiddenWindows, reveal, windowsAlwaysHidden } from './electron/visibility'
import { registerAllHandlers } from './electron/handlers'
import { remoteInitPromise } from './electron/handlers/remote'
import { installShutdownCoordinator } from './electron/shutdown'
import { setDataRoot, paths } from './services/paths'
import { setPackaged } from './services/runtime'
import { log } from './services/log'
import { readJSON } from './services/fs'
import { registerAppProtocol, registerAssetProtocol, SCHEME_PRIVILEGES } from './electron/protocol'
import { setSecretStore } from './services/secrets'
import { SafeStorageSecretStore } from './electron/secrets'
import { loadSettings, updateSettings } from './services/settings'
import { applyPendingWipe, type WipeResult } from './services/settings/data'
import { installUILanguage } from '@main/services/settings/uiLanguage'
import { installMenu } from './electron/menu'
import { useSystemProxy } from './electron/proxy'
import { installRasterizer } from './electron/rasterizer'
import { installIngestWorker } from './electron/ingest-host'
import { startBackground } from './electron/background'
import { installRecovery } from './electron/recovery'
import { migrateFileStorage } from './electron/migrate-storage'
import { isAuditBuild, refusedDebugSwitch } from './electron/debug-guard'
import { installServerCrashHandlers, isServerMode } from './services/remote/server-mode'

// la app instalada no abre la depuración remota (CDP): se sale antes de leer datos, sesiones o cookies
const debugSwitch = refusedDebugSwitch(app.isPackaged, (s) => app.commandLine.hasSwitch(s), isAuditBuild())
if (debugSwitch) {
  process.stderr.write(`Qingjian: --${debugSwitch} no está permitido en la app instalada (not allowed in the installed app)\n`)
  app.exit(1)
}
app.setName('Qingjian')
// Aula como servidor (`--server`): sin ventana ni escritorio; se usa desde los dispositivos por la red privada. Sin GPU (no
// hay pantalla) y sin actualizarse sola (un servidor se actualiza con su imagen o su paquete).
const serverMode = isServerMode()
if (serverMode) {
  // lo antes posible: un error sin capturar se apunta y el proceso termina (Docker o systemd lo vuelven a arrancar) en vez
  // del diálogo de Electron, que en un servidor nadie ve ni cierra y lo dejaría parado (en el Mac, el diálogo de siempre)
  installServerCrashHandlers({
    process,
    streams: [process.stdout, process.stderr],
    log: (message, err) => log.error(message, err),
    stderr: (text) => { process.stderr.write(text) },
    exit: (code) => app.exit(code)
  })
  process.env.AULA_NO_UPDATES ||= '1'
  app.disableHardwareAcceleration()
}
// los servicios no importan Electron: así saben si es la app instalada (sin atajos de desarrollo)
setPackaged(app.isPackaged)
// Carpeta de datos: Qingjian 独立数据目录（或环境变量 AULA_HOME）.
const dataRoot = process.env.AULA_HOME || join(app.getPath('appData'), 'Qingjian')
app.setPath('userData', dataRoot)
setDataRoot(dataRoot)
// una sola instancia: la segunda solo avisa a la primera (y nunca toca la carpeta de datos)
const primaryInstance = app.requestSingleInstanceLock()
// «Borrar todos los datos» se completa aquí, antes de abrir nada de la carpeta (y solo en la instancia que tiene el cerrojo)
let wipe: WipeResult | null = null
if (primaryInstance) applyPendingWipe(dataRoot, { onResult: (r) => { wipe = r } })
// El perfil de Chromium (cookies de las plataformas, cachés) va en su propia subcarpeta.
app.setPath('sessionData', paths.browserData())
// Fechas y horas nativas (<input type="date">, «mm/dd/aaaa») en el idioma elegido en Qingjian, no en el del sistema
// (se aplica al arrancar: un cambio de idioma se nota en ellas tras reiniciar).
const chosenLanguage = readJSON<{ general?: { language?: unknown } }>(paths.settings())?.general?.language
if (chosenLanguage === 'es' || chosenLanguage === 'en' || chosenLanguage === 'zh') {
  app.commandLine.appendSwitch('lang', chosenLanguage === 'es' ? 'es-ES' : chosenLanguage === 'zh' ? 'zh-CN' : 'en-US')
}

electronLog.transports.file.resolvePathFn = () => join(paths.logs(), 'main.log')
electronLog.transports.file.maxSize = 2 * 1024 * 1024
log.setSink((level, ...args) => electronLog[level](...args))
logWipe(wipe)

/** La caché de electron-updater (`updaterCacheDirName: qingjian-updater`), donde deja las descargas. */
function updaterCacheDir(): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'qingjian-updater')
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'qingjian-updater')
  return join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'qingjian-updater')
}

function logWipe(r: WipeResult | null): void {
  if (!r) return
  // las descargas de actualizaciones (fuera de la carpeta de datos: ~/Library/Caches/aula-updater…) también se van
  if (r.wiped) {
    try { rmSync(updaterCacheDir(), { recursive: true, force: true }) } catch { /* nada */ }
  }
  if (r.refused) log.warn(`[datos] no se borró la carpeta de datos: ${r.refused}`)
  else log.info(`[datos] carpeta de datos borrada${r.left.length ? ` (se quedan: ${r.left.join(', ')})` : ''}`)
}

// app:// (la interfaz) y aula-asset:// (archivos de los cursos)
protocol.registerSchemesAsPrivileged(SCHEME_PRIVILEGES)

/** Permisos que la interfaz puede tener (y solo la página de la app): avisos del temporizador, copiar y pantalla completa.
 *  Cámara, micrófono, ubicación, leer el portapapeles… denegados (la interfaz no los usa). */
const APP_PERMISSIONS = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen'])
function restrictAppPermissions(): void {
  const ses = session.defaultSession
  const allowed = (permission: string, url: string | undefined) => APP_PERMISSIONS.has(permission) && !!url && isAppURL(url)
  ses.setPermissionRequestHandler((wc, permission, callback, details) => callback(allowed(permission, details.requestingUrl ?? wc?.getURL())))
  ses.setPermissionCheckHandler((wc, permission, origin) => allowed(permission, origin ? `${origin}/` : wc?.getURL()))
  ses.setDevicePermissionHandler(() => false)
  ses.setDisplayMediaRequestHandler((_req, callback) => callback(null))
}

if (!primaryInstance) {
  if (serverMode) {
    const msg = `Otra instancia de Aula ya usa ${dataRoot} (o quedó un SingletonLock obsoleto).`
    log.error('[servidor]', msg)
    try { process.stderr.write(`Aula · ${msg}\n`) } catch { /* sin stderr */ }
    app.exit(1)
  } else {
    app.quit()
  }
} else {
  installShutdownCoordinator()
  app.on('second-instance', () => { reveal(getMainWindow()) })
  // con AULA_HIDDEN ninguna ventana sale a la pantalla: ni a pantalla completa ni porque algo la enseñe
  guardHiddenWindows(app)

  app.whenReady().then(async () => {
    // lanzada con AULA_HIDDEN (pruebas, capturas): sin icono en el Dock que alguien pueda pulsar
    if (windowsAlwaysHidden()) app.dock?.hide()
    // un servidor se para con una señal (docker stop, systemctl stop): se cierra en orden, con su proceso de Tailscale
    if (serverMode) for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => app.quit())
    // si el llavero no deja leer secrets.enc, el almacén se bloquea (sin perder nada) y la interfaz lo avisa
    setSecretStore(new SafeStorageSecretStore((status) => emit('secrets.changed', status)))
    // con un proxy del sistema (redes de centros), las peticiones del proceso principal lo usan; sin bloquear la ventana si tarda
    const proxyPromise = useSystemProxy().catch((e) => log.warn('[red] proxy', e))
    if (serverMode) await proxyPromise
    else await Promise.race([proxyPromise, new Promise<void>((r) => setTimeout(r, 300))])
    loadSettings()
    // un solo idioma para todo lo que genera el proceso principal (tr(), motor, listas, documentos…), fijado ANTES de
    // registrar los handlers: el de la interfaz de Aula
    installUILanguage(() => app.getLocale())
    if (process.env.AULA_SKIP_ONBOARDING) updateSettings({ onboarded: true })
    restrictAppPermissions()
    registerAppProtocol()
    registerAssetProtocol()
    installRpc()
    setTrustedPage(isAppURL)
    registerAllHandlers()
    // capturas y desarrollo: seis semanas de estudio simuladas con el motor real
    if (!app.isPackaged && process.env.AULA_SEED === 'demo') await import('./dev/seed').then((m) => { m.seedDemoProgress(); m.seedDemoCalendar() }).catch((e) => log.warn('[seed]', e))
    // si la interfaz se cae, la ventana se recarga sola en vez de quedarse en blanco
    installRecovery()
    // la interfaz ya no va por file://: sus preferencias de localStorage pasan una vez a app://aula
    await migrateFileStorage(paths.browserData())
    // como servidor no hay ventana: esperamos a que el servidor remoto quede levantado (si falla, salir con error)
    if (serverMode) {
      installRasterizer()
      installIngestWorker()
      startBackground()
      await remoteInitPromise()
      return
    }
    createMainWindow()
    // menú, workers secundarios y tareas de fondo arrancan justo tras empezar a cargar la ventana
    setImmediate(() => {
      installMenu()
      installRasterizer()
      installIngestWorker()
      startBackground()
    })
    // macOS emite `activate` al lanzar la app y al pulsar su icono del Dock: con AULA_HIDDEN no enseña nada
    app.on('activate', () => {
      if (windowsAlwaysHidden()) return
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
      else reveal(getMainWindow(), { focus: false })
    })
  }).catch((err) => {
    log.error('Arranque', err)
    if (serverMode) {
      try { process.stderr.write(`Aula · error al arrancar el servidor: ${err instanceof Error ? err.message : String(err)}\n`) } catch { /* sin stderr */ }
      app.exit(1)
    }
  })

  app.on('window-all-closed', () => {
    // como servidor sigue en marcha aunque se cierren sus ventanas escondidas (las de leer PDF, el navegador de plataformas…)
    if (process.platform !== 'darwin' && !serverMode) app.quit()
  })
}
