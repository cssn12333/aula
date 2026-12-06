// Sondeo de una dirección SIN sesión (port de StudyPlatformProbe.swift): descarga la página pública (normalmente la de acceso)
// sin cookies, apuntando cada redirección, y la pasa por el detector. Sirve para proponer el tipo y el nombre al añadirla.
// Las redirecciones se siguen a mano y se para ANTES de un salto que empezaría un inicio de sesión (el proveedor de
// identidad o el arranque del SSO de la plataforma, p. ej. /auth/oidc/): el alta nunca empieza un acceso de Microsoft.
import type { PlatformProbeResult } from '@shared/platforms/types'
import { closedPlatformNotice, detectFromHops, extractMoodleConfig, hostOf, normalizePlatformURL, pageTitle, startsSignIn } from '@engine/platforms'
import { pick, tr } from '@shared/ai/i18n'
import { isNonPublicAddress, parseIPv4Literal, parseIPv6, verdictForHost, type Resolver } from '../ingest/extract/web'
import { isServerMode } from '../remote/server-mode'
import { createNodeHttpFetch, type HttpFetch, type HttpResponse, HttpError, isRedirect, nextHop } from './http'

/** Saltos que se siguen como mucho. */
const MAX_HOPS = 10

/** Direcciones de metadatos de nube / enlace local / 0.0.0.0: nunca son una plataforma de estudio válida. */
function isLinkLocalOrUnspecified(raw: string): boolean {
  let host = raw.toLowerCase().replace(/^\[|\]$/g, '')
  const zone = host.indexOf('%')
  if (zone >= 0) host = host.slice(0, zone)
  const v4 = parseIPv4Literal(host)
  if (v4 !== null) {
    const a = (v4 >>> 24) & 255
    const b = (v4 >>> 16) & 255
    return a === 0 || (a === 169 && b === 254)
  }
  const v6 = parseIPv6(host)
  if (v6) {
    if (v6.every((x) => x === 0)) return true
    if (v6[0] === 0xfe && (v6[1] & 0xc0) === 0x80) return true
    if (v6.slice(0, 10).every((x) => x === 0) && v6[10] === 0xff && v6[11] === 0xff) {
      return v6[12] === 0 || (v6[12] === 169 && v6[13] === 254)
    }
  }
  return false
}

async function assertSafeProbeTarget(url: string, startOrigin: string, allowPrivateInitial: boolean, resolver?: Resolver): Promise<void> {
  const target = new URL(url)
  const host = target.hostname
  if (isLinkLocalOrUnspecified(host)) {
    throw new HttpError('network', tr('Esa dirección apunta a una red local o de metadatos bloqueada.', 'That address points to a blocked local or metadata network.'))
  }
  const sameOrigin = target.origin === startOrigin
  // En servidor sin ventana, ni el origen inicial puede apuntar a red privada/loopback; en escritorio se permiten intranets
  // en el origen inicial (Moodle de campus), pero nunca redirecciones a otro origen privado/local ni metadatos.
  if (!sameOrigin || !allowPrivateInitial) {
    const v = await verdictForHost(host, resolver)
    if (!v.allowed) {
      throw new HttpError('network', tr('Esa dirección apunta a una red local o privada no permitida.', 'That address points to a private or local network that isn’t allowed.'))
    }
  } else if (resolver) {
    const addrs = await resolver(host.toLowerCase().replace(/\.+$/, ''))
    if (addrs.some((a) => isLinkLocalOrUnspecified(a))) {
      throw new HttpError('network', tr('Esa dirección apunta a una red de metadatos bloqueada.', 'That address points to a blocked metadata network.'))
    }
  } else if (isNonPublicAddress(host) && isLinkLocalOrUnspecified(host)) {
    throw new HttpError('network', tr('Esa dirección apunta a una red de metadatos bloqueada.', 'That address points to a blocked metadata network.'))
  }
}

/** El sondeo con lo que solo usa el proceso principal: el `wwwroot` de Moodle de la página final (su raíz de verdad). */
export interface PlatformProbeOutcome extends PlatformProbeResult {
  wwwroot?: string
}

