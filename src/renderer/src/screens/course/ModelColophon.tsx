// Clickable course model provenance badge & detailed build colophon popover.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'motion/react'
import { Icon, ProviderLogo, Tooltip, cx } from '@renderer/design'
import { placePopover } from '@renderer/design/popover'
import { formatTokenCount, type ModelColophon } from '@shared/schema/modelBadge'
import { navigate } from '@renderer/app/router'
import { fmtDate } from '@renderer/lib/format'

export interface ModelBadgePillProps {
  label: string
  detail?: string
  models?: string[]
  hybrid?: boolean
  className?: string
}

/** Compact model attribution pill displayed on Home & Courses cards. */
export function ModelBadgePill({ label, detail, models, hybrid, className }: ModelBadgePillProps) {
  const { t } = useTranslation('course')
  const tip = detail && detail !== label ? detail : hybrid ? t('colophon.hybridHint') : label
  return (
    <Tooltip label={tip} side="top">
      <span
        className={cx(
          'inline-flex items-center gap-1.5 max-w-full rounded-full border-[0.5px] border-line bg-paper2/80 px-2 py-0.5 t-ui text-[11px] leading-tight text-text2',
          className
        )}
      >
        <ProviderLogo
          model={models?.[0] || label}
          provider={detail ? { label: detail } : undefined}
          size={14}
          decorative
        />
        <span className="truncate font-medium">{label}</span>
        {hybrid && <Icon name="flow" size={11} className="shrink-0 text-accent-text" />}
      </span>
    </Tooltip>
  )
}

