// Panel de control de LM Studio (escritorio y móvil): estado, puerto personalizado en localhost, carga y descarga de
// modelos en memoria (incluso cuando hay 0 modelos cargados), configuración avanzada opcional con perfiles, y búsqueda
// + descarga de modelos en el equipo host (solo para escritorio o dispositivos con permiso `manageAI`).
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'motion/react'
import { Button, Icon, ProgressBar, Select, Spinner, Switch, TextField, cx, spring, toast } from '@renderer/design'
import type {
  LMStudioDownloadJob,
  LMStudioLoadArgs,
  LMStudioLoadPreset,
  LMStudioModel,
  LMStudioSearchResult,
  LMStudioStatus
} from '@shared/agents'
import { validateAPIKey } from '@shared/ai/apiKey'
import { aiClient, lmstudioClient } from '@renderer/lib/aiClient'
import { api } from '@renderer/lib/api'

const QUANT_OPTIONS = ['Q2_K', 'Q3_K_M', 'Q4_K_M', 'Q5_K_M', 'Q6_K', 'Q8_0'] as const

export function fmtBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`
  return `${Math.round(n / 1e3)} kB`
}

export function modelMeta(m: LMStudioModel, labels: { tools?: string; vision?: string } = {}): string {
  const parts: string[] = []
  if (m.parameters) parts.push(m.parameters)
  if (m.quantization) parts.push(m.quantization)
  if (m.sizeBytes) parts.push(fmtBytes(m.sizeBytes))
  if (m.context) parts.push(`${Math.round(m.context / 1000)}K`)
  else if (m.contextMax) parts.push(`≤${Math.round(m.contextMax / 1000)}K`)
  if (m.tools) parts.push(labels.tools ?? 'tools')
  if (m.vision) parts.push(labels.vision ?? 'vision')
  return parts.join(' · ')
}

export function LMStudioPanel({
  open,
  onChanged,
  initialStatus
}: {
  open: boolean
  onChanged: () => void
  initialStatus?: LMStudioStatus | null
}) {
  const { t } = useTranslation('settings')
  const canManage = api.manageAI
  const [status, setStatus] = useState<LMStudioStatus | null>(initialStatus ?? null)
  const [loading, setLoading] = useState(false)
  const [busyModel, setBusyModel] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  // Puerto y token (solo escritorio / manageAI)
  const [portDraft, setPortDraft] = useState(String(initialStatus?.port ?? 1234))
  const [portError, setPortError] = useState<string | null>(null)
  const [tokenDraft, setTokenDraft] = useState('')
  const [showToken, setShowToken] = useState(false)

  // Configuración avanzada de carga (plegada por defecto)
  const [advOpen, setAdvOpen] = useState(false)
  const [preset, setPreset] = useState<LMStudioLoadPreset | ''>('')
  const [contextDraft, setContextDraft] = useState('')
  const [batchDraft, setBatchDraft] = useState('')
  const [gpuOffload, setGpuOffload] = useState<'auto' | 'max' | 'off'>('auto')
  const [flashAttention, setFlashAttention] = useState(true)
  const [kvOffload, setKvOffload] = useState(true)

  // Búsqueda y descarga de modelos en el host (plegada por defecto; solo canManage)
  const [dlOpen, setDlOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [quant, setQuant] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<LMStudioSearchResult[] | null>(null)
  const [dlJob, setDlJob] = useState<{ model: string; job: LMStudioDownloadJob } | null>(null)
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pollGenRef = useRef(0)
  const aliveRef = useRef(true)

  const refreshStatus = async (force = true): Promise<LMStudioStatus | null> => {
    setLoading(true)
    try {
      const s = await lmstudioClient.status(force)
      if (!aliveRef.current) return null
      setStatus(s)
      setPortDraft(String(s.port))
      if (s.needsKey) setShowToken(true)
      return s
    } catch (e) {
      if (aliveRef.current) toast.error((e as Error).message)
      return null
    } finally {
      if (aliveRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (!open) {
      pollGenRef.current += 1
      if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null }
      return
    }
    void refreshStatus(true)
    const off = api.on('ai.changed', () => void refreshStatus(false))
    return () => {
      off()
      pollGenRef.current += 1
      if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (!dlOpen || !canManage || results !== null) return
    void runSearch('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dlOpen, canManage])

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      if (pollRef.current) clearTimeout(pollRef.current)
    }
  }, [])

  if (!open) return null

  const buildLoadArgs = (model: string, select: boolean): LMStudioLoadArgs => {
    const args: LMStudioLoadArgs = { model, select }
    if (advOpen || preset) {
      if (preset) args.preset = preset
      const ctx = Number.parseInt(contextDraft.trim(), 10)
      if (Number.isInteger(ctx) && ctx >= 512 && ctx <= 1_048_576) args.contextLength = ctx
      const batch = Number.parseInt(batchDraft.trim(), 10)
      if (Number.isInteger(batch) && batch >= 32 && batch <= 16_384) args.evalBatchSize = batch
      if (advOpen) {
        args.flashAttention = flashAttention
        args.offloadKVCacheToGpu = kvOffload
        if (gpuOffload !== 'auto') args.gpuOffload = gpuOffload
      }
    }
    return args
  }

  const handleLoad = async (model: string, select: boolean) => {
    setBusyModel(model)
    try {
      const res = await lmstudioClient.load(buildLoadArgs(model, select))
      setStatus(res.status)
      toast.success(t('ai.lmstudioPanel.loadedToast', { model }))
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyModel(null)
    }
  }

  const handleUnload = async (args: { model?: string; all?: boolean }) => {
    setBusyModel(args.all ? '__all__' : (args.model ?? '__one__'))
    try {
      const s = await lmstudioClient.unload(args)
      setStatus(s)
      toast.success(t('ai.lmstudioPanel.unloadedToast'))
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyModel(null)
    }
  }

  const handleSetPort = async (restartServer: boolean) => {
    const n = Number.parseInt(portDraft.trim(), 10)
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      setPortError(t('ai.lmstudioPanel.portInvalid'))
      return
    }
    setPortError(null)
    setBusyAction(restartServer ? 'port-restart' : 'port')
    try {
      const s = await lmstudioClient.setPort({ port: n, restartServer })
      setStatus(s)
      setPortDraft(String(s.port))
      onChanged()
      if (!s.connected && s.error) toast.warning(s.error)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyAction(null)
    }
  }

  const handleServerAction = async (action: 'start' | 'stop' | 'restart') => {
    setBusyAction(`server-${action}`)
    try {
      const s = await lmstudioClient.server({ action, port: status?.port })
      setStatus(s)
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyAction(null)
    }
  }

  const handleSaveToken = async () => {
    const v = validateAPIKey(tokenDraft)
    if (!v.ok) return toast.warning(t('ai.pasteKey'))
    setBusyAction('token')
    try {
      await aiClient.setKey('lmstudio', v.key)
      setTokenDraft('')
      await refreshStatus(true)
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyAction(null)
    }
  }

  const runSearch = async (q: string) => {
    setSearching(true)
    try {
      const rows = await lmstudioClient.search(q)
      setResults(rows)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSearching(false)
    }
  }

  const pollDownload = (model: string, jobId: string, gen: number, misses = 0) => {
    if (pollRef.current) clearTimeout(pollRef.current)
    pollRef.current = setTimeout(async () => {
      if (!aliveRef.current || pollGenRef.current !== gen) return
      try {
        const job = await lmstudioClient.downloadStatus(jobId)
        if (!aliveRef.current || pollGenRef.current !== gen) return
        setDlJob({ model, job })
        if (job.status === 'downloading' || job.status === 'paused') {
          pollDownload(model, jobId, gen, 0)
        } else {
          if (job.status === 'completed') toast.success(t('ai.lmstudioPanel.downloadDone'))
          else if (job.status === 'already_downloaded') toast.info(t('ai.lmstudioPanel.downloadAlready'))
          else if (job.status === 'failed') toast.error(t('ai.lmstudioPanel.downloadFailed', { message: job.error ?? '' }))
          await refreshStatus(true)
          if (aliveRef.current) onChanged()
        }
      } catch (err) {
        if (!aliveRef.current || pollGenRef.current !== gen) return
        if (misses < 2) {
          pollDownload(model, jobId, gen, misses + 1)
          return
        }
        setDlJob(null)
        toast.error(t('ai.lmstudioPanel.downloadFailed', { message: err instanceof Error ? err.message : '' }))
      }
    }, misses > 0 ? 2400 : 1200)
  }

  const handleDownload = async (model: string) => {
    const gen = ++pollGenRef.current
    if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null }
    setBusyAction(`dl:${model}`)
    try {
      const job = await lmstudioClient.download({ model, ...(quant ? { quantization: quant } : {}) })
      if (!aliveRef.current || pollGenRef.current !== gen) return
      setDlJob({ model, job })
      if (job.status === 'already_downloaded') {
        toast.info(t('ai.lmstudioPanel.downloadAlready'))
        await refreshStatus(true)
      } else if (job.status === 'completed') {
        toast.success(t('ai.lmstudioPanel.downloadDone'))
        await refreshStatus(true)
        onChanged()
      } else if (job.jobId) {
        pollDownload(model, job.jobId, gen, 0)
      }
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      if (aliveRef.current) setBusyAction(null)
    }
  }

  const chatModels = status?.models.filter((m) => m.isChat) ?? []
  const statusLine = !status
    ? t('ai.localChecking')
    : status.needsKey
      ? t('ai.lmstudioPanel.needsKey', { port: status.port })
      : !status.connected
        ? status.error ?? t('ai.lmstudioPanel.disconnected', { port: status.port })
        : chatModels.length === 0
          ? t('ai.lmstudioPanel.connectedEmpty', { port: status.port })
          : status.loadedCount === 0
            ? t('ai.lmstudioPanel.connectedNoneLoaded', { port: status.port, total: chatModels.length })
            : t('ai.lmstudioPanel.connected', { port: status.port, loaded: status.loadedCount, total: chatModels.length })

  const dlFraction = dlJob?.job.totalBytes && dlJob.job.totalBytes > 0
    ? Math.min(1, (dlJob.job.downloadedBytes ?? 0) / dlJob.job.totalBytes)
    : dlJob?.job.status === 'completed' || dlJob?.job.status === 'already_downloaded'
      ? 1
      : 0

  return (
    <div data-testid="lmstudio-panel" className="basis-full mt-2 pt-3 border-t-[0.5px] border-line-soft flex flex-col gap-3">
      {/* Cabecera de estado y actualización */}
      <div className="flex items-center justify-between gap-2">
        <span className={cx('t-ui flex items-center gap-2 min-w-0', status?.connected ? 'text-success' : 'text-text3')}>
          <span className={cx('h-2 w-2 rounded-full shrink-0', status?.connected ? 'bg-success' : 'bg-text3/40')} />
          <span className="truncate">{statusLine}</span>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {status?.connected && status.loadedCount > 1 && (
            <Button size="sm" variant="ghost" loading={busyModel === '__all__'} onClick={() => void handleUnload({ all: true })}>
              {t('ai.lmstudioPanel.unloadAll')}
            </Button>
          )}
          <Button size="sm" variant="plain" loading={loading} icon={<Icon name="refresh" size={13} />} aria-label={t('ai.models.refresh')} onClick={() => void refreshStatus(true)} />
        </div>
      </div>

      {/* Puerto y control del servidor (solo escritorio o dispositivo con manageAI) */}
      {canManage && (
        <div className="flex flex-col gap-2 rounded-[12px] bg-paper/60 border-[0.5px] border-line-soft p-2.5">
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-[140px]">
              <TextField
                label={t('ai.lmstudioPanel.portLabel')}
                inputMode="numeric"
                value={portDraft}
                onChange={(e) => { setPortDraft(e.target.value); setPortError(null) }}
                onKeyDown={(e) => e.key === 'Enter' && void handleSetPort(false)}
                placeholder="1234"
                className="tabular"
              />
            </div>
            <Button size="sm" variant="secondary" loading={busyAction === 'port'} onClick={() => void handleSetPort(false)}>
              {t('ai.lmstudioPanel.portApply')}
            </Button>
            {status?.cliAvailable && (
              <Button size="sm" variant="ghost" loading={busyAction === 'port-restart'} onClick={() => void handleSetPort(true)}>
                {t('ai.lmstudioPanel.portApplyRestart')}
              </Button>
            )}
            {status?.cliAvailable && (
              <div className="ml-auto flex items-center gap-1">
                {!status.connected ? (
                  <Button size="sm" variant="primary" loading={busyAction === 'server-start'} icon={<Icon name="play" size={12} />} onClick={() => void handleServerAction('start')}>
                    {t('ai.lmstudioPanel.serverStart')}
                  </Button>
                ) : (
                  <>
                    <Button size="sm" variant="ghost" loading={busyAction === 'server-restart'} onClick={() => void handleServerAction('restart')}>
                      {t('ai.lmstudioPanel.serverRestart')}
                    </Button>
                    <Button size="sm" variant="ghost" loading={busyAction === 'server-stop'} onClick={() => void handleServerAction('stop')}>
                      {t('ai.lmstudioPanel.serverStop')}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
          {portError && <p className="t-footnote text-danger">{portError}</p>}

          {/* Token opcional de LM Studio */}
          {(showToken || status?.needsKey) ? (
            <div className="flex flex-wrap items-end gap-2 pt-1">
              <div className="flex-1 min-w-[180px]">
                <TextField
                  label={t('ai.lmstudioPanel.tokenLabel')}
                  type="password"
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  placeholder={t('ai.lmstudioPanel.tokenPlaceholder')}
                  icon={<Icon name="key" size={13} />}
                />
              </div>
              <Button size="sm" variant="secondary" loading={busyAction === 'token'} onClick={() => void handleSaveToken()}>
                {t('ai.lmstudioPanel.tokenSave')}
              </Button>
            </div>
          ) : (
            <button type="button" className="self-start t-footnote text-text3 hover:text-text" onClick={() => setShowToken(true)}>
              {t('ai.lmstudioPanel.tokenLabel')}
            </button>
          )}
        </div>
      )}

      {/* Lista de modelos instalados y cargados */}
      {status?.connected && (
        <div className="flex flex-col gap-1.5">
          {chatModels.length === 0 ? (
            <p className="t-ui text-text3 py-1">{t('ai.lmstudioPanel.noModels')}</p>
          ) : (
            chatModels.map((m) => {
              const isBusy = busyModel === m.id || busyModel === '__all__'
              const meta = modelMeta(m, { tools: t('ai.lmstudioPanel.capTools'), vision: t('ai.lmstudioPanel.capVision') })
              return (
                <div
                  key={m.id}
                  data-testid={`lmstudio-model-${m.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-paper/70 border-[0.5px] border-line-soft px-2.5 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={cx('h-2 w-2 rounded-full shrink-0', m.loaded ? 'bg-success' : 'bg-text3/35')} />
                      <span className="t-ui font-medium truncate">{m.label}</span>
                      <span className={cx('t-caption shrink-0 rounded-full px-1.5 py-0.5', m.loaded ? 'bg-accent-wash text-accent-text' : 'bg-fill1 text-text3')}>
                        {m.loaded ? t('ai.lmstudioPanel.loadedBadge') : t('ai.lmstudioPanel.unloadedBadge')}
                      </span>
                    </div>
                    {meta && <div className="t-caption text-text3 truncate pl-3.5 mt-0.5 tabular">{meta}</div>}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {m.loaded ? (
                      <>
                        {advOpen && (
                          <Button size="sm" variant="ghost" loading={isBusy} onClick={() => void handleLoad(m.id, false)}>
                            {t('ai.lmstudioPanel.reload')}
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" loading={isBusy} onClick={() => void handleUnload({ model: m.id })}>
                          {t('ai.lmstudioPanel.unload')}
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button size="sm" variant="ghost" loading={isBusy} onClick={() => void handleLoad(m.id, false)}>
                          {t('ai.lmstudioPanel.load')}
                        </Button>
                        <Button size="sm" variant="secondary" loading={isBusy} onClick={() => void handleLoad(m.id, true)}>
                          {t('ai.lmstudioPanel.loadAndUse')}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}

      {/* Opciones avanzadas de carga (opcionales y plegadas por defecto) */}
      {status?.connected && (
        <div>
          <button
            type="button"
            className="flex w-full items-center gap-1.5 t-ui text-text2 hover:text-text py-0.5"
            aria-expanded={advOpen}
            onClick={() => setAdvOpen((v) => !v)}
          >
            <Icon name="sliders" size={13} className="text-text3" />
            <span className="flex-1 text-left">{t('ai.lmstudioPanel.advancedTitle')}</span>
            <Icon name="chevron-down" size={13} className={cx('text-text3 transition-transform', advOpen && 'rotate-180')} />
          </button>
          <AnimatePresence initial={false}>
            {advOpen && (
              <motion.div className="overflow-hidden" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring.smooth}>
                <div className="mt-2 rounded-[12px] bg-paper/60 border-[0.5px] border-line-soft p-2.5 flex flex-col gap-2.5">
                  <div className="grid grid-cols-2 max-[600px]:grid-cols-1 gap-2">
                    <Select
                      label={t('ai.lmstudioPanel.presetLabel')}
                      value={preset || 'default'}
                      onChange={(v) => setPreset(v === 'default' ? '' : (v as LMStudioLoadPreset))}
                      options={[
                        { value: 'default', label: t('ai.lmstudioPanel.presetDefault') },
                        { value: 'low-memory', label: t('ai.lmstudioPanel.presetLowMemory') },
                        { value: 'balanced', label: t('ai.lmstudioPanel.presetBalanced') },
                        { value: 'high-performance', label: t('ai.lmstudioPanel.presetHighPerf') }
                      ]}
                    />
                    <Select
                      label={t('ai.lmstudioPanel.gpuLabel')}
                      value={gpuOffload}
                      onChange={(v) => setGpuOffload(v as 'auto' | 'max' | 'off')}
                      options={[
                        { value: 'auto', label: t('ai.lmstudioPanel.gpuAuto') },
                        { value: 'max', label: t('ai.lmstudioPanel.gpuMax') },
                        { value: 'off', label: t('ai.lmstudioPanel.gpuOff') }
                      ]}
                    />
                    <TextField
                      label={t('ai.lmstudioPanel.contextLabel')}
                      inputMode="numeric"
                      value={contextDraft}
                      onChange={(e) => setContextDraft(e.target.value)}
                      placeholder={t('ai.lmstudioPanel.contextPlaceholder')}
                      className="tabular"
                    />
                    <TextField
                      label={t('ai.lmstudioPanel.batchLabel')}
                      inputMode="numeric"
                      value={batchDraft}
                      onChange={(e) => setBatchDraft(e.target.value)}
                      placeholder={t('ai.lmstudioPanel.contextPlaceholder')}
                      className="tabular"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5">
                    <label className="flex items-center gap-2 t-ui text-text2">
                      <Switch checked={flashAttention} onChange={setFlashAttention} label={t('ai.lmstudioPanel.flashAttention')} />
                      <span>{t('ai.lmstudioPanel.flashAttention')}</span>
                    </label>
                    <label className="flex items-center gap-2 t-ui text-text2">
                      <Switch checked={kvOffload} onChange={setKvOffload} label={t('ai.lmstudioPanel.kvOffload')} />
                      <span>{t('ai.lmstudioPanel.kvOffload')}</span>
                    </label>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Búsqueda y descarga de modelos en el equipo host (solo escritorio o manageAI, con LM Studio v1) */}
      {canManage && status?.connected && status.apiVersion === 'v1' && (
        <div>
          <button
            type="button"
            className="flex w-full items-center gap-1.5 t-ui text-text2 hover:text-text py-0.5"
            aria-expanded={dlOpen}
            onClick={() => setDlOpen((v) => !v)}
          >
            <Icon name="download" size={13} className="text-text3" />
            <span className="flex-1 text-left">{t('ai.lmstudioPanel.downloadTitle')}</span>
            <Icon name="chevron-down" size={13} className={cx('text-text3 transition-transform', dlOpen && 'rotate-180')} />
          </button>
          <AnimatePresence initial={false}>
            {dlOpen && (
              <motion.div className="overflow-hidden" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring.smooth}>
                <div className="mt-2 rounded-[12px] bg-paper/60 border-[0.5px] border-line-soft p-2.5 flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="flex-1 min-w-[180px]">
                      <TextField
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && void runSearch(query)}
                        placeholder={t('ai.lmstudioPanel.searchPlaceholder')}
                        icon={<Icon name="search" size={13} />}
                      />
                    </div>
                    <div className="w-[130px]">
                      <Select
                        aria-label={t('ai.lmstudioPanel.quantizationLabel')}
                        value={quant || 'default'}
                        onChange={(v) => setQuant(v === 'default' ? '' : v)}
                        options={[
                          { value: 'default', label: t('ai.lmstudioPanel.quantDefault') },
                          ...QUANT_OPTIONS.map((q) => ({ value: q, label: q }))
                        ]}
                      />
                    </div>
                    <Button size="sm" variant="secondary" loading={searching} onClick={() => void runSearch(query)}>
                      {t('ai.lmstudioPanel.searchButton')}
                    </Button>
                  </div>

                  {dlJob && (dlJob.job.status === 'downloading' || dlJob.job.status === 'paused') && (
                    <div className="rounded-[10px] bg-sunken p-2.5">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="t-ui text-text2 truncate">{dlJob.model}</span>
                        <span className="t-caption text-text3 tabular shrink-0">
                          {t('ai.lmstudioPanel.downloadingStatus', { percent: Math.round(dlFraction * 100) })}
                        </span>
                      </div>
                      <ProgressBar value={dlFraction} height={5} label={dlJob.model} />
                      {dlJob.job.totalBytes ? (
                        <div className="t-caption text-text3 mt-1 tabular">
                          {fmtBytes(dlJob.job.downloadedBytes ?? 0)} / {fmtBytes(dlJob.job.totalBytes)}
                          {dlJob.job.bytesPerSecond ? ` · ${fmtBytes(dlJob.job.bytesPerSecond)}/s` : ''}
                        </div>
                      ) : null}
                    </div>
                  )}

                  {searching && !results ? (
                    <div className="grid place-items-center py-4 text-text3"><Spinner size={16} /></div>
                  ) : results && results.length === 0 ? (
                    <p className="t-ui text-text3 py-1">{t('ai.lmstudioPanel.noSearchResults')}</p>
                  ) : (
                    <div className="flex flex-col gap-1.5 max-h-[260px] overflow-y-auto pr-0.5">
                      {(results ?? []).slice(0, 12).map((item) => {
                        const meta = [item.publisher, item.parameters, item.format?.toUpperCase(), item.sizeBytes ? fmtBytes(item.sizeBytes) : undefined].filter(Boolean).join(' · ')
                        return (
                          <div key={item.id} className="flex items-center justify-between gap-2 rounded-[10px] bg-sunken/70 px-2.5 py-2">
                            <div className="min-w-0 flex-1">
                              <div className="t-ui font-medium truncate">{item.name}</div>
                              {meta && <div className="t-caption text-text3 truncate">{meta}</div>}
                              {item.blurb && <div className="t-caption text-text3 truncate mt-0.5">{item.blurb}</div>}
                            </div>
                            {item.installed ? (
                              <span className="t-caption shrink-0 rounded-full bg-fill1 px-2 py-0.5 text-text3">{t('ai.lmstudioPanel.installedBadge')}</span>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                loading={busyAction === `dl:${item.id}`}
                                icon={<Icon name="download" size={12} />}
                                onClick={() => void handleDownload(item.id)}
                              >
                                {t('ai.lmstudioPanel.downloadButton')}
                              </Button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}
