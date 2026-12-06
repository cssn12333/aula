// IPC del acceso desde los dispositivos del estudiante (Ajustes → Tus dispositivos). La lógica está en ../remote.
import { invalidArgs } from '@main/services/errors'
import { handle } from '../rpc'
import { remoteAccess } from '../remote'
import { registerFinalShutdownHook, registerShutdownHook } from '../shutdown'

let initTask: Promise<void> | null = null

/** Promesa de arranque del acceso remoto (en `--server` se espera antes de dar por listo el servidor). */
export function remoteInitPromise(): Promise<void> {
  return initTask ?? Promise.resolve()
}

export function register(): void {
  const remote = remoteAccess()
  handle('remote.status', () => remote.status())
  handle('remote.setEnabled', (args) => {
    if (typeof args?.enabled !== 'boolean') throw invalidArgs('Valor no válido')
    return remote.setEnabled(args.enabled)
  })
  // `owner`: un código de propietario (solo en Aula como servidor; quien llama ya es propietario: remote/policy.ts)
  handle('remote.startPairing', (args) => remote.startPairing({ owner: !!args && typeof args === 'object' && (args as { owner?: unknown }).owner === true }))
  handle('remote.cancelPairing', () => remote.cancelPairing())
  handle('remote.revoke', (args) => {
    if (typeof args?.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(args.id)) throw invalidArgs('Dispositivo no válido')
    return remote.revoke(args.id)
  })
  handle('remote.setDevicePermissions', (args) => {
    if (typeof args?.id !== 'string' || !/^[0-9a-f]{6,32}$/.test(args.id) || typeof args?.manageAI !== 'boolean') {
      throw invalidArgs('Permisos de dispositivo no válidos')
    }
    return remote.setDevicePermissions(args.id, { manageAI: args.manageAI })
  })
  handle('remote.tailnetLogin', () => remote.tailnetLogin())
  handle('remote.tailnetLogout', () => remote.tailnetLogout())
  initTask = remote.init()
  // al salir: esperamos cierre limpio de servidor + Tailscale y solo al final escalamos con terminateSidecar()
  registerShutdownHook('remote', () => remote.shutdown())
  registerFinalShutdownHook('remote-sidecar', () => remote.terminateSidecar())
}
