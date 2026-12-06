// Selector de IA (Ajustes y bienvenida). Aula detecta sola lo que ya tienes (Claude Code, ChatGPT/Codex, Ollama,
// LM Studio, claves guardadas) y lo propone primero; pegar una clave reconoce el proveedor por su forma.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'motion/react'
import { Button, Card, Icon, ProgressBar, ProviderLogo, Spinner, TextField, cx, toast, spring, type LogoId } from '@renderer/design'
import type { AIProviderView, AIStatus } from '@shared/ai/views'
import type { AgentsDetection, LocalProgressEvent } from '@shared/agents'
import { validateAPIKey } from '@shared/ai/apiKey'
import { aiClient, guessProviderFromKey } from '@renderer/lib/aiClient'
import { isDemo } from '@renderer/lib/demo'
import { api } from '@renderer/lib/api'
import { keySafeNote } from '@renderer/lib/device'
import { useRpc } from '@renderer/lib/useRpc'
import i18n from '@renderer/i18n'
import { CUSTOM_PROVIDER_ID } from '@shared/ai/customProvider'
import type { LocalCatalog } from '@shared/agents'
import { CustomProvider, LiveModelSelect, ModelSelect, ReasoningSelect, SpendingPanel } from './AIKeyExtras'
import { LMStudioPanel } from './LMStudioPanel'
import { downloadFraction, useChatGPTLogin, type ChatGPTLoginView } from './chatgptLogin'

interface PickerData {
  status: AIStatus | null
  providers: AIProviderView[]
  detection: AgentsDetection | null
}

function useAIData() {
  const [data, setData] = useState<PickerData>({ status: null, providers: [], detection: null })
  const [loading, setLoading] = useState(true)
  const load = async (refresh = false) => {
    setLoading(true)
    const [status, providers, detection] = await Promise.all([
      aiClient.status(refresh).catch(() => null),
      aiClient.providers(refresh).catch(() => [] as AIProviderView[]),
      aiClient.detect(refresh).catch(() => null)
    ])
    setData(isDemo() && !status && !detection ? demoData() : { status, providers, detection })
    setLoading(false)
  }
  useEffect(() => {
    void load()
    // otra ventana de Aula (un iPad, un iPhone) eligió otra IA: se vuelve a pedir
    return api.on('ai.changed', () => void load())
  }, [])
  return { ...data, loading, reload: load }
}

type OptionId = 'claude-cli' | 'codex-cli' | 'agy-cli' | 'aula-local' | 'ollama' | 'lmstudio' | string