/** `M.cfg.wwwroot` de la página, si es una dirección web válida. */
export function probeWwwroot(html: string): string | null {
  const w = extractMoodleConfig(html).wwwroot
  if (!w) return null
  try {
    const u = new URL(w)
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? w : null
  } catch {
    return null
  }
}

export async function probePlatform(
  rawURL: string,
  fetch: HttpFetch = createNodeHttpFetch(),
  opts: { timeoutMs?: number; maxBytes?: number; resolver?: Resolver; allowPrivate?: boolean } = {}
): Promise<PlatformProbeOutcome> {
  const url = normalizePlatformURL(rawURL)
  if (!url) return { url: rawURL, finalURL: rawURL, kind: null, confidence: null, error: tr('La dirección no es válida.', 'That address isn’t valid.') }
  const notice = closedPlatformNotice(hostOf(url) ?? '')
  const base: PlatformProbeResult = { url, finalURL: url, kind: null, confidence: null, ...(notice ? { notice: pick(notice) } : {}) }
  try {
    const walk = await walkProbe(url, fetch, opts)
    // parado antes de un inicio de sesión: no hay HTML de la plataforma (el del 3xx no dice nada)
    const html = walk.stopped ? '' : walk.res.text()
    const title = pageTitle(html)
    const d = detectFromHops(walk.hops, html || null, title)
    const wwwroot = probeWwwroot(html)
    return {
      ...base, finalURL: walk.finalURL, httpStatus: walk.res.status, ...(title ? { title } : {}), kind: d?.kind ?? null,
      confidence: d?.confidence ?? null, ...(wwwroot ? { wwwroot } : {})
    }
  } catch (err) {
    // sin red se detecta igual por la dirección
    const d = detectFromHops([url], null, null)
    const msg = err instanceof HttpError && err.code === 'too_large' ? tr('La página es demasiado grande.', 'The page is too large.') : err instanceof Error ? err.message : String(err)
    return { ...base, kind: d?.kind ?? null, confidence: d?.confidence ?? null, error: `${tr('No pude abrir la página', 'I couldn’t open the page')}: ${msg}` }
  }
}

/** Lo que queda tras seguir las redirecciones del sondeo: las direcciones (la primera incluida) y la última respuesta. */
interface ProbeWalk {
  hops: string[]
  res: HttpResponse
  /** La última dirección pedida (si se paró, la página de la plataforma de antes del salto: nunca la del proveedor). */
  finalURL: string
  /** Se paró antes de un salto que empezaría un inicio de sesión (es la última de `hops`, sin pedirla). */
  stopped: boolean
}

async function walkProbe(url: string, fetch: HttpFetch, opts: { timeoutMs?: number; maxBytes?: number; resolver?: Resolver; allowPrivate?: boolean }): Promise<ProbeWalk> {
  const hops = [url]
  let current = url
  const startOrigin = new URL(url).origin
  const allowPrivateInitial = opts.allowPrivate ?? !isServerMode()
  await assertSafeProbeTarget(current, startOrigin, allowPrivateInitial, opts.resolver)
  // el tope de tiempo es para todo el sondeo, no para cada salto
  const deadline = Date.now() + (opts.timeoutMs ?? 15_000)
  for (let hop = 0; ; hop++) {
    const res = await fetch(current, {
      headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
      redirect: 'manual', maxBytes: opts.maxBytes ?? 600_000, truncate: true, timeoutMs: Math.max(1000, deadline - Date.now())
    })
    // un `fetch` que siguió solo las redirecciones las trae apuntadas
    hops.push(...res.redirects)
    current = res.url || current
    if (hops[hops.length - 1] !== current) hops.push(current)
    const next = isRedirect(res.status) ? nextHop(current, res.headers.get('location')) : null
    if (!next) return { hops, res, finalURL: current, stopped: false }
    hops.push(next)
    if (startsSignIn(current, next)) return { hops, res, finalURL: current, stopped: true }
    if (hop >= MAX_HOPS) throw new HttpError('too_many_redirects', tr('Demasiadas redirecciones', 'Too many redirects'))
    await assertSafeProbeTarget(next, startOrigin, allowPrivateInitial, opts.resolver)
    current = next
  }
}
