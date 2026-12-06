// Contrato IPC para el control local y remoto autorizado de LM Studio (solo bucle local 127.0.0.1 en el equipo host).
import type {
  LMStudioDownloadArgs,
  LMStudioDownloadJob,
  LMStudioLoadArgs,
  LMStudioLoadResult,
  LMStudioSearchResult,
  LMStudioServerActionArgs,
  LMStudioSetPortArgs,
  LMStudioStatus,
  LMStudioUnloadArgs
} from '../agents/lmstudio'

declare module './contract' {
  interface RpcMethods {
    'lmstudio.status': { args: { refresh?: boolean } | void; result: LMStudioStatus }
    'lmstudio.load': { args: LMStudioLoadArgs; result: LMStudioLoadResult }
    'lmstudio.unload': { args: LMStudioUnloadArgs; result: LMStudioStatus }
    'lmstudio.setPort': { args: LMStudioSetPortArgs; result: LMStudioStatus }
    'lmstudio.server': { args: LMStudioServerActionArgs; result: LMStudioStatus }
    'lmstudio.download': { args: LMStudioDownloadArgs; result: LMStudioDownloadJob }
    'lmstudio.downloadStatus': { args: { jobId: string }; result: LMStudioDownloadJob }
    'lmstudio.search': { args: { query?: string } | void; result: LMStudioSearchResult[] }
  }
}
export {}
