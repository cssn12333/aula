// «Tu IA» en un dispositivo (iPad, iPhone, Android): elegir entre las IA que ya están listas en el equipo host, con su
// modelo y su razonamiento, y cargar/descargar modelos ya instalados en LM Studio sin volver al PC. Conectar otra IA,
// cambiar claves, puertos o descargar modelos nuevos requiere el permiso «Administrar IA» (Ajustes → Dispositivos en el host).
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Icon, Spinner, toast } from '@renderer/design'
import type { AIProviderView, AIStatus } from '@shared/ai/views'
import type { LMStudioStatus } from '@shared/agents'
import { aiClient, lmstudioClient } from '@renderer/lib/aiClient'
import { api } from '@renderer/lib/api'
import { LiveModelSelect, ModelSelect, ReasoningSelect } from './AIKeyExtras'
import { LMStudioPanel } from './LMStudioPanel'
import { Option } from './AIPicker'

/** Las que tienen nombre propio en Aula (el mismo que en el Mac); las demás, el de su servicio. */
const NAMES: Record<string, string> = { 'claude-cli': 'ai.claude', 'codex-cli': 'ai.chatgpt', 'agy-cli': 'ai.antigravity', 'opencode-cli': 'ai.opencode', 'aula-local': 'ai.logo.aula', ollama: 'ai.ollama', lmstudio: 'ai.lmstudio' }

export function AIChoices() {
  const { t } = useTranslation('settings')
  const [status, setStatus] = useState<AIStatus | null>(null)
  const [choices, setChoices] = useState<AIProviderView[] | null>(null)
  const [lmsStatus, setLmsStatus] = useState<LMStudioStatus | null>(null)
  const [lmsOpen, setLmsOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const load = async () => {
    const [st, list, lms] = await Promise.all([
      aiClient.status().catch(() => null),
      aiClient.choices().catch(() => [] as AIProviderView[]),
      lmstudioClient.status().catch(() => null)
    ])
    setStatus(st)
    setChoices(list)
    setLmsStatus(lms)
    // Si LM Studio está conectado con modelos instalados pero 0 cargados, abrir el panel para que se pueda cargar al instante
    if (lms?.connected && lms.loadedCount === 0 && lms.models.some((m) => m.isChat)) setLmsOpen(true)
  }
  useEffect(() => {
    void load()
    // se eligió otra en el Mac o en otro dispositivo
    return api.on('ai.changed', () => void load())
  }, [])

  const use = async (id: string) => {
    setBusy(id)
    try {
      await aiClient.select({ providerId: id })
      await load()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  if (!choices)
    return (
      <div className="grid place-items-center py-10 text-text3">
        <Spinner size={18} />
      </div>
    )
  const activeId = status?.resolved?.providerId ?? null
  const reload = () => void load()
  const rk = (k: 'none' | 'ready' | 'hint'): string => (api.server ? `ai.remote.${k}Server` : api.host === 'windows' ? `ai.remote.${k}Win` : api.host === 'linux' ? `ai.remote.${k}Linux` : `ai.remote.${k}`)
  const hasLMStudioChoice = choices.some((c) => c.id === 'lmstudio')
  return (
    // sobre el papel de Ajustes, como las demás secciones
    <div className="flex flex-col gap-2" data-testid="ai-choices">
      {choices.length === 0 && !lmsStatus?.connected && <p className="t-body text-text2">{t(rk('none'))}</p>}
      {choices.map((p) => {
        const isSubscription = p.group === 'subscription'
        const isLMStudio = p.id === 'lmstudio'
        const pickModel = (!!p.models && p.models.length > 0) || isSubscription
        const live = p.group === 'custom' || (p.group === 'api' && !p.models?.length)
        const lmsDetail = isLMStudio && lmsStatus?.connected
          ? lmsStatus.loadedCount === 0
            ? t('ai.lmstudioPanel.connectedNoneLoaded', { port: lmsStatus.port, total: lmsStatus.models.filter((m) => m.isChat).length })
            : t('ai.lmstudioPanel.connected', { port: lmsStatus.port, loaded: lmsStatus.loadedCount, total: lmsStatus.models.filter((m) => m.isChat).length })
          : undefined
        return (
          <Option
            key={p.id}
            active={activeId === p.id}
            title={NAMES[p.id] ? t(NAMES[p.id]) : p.label}
            detail={lmsDetail ?? [t(rk('ready')), !pickModel && !live ? p.model : undefined].filter(Boolean).join(' · ')}
            ready
            action={() => void use(p.id)}
            busy={busy === p.id}
            provider={p}
            secondaryAction={
              isLMStudio && lmsStatus?.connected ? (
                <Button size="sm" variant="ghost" onClick={() => setLmsOpen((v) => !v)}>
                  {t('ai.model')}
                </Button>
              ) : undefined
            }
            extra={
              <>
                {pickModel && !live && (
                  <ModelSelect
                    provider={p}
                    allowDefault={isSubscription}
                    refreshable={p.id !== 'claude-cli' && p.id !== 'aula-local'}
                    onChanged={reload}
                  />
                )}
                {live && <LiveModelSelect provider={p} onChanged={reload} />}
                <ReasoningSelect provider={p} onChanged={reload} />
                {isLMStudio && lmsStatus?.connected && <LMStudioPanel open={lmsOpen} onChanged={reload} initialStatus={lmsStatus} />}
              </>
            }
          />
        )
      })}
      {!hasLMStudioChoice && lmsStatus?.connected && (
        <Option
          active={activeId === 'lmstudio'}
          title={t('ai.lmstudio')}
          detail={t('ai.lmstudioPanel.connectedEmpty', { port: lmsStatus.port })}
          ready={false}
          logo="lmstudio"
          extra={<LMStudioPanel open={true} onChanged={reload} initialStatus={lmsStatus} />}
        />
      )}
      <p className="t-footnote text-text3 mt-1 flex items-start gap-1.5">
        <Icon name="info" size={12} className="mt-[3px] shrink-0" />
        {t(rk('hint'))}
      </p>
    </div>
  )
}