function formatDuration(sec: number): string {
  if (sec < 60) return `${sec}s`
  const mins = Math.floor(sec / 60)
  const rem = sec % 60
  if (mins < 60) return rem >= 5 ? `${mins}m ${rem}s` : `${mins}m`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`
}

export interface ModelColophonButtonProps {
  colophon: ModelColophon
  onRequestChanges?: () => void
  className?: string
}

/** Interactive header pill that opens the full multi-model build colophon popover. */
export function ModelColophonButton({ colophon, onRequestChanges, className }: ModelColophonButtonProps) {
  const { t } = useTranslation(['course', 'common'])
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [panelSize, setPanelSize] = useState<{ width: number; height: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const close = useCallback((restoreFocus = false) => {
    setRect(null)
    if (restoreFocus && btnRef.current?.isConnected) btnRef.current.focus({ preventScroll: true })
  }, [])

  const toggle = () => {
    if (rect) {
      close(false)
      return
    }
    setPanelSize(null)
    setRect(btnRef.current?.getBoundingClientRect() ?? null)
  }

  useEffect(() => {
    if (!rect) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (!btnRef.current?.contains(target) && !panelRef.current?.contains(target)) close(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      close(true)
    }
    const onViewport = (event: Event) => {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return
      close(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', onViewport)
    window.addEventListener('scroll', onViewport, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', onViewport)
      window.removeEventListener('scroll', onViewport, true)
    }
  }, [rect, close])

  useLayoutEffect(() => {
    const el = panelRef.current
    if (!rect || !el) return
    el.focus({ preventScroll: true })
    const measured = { width: el.offsetWidth, height: el.scrollHeight }
    setPanelSize((prev) => (prev && prev.width === measured.width && prev.height === measured.height ? prev : measured))
  }, [rect, colophon.groups.length])

  const estimate = { width: 328, height: 320 }
  const place = rect
    ? placePopover(rect, { width: window.innerWidth, height: window.innerHeight }, panelSize ?? estimate, { align: 'start' })
    : null

  const primaryGroup = colophon.groups[0]
  const totalTokens = (colophon.promptTokens ?? 0) + (colophon.completionTokens ?? 0)

  return (
    <span className={cx('inline-flex items-center', className)}>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        aria-expanded={!!rect}
        aria-haspopup="dialog"
        title={colophon.detail}
        className="inline-flex items-center gap-1.5 max-w-full rounded-full border-[0.5px] border-line bg-paper2/85 hover:bg-fill1 px-2.5 py-0.5 t-ui text-[12px] leading-tight text-text2 hover:text-text transition-colors cursor-pointer"
      >
        <ProviderLogo
          model={primaryGroup?.rawModel || colophon.models[0] || colophon.label}
          provider={primaryGroup?.provider ? { label: primaryGroup.provider } : { label: colophon.detail }}
          size={14}
          decorative
        />
        <span className="truncate max-w-[220px] font-medium">{colophon.label}</span>
        {colophon.hybrid && (
          <span className="inline-flex items-center gap-1 rounded-full bg-accent-wash px-1.5 py-px text-[10px] font-medium text-accent-text shrink-0">
            <Icon name="flow" size={10} />
            {t('colophon.hybrid')}
          </span>
        )}
        <Icon name="chevron-down" size={11} className={cx('shrink-0 text-text3 transition-transform duration-150', !!rect && 'rotate-180')} />
      </button>

      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {rect && place && (
            <motion.div
              ref={panelRef}
              role="dialog"
              tabIndex={-1}
              aria-label={t('colophon.title')}
              className="fixed z-[95] material-menu w-[328px] max-w-[calc(100vw-16px)] rounded-[14px] p-3.5 overflow-auto overscroll-contain print:hidden"
              style={{ left: place.left, top: place.top, bottom: place.bottom, maxHeight: place.maxHeight }}
              initial={{ opacity: 0, y: place.above ? 6 : -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: place.above ? 4 : -4, scale: 0.98 }}
              transition={{ duration: 0.15 }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="t-caption font-semibold uppercase tracking-wide text-text3">{t('colophon.title')}</span>
                    {colophon.hybrid && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent-wash px-1.5 py-px text-[10px] font-medium text-accent-text">
                        <Icon name="flow" size={10} />
                        {t('colophon.hybrid')}
                      </span>
                    )}
                  </div>
                  {colophon.hybrid && <p className="t-caption text-text3 mt-0.5">{t('colophon.hybridHint')}</p>}
                </div>
                {colophon.date && (
                  <span className="t-caption text-text3 shrink-0 tabular">
                    {fmtDate(colophon.date, { day: 'numeric', month: 'short', year: 'numeric' })}
                  </span>
                )}
              </div>

              {colophon.groups.length > 0 && (
                <div className="mt-2.5 rounded-[10px] border-[0.5px] border-line-soft bg-paper2/65 p-2.5 flex flex-col gap-2">
                  {colophon.groups.map((g, idx) => (
                    <div key={`${g.label}-${idx}`} className="flex items-start gap-2.5">
                      <ProviderLogo
                        model={g.rawModel || g.label}
                        provider={g.provider ? { label: g.provider } : undefined}
                        size={16}
                        tone="brand"
                        decorative
                        className="mt-0.5 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="t-ui font-semibold text-text truncate">{g.label}</span>
                          {g.provider && <span className="t-caption text-text3 truncate shrink-0 max-w-[130px]">{g.provider}</span>}
                        </div>
                        <div className="t-caption text-text2 leading-snug mt-0.5">
                          {g.roles.map((r) => t(`colophon.roles.${r}`, { defaultValue: r })).join(' · ')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {(colophon.depth || colophon.durationSec || colophon.verified || totalTokens > 0) && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {colophon.depth && (
                    <span className="inline-flex items-center gap-1 rounded-[8px] bg-fill1 px-2 py-1 t-caption text-text2">
                      <Icon name="layers" size={12} className="text-text3" />
                      {t(`colophon.depth.${colophon.depth}`, { defaultValue: colophon.depth })}
                    </span>
                  )}
                  {colophon.durationSec !== undefined && colophon.durationSec > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-[8px] bg-fill1 px-2 py-1 t-caption text-text2 tabular">
                      <Icon name="clock" size={12} className="text-text3" />
                      {formatDuration(colophon.durationSec)}
                    </span>
                  )}
                  {colophon.verified !== undefined && colophon.verified > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-[8px] bg-fill1 px-2 py-1 t-caption text-text2 tabular">
                      <Icon name="check-circle" size={12} className="text-ok" />
                      {t('colophon.verified', { count: colophon.verified })}
                      {colophon.fixed ? ` · ${t('colophon.fixed', { count: colophon.fixed })}` : ''}
                      {colophon.flagged ? ` · ${t('colophon.flagged', { count: colophon.flagged })}` : ''}
                    </span>
                  )}
                  {totalTokens > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-[8px] bg-fill1 px-2 py-1 t-caption text-text2 tabular">
                      {colophon.cachedTokens && colophon.cachedTokens > 0
                        ? t('colophon.tokensCached', { total: formatTokenCount(totalTokens), cached: formatTokenCount(colophon.cachedTokens) })
                        : t('colophon.tokens', { total: formatTokenCount(totalTokens) })}
                    </span>
                  )}
                </div>
              )}

              {(colophon.runId || onRequestChanges) && (
                <div className="mt-3 pt-2.5 border-t-[0.5px] border-line-soft flex items-center gap-2">
                  {colophon.runId && (
                    <button
                      type="button"
                      onClick={() => {
                        const runId = colophon.runId!
                        close(false)
                        navigate({ name: 'run', id: runId })
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-fill1 hover:bg-fill2 px-2.5 py-1.5 t-caption font-medium text-text transition-colors cursor-pointer"
                    >
                      <Icon name="history" size={13} />
                      {t('colophon.viewRun')}
                    </button>
                  )}
                  {onRequestChanges && (
                    <button
                      type="button"
                      onClick={() => {
                        close(false)
                        onRequestChanges()
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-[9px] bg-accent-wash hover:opacity-90 px-2.5 py-1.5 t-caption font-medium text-accent-text transition-opacity cursor-pointer"
                    >
                      <Icon name="refine" size={13} />
                      {t('colophon.refine')}
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </span>
  )
}