/** `plain`: sobre el papel de Ajustes, en una columna y sin tarjetas (en la bienvenida, cada forma va en su tarjeta). */
export function AIPicker({ onChosen, compact, plain }: { onChosen?: (providerId: string) => void; compact?: boolean; plain?: boolean }) {
  const { t } = useTranslation('settings')
  const { status, providers, detection, loading, reload } = useAIData()
  const [busy, setBusy] = useState<string | null>(null)
  const [key, setKey] = useState('')
  const guessed = useMemo(() => guessProviderFromKey(key), [key])
  const activeId = status?.resolved?.providerId ?? null
  const claude = detection?.clis.find((c) => c.kind === 'claude')
  const codex = detection?.clis.find((c) => c.kind === 'codex')
  const antigravity = detection?.clis.find((c) => c.kind === 'antigravity')
  const opencode = detection?.clis.find((c) => c.kind === 'opencode')
  const ollama = detection?.servers.find((s) => s.kind === 'ollama')
  const lmstudio = detection?.servers.find((s) => s.kind === 'lmstudio')
  const [lmsOpen, setLmsOpen] = useState(false)
  const [localCatalogOpen, setLocalCatalogOpen] = useState(false)
  const keyed = providers.filter((p) => p.needsKey && p.hasKey && p.id !== CUSTOM_PROVIDER_ID)
  const keyProviders = providers.filter((p) => p.needsKey && p.id !== CUSTOM_PROVIDER_ID)
  const custom = providers.find((p) => p.id === CUSTOM_PROVIDER_ID)
  const customSet = !!custom?.baseURL
  // el gasto solo tiene sentido si hay algo de pago por uso listo (las suscripciones y lo local no cuentan)
  const paid = providers.some((p) => p.billing === 'perToken' && p.available && p.configured)
  // dónde queda una clave pegada aquí (este ordenador o el servidor) y si va cifrada: lo dice cómo se protegen los secretos
  const { data: info } = useRpc('app.info', undefined, { skip: compact })
  const baseKeyNote = keySafeNote(api.role, info?.secretProtection)
  const keyNote = baseKeyNote ?? (
    api.remote && !api.owner && api.manageAI && info?.secretProtection && info.secretProtection !== 'unavailable'
      ? (info.secretProtection === 'basic' ? 'keySafeHostBasic' : 'keySafeHost')
      : null
  )
  const local = useLocalDownload(detection?.recommendedModel?.id ?? null)
  const view = (id: string) => providers.find((p) => p.id === id)
  const reloadViews = () => void reload(true)
  const claudeView = view('claude-cli')
  const codexView = view('codex-cli')
  const antigravityView = view('agy-cli')
  const claudeReady = !!((claude?.installed && claude.loggedIn !== false) || claudeView?.available)
  const codexReady = !!(detection?.codexManagedLoggedIn || codex?.loggedIn || codexView?.available)
  const antigravityReady = !!((antigravity?.installed && antigravity.loggedIn !== false) || antigravityView?.available)
  const lmstudioView = view('lmstudio')
  const lmstudioReady = !!lmstudio || !!lmstudioView?.available
  const lmstudioChatCount = lmstudio ? lmstudio.models.filter((m) => m.isChat).length : (lmstudioView?.models?.length ?? 0)

  const removeKey = async (id: string) => {
    setBusy(`rm:${id}`)
    try {
      await aiClient.removeKey(id)
      toast.success(t('ai.keyRemoved'))
      await reload(true)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const use = async (id: OptionId) => {
    setBusy(id)
    try {
      await aiClient.configure({ providerId: id })
      onChosen?.(id)
      await reload()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  // «Conectar con ChatGPT»: el estado vive en un store (sigue a la vista al volver a esta pantalla) y se puede cancelar
  const login = useChatGPTLogin()
  const loginBusy = login.phase !== 'idle'
  const seenConnected = useRef(login.connected)
  useEffect(() => {
    // terminó (quizá con esta tarjeta desmontada): recargar lo detectado
    if (login.connected === seenConnected.current) return
    seenConnected.current = login.connected
    void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [login.connected])
  const connectChatGPT = async (deviceAuth = false) => {
    const ok = await useChatGPTLogin.getState().start({ deviceAuth, onError: (m) => toast.error(m) })
    if (ok) onChosen?.('codex-cli')
  }

  /** Modelo local: si ya está descargado se usa; si no, se descarga (motor + modelo, verificado) y después se usa. */
  const useLocal = async () => {
    if (local.installed) return use('aula-local')
    const ok = await local.download()
    if (ok) await use('aula-local')
  }

  const saveKey = async () => {
    const v = validateAPIKey(key)
    if (!v.ok) return toast.warning(t('ai.pasteKey'))
    const id = guessed ?? 'openai'
    setBusy('key')
    try {
      await aiClient.setKey(id, v.key)
      await use(id)
      setKey('')
    } catch (e) {
      toast.error((e as Error).message)
      setBusy(null)
    }
  }

  if (loading && !detection && !status)
    return (
      <div className="grid place-items-center py-10 text-text3">
        <Spinner size={18} />
      </div>
    )

  return (
    // en tarjetas, dos columnas: suscripción y local una sobre otra, la clave al lado (ninguna tarjeta con hueco vacío); sobre
    // el papel, las tres formas una debajo de otra
    <div className={cx('grid', plain ? 'grid-cols-1 gap-7 pt-2' : compact ? 'grid-cols-1 gap-4' : 'grid-cols-1 gap-4 @4xl:grid-cols-2 items-start')}>
      <div className={cx('contents', !compact && !plain && '@4xl:flex @4xl:flex-col @4xl:gap-4')}>
        <Group title={t('ai.subscription')} hint={t('ai.subscriptionHint')} plain={plain}>
          <Option
            active={activeId === 'claude-cli'}
            title={t('ai.claude')}
            detail={claudeReady ? t('ai.claudeReady') : t('ai.claudeMissing')}
            ready={claudeReady}
            action={claude?.installed || claudeReady ? () => void use('claude-cli') : undefined}
            busy={busy === 'claude-cli'}
            logo="claude"
            extra={
              claudeReady ? (
                <>
                  <ModelSelect provider={claudeView} allowDefault onChanged={reloadViews} />
                  <ReasoningSelect provider={claudeView} onChanged={reloadViews} />
                </>
              ) : undefined
            }
          />
          <Option
            active={activeId === 'codex-cli'}
            title={t('ai.chatgpt')}
            detail={codexReady ? t('ai.chatgptReady') : t('ai.chatgptConnect')}
            ready={codexReady}
            action={loginBusy ? undefined : () => {
              // desde un dispositivo (propietario de Aula como servidor o con permiso manageAI), con código de un solo uso
              void (codexReady ? use('codex-cli') : connectChatGPT(api.remote))
            }}
            actionLabel={codexReady ? undefined : t('ai.chatgptConnect')}
            busy={busy === 'codex-cli'}
            logo="chatgpt"
            extra={
              codexReady ? (
                <>
                  <ModelSelect provider={codexView} allowDefault refreshable onChanged={reloadViews} />
                  <ReasoningSelect provider={codexView} onChanged={reloadViews} />
                </>
              ) : undefined
            }
          />
          {opencode?.installed && (
            <Option
              active={activeId === 'opencode-cli'}
              title={t('ai.opencode')}
              detail={t('ai.opencodeReady')}
              ready={opencode.loggedIn !== false}
              action={() => void use('opencode-cli')}
              busy={busy === 'opencode-cli'}
              provider={view('opencode-cli')}
              extra={
                <>
                  <ModelSelect provider={view('opencode-cli')} allowDefault refreshable onChanged={reloadViews} />
                  <ReasoningSelect provider={view('opencode-cli')} onChanged={reloadViews} />
                </>
              }
            />
          )}
          <AnimatePresence>
            {loginBusy && (
              <ChatGPTLoginPanel
                key="chatgpt-login"
                view={login}
                onCancel={login.cancel}
                onUseCode={() => void connectChatGPT(true)}
              />
            )}
          </AnimatePresence>
          <Option
            active={activeId === 'agy-cli'}
            title={t('ai.antigravity')}
            detail={antigravityReady ? t('ai.antigravityReady') : t('ai.antigravityMissing')}
            ready={antigravityReady}
            action={antigravityReady ? () => void use('agy-cli') : undefined}
            busy={busy === 'agy-cli'}
            logo="gemini"
            extra={
              antigravityReady ? (
                <>
                  <ModelSelect provider={antigravityView} allowDefault refreshable onChanged={reloadViews} />
                  <ReasoningSelect provider={antigravityView} onChanged={reloadViews} />
                </>
              ) : undefined
            }
          />
        </Group>

        <Group title={t('ai.local')} hint={t('ai.localHint')} plain={plain}>
          {detection?.recommendedModel && (
            <>
              <Option
                active={activeId === 'aula-local'}
                title={detection.recommendedModel.name}
                detail={local.installed ? t('ai.localReady') : t('ai.localModel')}
                ready={local.installed || !!detection.engine?.running}
                action={local.progress ? undefined : () => void useLocal()}
                actionLabel={local.installed ? undefined : t('ai.localDownload')}
                busy={busy === 'aula-local'}
                logo="aula"
                extra={local.installed ? <ModelSelect provider={view('aula-local')} onChanged={reloadViews} /> : undefined}
              />
              <AnimatePresence>
                {local.progress && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="rounded-[14px] bg-sunken p-3">
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <span className="t-ui text-text2">{t(`ai.localPhase.${local.progress.phase}`, { percent: Math.round(local.progress.fraction * 100) })}</span>
                      <Button size="sm" variant="plain" onClick={() => local.cancel()}>
                        {t('ai.localCancel')}
                      </Button>
                    </div>
                    <ProgressBar value={local.progress.fraction} height={6} label={t('ai.localModel')} />
                    {local.progress.bytesTotal > 0 && <div className="t-caption text-text3 mt-1.5 tabular">{fmtBytes(local.progress.bytesDone)} / {fmtBytes(local.progress.bytesTotal)}</div>}
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
          {!compact && detection && (
            <LocalCatalogDrawer open={localCatalogOpen} onToggle={() => setLocalCatalogOpen((v) => !v)} onChanged={reloadViews} />
          )}
          {!detection?.recommendedModel && !ollama && !lmstudioReady && (
            <p className="t-ui text-text3 leading-relaxed">{detection ? t('ai.localNone') : t('ai.localChecking')}</p>
          )}
          {ollama && (
            <Option
              active={activeId === 'ollama'}
              title={t('ai.ollama')}
              detail={t('ai.running', { count: ollama.models.length })}
              ready
              action={() => void use('ollama')}
              busy={busy === 'ollama'}
              logo="ollama"
              extra={<ModelSelect provider={view('ollama')} refreshable onChanged={reloadViews} />}
            />
          )}
          {lmstudioReady ? (
            <Option
              active={activeId === 'lmstudio'}
              title={t('ai.lmstudio')}
              detail={t('ai.running', { count: lmstudioChatCount })}
              ready
              action={() => void use('lmstudio')}
              busy={busy === 'lmstudio'}
              logo="lmstudio"
              secondaryAction={
                !compact ? (
                  <Button size="sm" variant="ghost" onClick={() => setLmsOpen((v) => !v)}>
                    {t('ai.lmstudioPanel.manage')}
                  </Button>
                ) : undefined
              }
              extra={
                <>
                  <ModelSelect provider={lmstudioView} refreshable onChanged={reloadViews} />
                  {!compact && <LMStudioPanel open={lmsOpen} onChanged={reloadViews} />}
                </>
              }
            />
          ) : !compact ? (
            <div className="rounded-[14px] bg-sunken/70 px-3 py-2">
              <button
                type="button"
                className="flex w-full items-center gap-2 t-ui text-text2 hover:text-text py-0.5"
                aria-expanded={lmsOpen}
                onClick={() => setLmsOpen((v) => !v)}
              >
                <ProviderLogo logo="lmstudio" size={18} decorative />
                <span className="flex-1 text-left">{t('ai.lmstudioPanel.configure')}</span>
                <Icon name="chevron-down" size={13} className={cx('text-text3 transition-transform', lmsOpen && 'rotate-180')} />
              </button>
              <LMStudioPanel open={lmsOpen} onChanged={reloadViews} />
            </div>
          ) : null}
        </Group>
      </div>

      <Group title={t('ai.key')} hint={t('ai.keyHint')} plain={plain}>
        {keyed.map((p) => (
          <Option
            key={p.id}
            active={activeId === p.id}
            title={p.label}
            detail={p.keyHint ?? ''}
            ready={p.available}
            action={() => void use(p.id)}
            busy={busy === p.id}
            provider={p}
            secondaryAction={
              !compact ? (
                <Button
                  size="sm"
                  variant="plain"
                  loading={busy === `rm:${p.id}`}
                  icon={<Icon name="trash" size={13} />}
                  aria-label={t('ai.removeKey')}
                  onClick={() => void removeKey(p.id)}
                />
              ) : undefined
            }
            extra={
              <>
                {p.models && p.models.length > 0 ? (
                  <ModelSelect provider={p} refreshable onChanged={reloadViews} />
                ) : (
                  <LiveModelSelect provider={p} onChanged={reloadViews} />
                )}
                <ReasoningSelect provider={p} onChanged={reloadViews} />
              </>
            }
          />
        ))}
        {custom && customSet && (
          <Option
            active={activeId === custom.id}
            title={hostOf(custom.baseURL) ?? custom.label}
            detail={custom.available ? custom.model ?? '' : custom.availability ?? custom.model ?? ''}
            ready={custom.available}
            action={() => void use(custom.id)}
            busy={busy === custom.id}
            provider={custom}
            extra={
              <>
                <LiveModelSelect provider={custom} onChanged={reloadViews} />
                <ReasoningSelect provider={custom} onChanged={reloadViews} />
              </>
            }
          />
        )}
        <div className="flex flex-col gap-2">
          <TextField type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t('ai.pasteKey')} icon={<Icon name="key" size={15} />} />
          <AnimatePresence>
            {key && (
              <motion.div className="flex items-center justify-between gap-2" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                <span className="t-ui text-text2 flex items-center gap-2 min-w-0">
                  <ProviderLogo provider={{ id: guessed ?? 'openai' }} size={16} tone="brand" decorative />
                  <span className="truncate">{t('ai.detected', { provider: providers.find((p) => p.id === guessed)?.label ?? guessed ?? 'OpenAI' })}</span>
                </span>
                <Button size="sm" variant="primary" loading={busy === 'key'} onClick={() => void saveKey()}>
                  {t('ai.save')}
                </Button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <CustomProvider current={custom} onSaved={() => use(CUSTOM_PROVIDER_ID)} />
        {/* con qué proveedores funciona y dónde queda la clave (aquí o en el servidor, cifrada o no; solo sale a su proveedor) */}
        {!compact && !keyed.length && !customSet && (
          <div className="mt-1">
            <div className="flex flex-wrap gap-1.5">
              {keyProviders.slice(0, 6).map((p) => (
                <span key={p.id} data-logo-hover className="t-footnote inline-flex items-center gap-1.5 rounded-full bg-fill1 pl-2 pr-2.5 py-1 text-text2">
                  <ProviderLogo provider={p} size={14} decorative />
                  {p.label}
                </span>
              ))}
              {keyProviders.length > 6 && (
                <span className="t-footnote rounded-full px-2 py-1 text-text3" title={keyProviders.slice(6).map((p) => p.label).join(', ')}>+{keyProviders.length - 6}</span>
              )}
            </div>
            {keyNote && (
              <p className="t-footnote text-text3 mt-2.5 flex items-start gap-1.5">
                <Icon name={keyNote === 'keySafe' || keyNote === 'keySafeServer' || keyNote === 'keySafeHost' ? 'lock' : 'unlock'} size={12} className="mt-[3px] shrink-0" />
                {t(`ai.${keyNote}`)}
              </p>
            )}
          </div>
        )}
        {!compact && paid && <SpendingPanel customInUse={activeId === CUSTOM_PROVIDER_ID} providers={providers.filter((p) => p.billing === 'perToken' && p.available && p.configured)} />}
      </Group>
    </div>
  )
}

/** Descarga del modelo recomendado para el motor propio de Aula, con su progreso ('local.progress'). */
function useLocalDownload(modelId: string | null) {
  const [installed, setInstalled] = useState(false)
  const [progress, setProgress] = useState<LocalProgressEvent | null>(null)
  useEffect(() => {
    if (!modelId) return
    let alive = true
    api
      .invoke('local.catalog')
      .then((c) => {
        if (!alive) return
        const e = c.entries.find((x) => x.card.id === modelId)
        setInstalled(!!e?.installed)
      })
      .catch(() => {})
    const off = api.on('local.progress', (p) => {
      if (p.modelId !== modelId) return
      setProgress(p.state === 'running' ? p : null)
      if (p.state === 'done' && p.phase !== 'engine') setInstalled(true)
    })
    return () => {
      alive = false
      off()
    }
  }, [modelId])
  const download = async (): Promise<boolean> => {
    if (!modelId) return false
    setProgress({ modelId, phase: 'model', state: 'running', bytesDone: 0, bytesTotal: 0, fraction: 0 })
    try {
      await api.invoke('local.download', { modelId })
      setInstalled(true)
      return true
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code !== 'cancelled') toast.error(i18n.t('settings:ai.localFailed'), (e as Error).message)
      return false
    } finally {
      setProgress(null)
    }
  }
  const cancel = () => {
    if (modelId) void api.invoke('local.cancel', { modelId }).catch(() => {})
  }
  return { installed, progress, download, cancel }
}

/** En qué va «Conectar con ChatGPT»: la descarga del Codex oficial, la página del navegador (con «Abrir otra vez» y la opción
 * de entrar con un código) o el código de un solo uso; siempre con «Cancelar». */
function ChatGPTLoginPanel({ view, onCancel, onUseCode }: { view: ChatGPTLoginView; onCancel: () => void; onUseCode: () => void }) {
  const { t } = useTranslation('settings')
  const fraction = downloadFraction(view)
  const open = (url: string) => void api.invoke('app.openExternal', { url }).catch((e: unknown) => toast.error((e as Error).message))
  const copy = (code: string) =>
    void navigator.clipboard
      ?.writeText(code)
      .then(() => toast.success(t('ai.chatgptLogin.copied')))
      .catch(() => {})
  return (
    <motion.div
      data-testid="chatgpt-login"
      role="status"
      aria-live="polite"
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      className="rounded-[14px] bg-sunken p-3"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="t-ui text-text2 flex items-center gap-2 min-w-0">
          {view.phase !== 'device' && <Spinner size={13} />}
          <span>{t(`ai.chatgptLogin.${view.phase === 'idle' ? 'starting' : view.phase}`)}</span>
        </span>
        <Button size="sm" variant="plain" onClick={onCancel}>
          {t('ai.localCancel')}
        </Button>
      </div>
      {view.phase === 'downloading' && (
        <div className="mt-2">
          <ProgressBar value={fraction ?? 0} height={6} label={t('ai.chatgptLogin.downloading')} />
          {view.bytesTotal > 0 && <div className="t-caption text-text3 mt-1.5 tabular">{fmtBytes(view.bytesDone)} / {fmtBytes(view.bytesTotal)}</div>}
        </div>
      )}
      {view.phase === 'browser' && (
        <>
          <p className="t-caption text-text3 mt-1.5">{t('ai.chatgptLogin.browserHint')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {view.url && (
              <Button size="sm" variant="secondary" icon={<Icon name="external" size={13} />} onClick={() => open(view.url!)}>
                {t('ai.chatgptLogin.openAgain')}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onUseCode}>
              {t('ai.chatgptLogin.useCode')}
            </Button>
          </div>
        </>
      )}
      {view.phase === 'device' && view.code && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <code className="t-headline tabular rounded-[10px] bg-fill1 px-3 py-1.5 tracking-[0.12em] selectable" aria-label={t('ai.chatgptLogin.codeLabel')}>
            {view.code}
          </code>
          <Button size="sm" variant="secondary" icon={<Icon name="copy" size={13} />} onClick={() => copy(view.code!)}>
            {t('ai.chatgptLogin.copy')}
          </Button>
          {view.url && (
            <Button size="sm" variant="ghost" icon={<Icon name="external" size={13} />} onClick={() => open(view.url!)}>
              {t('ai.chatgptLogin.openPage')}
            </Button>
          )}
        </div>
      )}
    </motion.div>
  )
}

/** El host de una URL base («api.together.xyz»), o undefined. */
function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).host || undefined
  } catch {
    return undefined
  }
}

function fmtBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`
  return `${Math.round(n / 1e3)} kB`
}

/** Una forma de tener IA (suscripción, local, clave): su nombre, una línea y sus opciones. En tarjeta o sobre el papel. */
function Group({ title, hint, plain, children }: { title: string; hint: string; plain?: boolean; children: React.ReactNode }) {
  const head = (
    <div>
      <div className="t-headline">{title}</div>
      <div className="t-ui text-text3">{hint}</div>
    </div>
  )
  if (plain)
    return (
      <div className="flex flex-col gap-2">
        <div className="mb-1">{head}</div>
        {children}
      </div>
    )
  return (
    <Card padded="lg" className="flex flex-col gap-3">
      {head}
      <div className="flex flex-col gap-2 mt-1">{children}</div>
    </Card>
  )
}

export function Option({ title, detail, ready, active, action, actionLabel, secondaryAction, busy, logo, provider, extra }: { title: string; detail: string; ready: boolean; active: boolean; action?: () => void; actionLabel?: string; secondaryAction?: React.ReactNode; busy?: boolean; logo?: LogoId; provider?: AIProviderView; extra?: React.ReactNode }) {
  const { t } = useTranslation('settings')
  return (
    <motion.div layout transition={spring.smooth} className={cx('group flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] p-3 border-[0.5px] transition-colors', active ? 'bg-accent-wash border-accent-line' : 'bg-sunken border-transparent')}>
      <ProviderLogo logo={logo} provider={provider} size={36} tile active={active} decorative />
      <div className="min-w-[140px] flex-1">
        <div className="t-callout font-medium">{title}</div>
        <div className={cx('t-ui', ready ? 'text-success' : 'text-text3')}>{detail}</div>
      </div>
      <div className="ml-auto flex items-center gap-1.5 shrink-0">
        {secondaryAction}
        {active ? (
          <span className="t-ui font-semibold text-accent-text flex items-center gap-1">
            <Icon name="check" size={14} /> {t('ai.inUse')}
          </span>
        ) : action ? (
          <Button size="sm" variant={ready ? 'secondary' : 'plain'} loading={busy} onClick={() => action()}>
            {actionLabel ?? t('ai.use')}
          </Button>
        ) : null}
      </div>
      {extra}
    </motion.div>
  )
}

/** Catálogo completo del motor local propio de Aula: descargar, elegir y borrar modelos GGUF en el equipo host. */
function LocalCatalogDrawer({ open, onToggle, onChanged }: { open: boolean; onToggle: () => void; onChanged: () => void }) {
  const { t } = useTranslation('settings')
  const [catalog, setCatalog] = useState<LocalCatalog | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [progress, setProgress] = useState<LocalProgressEvent | null>(null)

  const refresh = async () => {
    try {
      setCatalog(await api.invoke('local.catalog'))
    } catch {
      /* sin catálogo */
    }
  }

  useEffect(() => {
    if (!open) return
    void refresh()
    return api.on('local.progress', (p) => {
      setProgress(p.state === 'running' ? p : null)
      if (p.state === 'done') {
        void refresh()
        onChanged()
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const download = async (modelId: string) => {
    setBusyId(`dl:${modelId}`)
    try {
      await api.invoke('local.download', { modelId })
      await refresh()
      onChanged()
    } catch (e) {
      if ((e as { code?: string }).code !== 'cancelled') toast.error(t('ai.localFailed'), (e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const remove = async (modelId: string) => {
    setBusyId(`rm:${modelId}`)
    try {
      await api.invoke('local.delete', { modelId })
      toast.success(t('ai.localCatalog.deleted'))
      await refresh()
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  const select = async (modelId: string) => {
    setBusyId(`use:${modelId}`)
    try {
      const base = modelId.startsWith('hf:') ? (modelId.slice(3).split('/').pop() ?? '') : modelId
      const alias = Array.from(base.toLowerCase()).map((c) => (/[a-z0-9._-]/.test(c) ? c : '-')).join('') || 'modelo'
      await aiClient.configure({ providerId: 'aula-local', model: alias })
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="px-1">
      <button type="button" className="flex w-full items-center gap-1.5 t-ui text-text2 hover:text-text py-1" aria-expanded={open} onClick={onToggle}>
        <Icon name="layers" size={13} className="text-text3" />
        <span className="flex-1 text-left">{t('ai.localCatalog.manage')}</span>
        <Icon name="chevron-down" size={13} className={cx('text-text3 transition-transform', open && 'rotate-180')} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="overflow-hidden" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring.smooth}>
            <div className="mt-1.5 flex flex-col gap-1.5">
              {!catalog ? (
                <div className="grid place-items-center py-3 text-text3"><Spinner size={15} /></div>
              ) : (
                catalog.entries.filter((e) => e.fit.level !== 'tooBig' || e.installed).map((e) => {
                  const isDownloading = e.downloading || progress?.modelId === e.card.id
                  const meta = [
                    `${e.card.parametersB}B`,
                    e.card.gguf?.quantization,
                    e.card.gguf?.bytes ? fmtBytes(e.card.gguf.bytes) : undefined
                  ].filter(Boolean).join(' · ')
                  return (
                    <div key={e.card.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-sunken/80 px-2.5 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="t-ui font-medium truncate">{e.card.name}</div>
                        <div className="t-caption text-text3 truncate tabular">{meta}</div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {e.installed ? (
                          <>
                            <Button size="sm" variant="secondary" loading={busyId === `use:${e.card.id}`} onClick={() => void select(e.card.id)}>
                              {t('ai.localCatalog.use')}
                            </Button>
                            <Button size="sm" variant="plain" loading={busyId === `rm:${e.card.id}`} icon={<Icon name="trash" size={13} />} aria-label={t('ai.localCatalog.delete')} onClick={() => void remove(e.card.id)} />
                          </>
                        ) : isDownloading ? (
                          <Button size="sm" variant="plain" onClick={() => void api.invoke('local.cancel', { modelId: e.card.id }).catch(() => {})}>
                            {t('ai.localCancel')}
                          </Button>
                        ) : (
                          <Button size="sm" variant="secondary" loading={busyId === `dl:${e.card.id}`} icon={<Icon name="download" size={12} />} onClick={() => void download(e.card.id)}>
                            {t('ai.localCatalog.download')}
                          </Button>
                        )}
                      </div>
                      {progress?.modelId === e.card.id && (
                        <div className="basis-full mt-1">
                          <ProgressBar value={progress.fraction} height={5} label={e.card.name} />
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function demoData(): PickerData {
  return {
    status: { activeProvider: null, auto: true, resolved: { providerId: 'claude-cli', label: 'Claude', kind: 'claude-cli', model: 'claude-sonnet' }, ready: true },
    providers: [],
    detection: {
      clis: [
        { kind: 'claude', installed: true, loggedIn: true, detail: '', version: '2.1' },
        { kind: 'codex', installed: false, loggedIn: null, detail: '' },
        { kind: 'opencode', installed: false, loggedIn: null, detail: '' },
        { kind: 'antigravity', installed: false, loggedIn: null, detail: '' }
      ],
      servers: [{ kind: 'ollama', baseURL: 'http://127.0.0.1:11434', models: [{ id: 'qwen3:8b', label: 'Qwen 3 8B', isChat: true }, { id: 'gemma3:12b', label: 'Gemma 3 12B', isChat: true }], needsKey: false }],
      installedApps: [],
      hardware: {} as AgentsDetection['hardware'],
      recommendedModel: { id: 'qwen3-8b', name: 'Qwen 3 8B (5 GB)', fit: {} as never },
      engine: { running: false } as unknown as AgentsDetection['engine'],
      codexManagedLoggedIn: false
    }
  }
}
