// ¿A dónde puede conectarse el navegador de Aula (pestañas de lectura de la IA, ventana de inicio de sesión, descargas)?
// Nunca a este ordenador ni a la red local: 127.0.0.0/8, 10/8, 172.16/12, 192.168/16, 169.254/16 (metadatos de la nube),
// ::1, fc00::/7, fe80::/10, «localhost», *.local, *.internal, nombres de una sola palabra («router»)… El nombre se resuelve
// ANTES de conectar (y en cada redirección, porque cada salto vuelve a pasar por aquí), y si alguna de sus direcciones es
// privada, se corta. Así una página o un PDF con instrucciones no puede llevar a la IA al router, a Ollama ni a los
// metadatos de la nube (J3-3).
//
// Única excepción: la cuenta de una plataforma que el propio estudiante configuró EN su red local (un Moodle de la
// intranet del centro): esa sesión sí llega a la red local (es donde vive su plataforma y su inicio de sesión).
import { isNonPublicAddress, parseIPv4Literal, parseIPv6, verdictForHost, type Resolver } from '../ingest/extract/web'
import { hostOf } from '@engine/platforms'

const LOCAL_SIGNIN_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.home.arpa', '.corp', '.intranet', '.private', '.localdomain']

function isLoopbackOrMetadataIPv4(v: number): boolean {
  const a = (v >>> 24) & 255
  const b = (v >>> 16) & 255
  return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224
}

/** True for loopback (0/8, 127/8, ::, ::1), link-local/cloud metadata (169.254/16, fe80::/10), or multicast. */
export function isLoopbackOrMetadataAddress(text: string): boolean {
  let s = text.trim()
  const zone = s.indexOf('%')
  if (zone >= 0) s = s.slice(0, zone)
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1)
  const v4 = parseIPv4Literal(s)
  if (v4 !== null) return isLoopbackOrMetadataIPv4(v4)
  const b = parseIPv6(s)
  if (!b || b.length !== 16) return false
  const zero = (from: number, to: number): boolean => b.slice(from, to).every((x) => x === 0)
  const v4From = (i: number): number => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
  if (zero(0, 16) || (zero(0, 15) && b[15] === 1)) return true
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return isLoopbackOrMetadataIPv4(v4From(12))
  if (zero(0, 12)) return true
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) return isLoopbackOrMetadataIPv4(v4From(12))
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true
  if (b[0] === 0xff) return true
  return false
}

export interface DestinationGuardOptions {
  resolver: Resolver
  /** Cuánto se recuerda el veredicto de cada nombre (por defecto, 60 s). */
  ttlMs?: number
  now?: () => number
}

export interface DestinationGuard {
  /** null = se puede conectar; si no, por qué no. `allowPrivate` = la sesión de una plataforma de la red local. */
  check(url: string, allowPrivate: boolean): Promise<string | null>
  /** Relaxed guard for interactive sign-in windows under TUN/VPN proxies (allows domain SSO over private/TUN DNS, still blocks loopback/metadata). */
  checkSignIn(url: string, allowPrivate: boolean): Promise<string | null>
}

export function createDestinationGuard(opts: DestinationGuardOptions): DestinationGuard {
  const ttl = opts.ttlMs ?? 60_000
  const now = opts.now ?? Date.now
  // Solo se cachean bloqueos: cachear destinos permitidos durante 60 s abriría una ventana de DNS rebinding (TTL=0).
  const blocked = new Map<string, { reason: string; at: number }>()
  const signInCache = new Map<string, { reason: string | null; at: number }>()
  return {
    async check(url, allowPrivate) {
      let u: URL
      try {
        u = new URL(url)
      } catch {
        return 'invalid address'
      }
      // solo las direcciones de red; data:, blob: y las internas de Chromium no salen del equipo
      if (!/^(https?|wss?):$/.test(u.protocol)) return null
      if (allowPrivate) return null
      const host = u.hostname.toLowerCase()
      const hit = blocked.get(host)
      if (hit && now() - hit.at < ttl) return hit.reason
      const v = await verdictForHost(host, opts.resolver)
      if (v.allowed) {
        blocked.delete(host)
        return null
      }
      if (blocked.size > 2000) blocked.clear()
      blocked.set(host, { reason: v.reason, at: now() })
      return v.reason
    },
    async checkSignIn(url, allowPrivate) {
      let u: URL
      try {
        u = new URL(url)
      } catch {
        return 'invalid address'
      }
      if (!/^(https?|wss?):$/.test(u.protocol)) return null
      if (allowPrivate) return null
      let host = u.hostname.toLowerCase()
      if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
      while (host.endsWith('.')) host = host.slice(0, -1)
      if (!host) return 'invalid address'
      if (host === 'localhost' || LOCAL_SIGNIN_SUFFIXES.some((s) => host.endsWith(s)) || (!host.includes('.') && !host.includes(':'))) {
        return `«${u.hostname}» es una dirección local`
      }
      if (parseIPv4Literal(host) !== null || host.includes(':')) {
        return isNonPublicAddress(host) ? `«${u.hostname}» es una dirección local o privada` : null
      }
      const hit = signInCache.get(host)
      if (hit && now() - hit.at < ttl) return hit.reason
      const addresses = await opts.resolver(host).catch(() => [] as string[])
      const reason = addresses.some(isLoopbackOrMetadataAddress) ? `«${u.hostname}» apunta a loopback o metadatos de red` : null
      if (signInCache.size > 2000) signInCache.clear()
      signInCache.set(host, { reason, at: now() })
      return reason
    }
  }
}

/** ¿La plataforma de esta cuenta está en la red local (su dirección es local o privada)? Entonces su sesión puede llegar. */
export async function accountIsOnLocalNetwork(baseURL: string, resolver: Resolver): Promise<boolean> {
  const host = hostOf(baseURL)
  if (!host) return false
  const v = await verdictForHost(host, resolver)
  return !v.allowed
}

/** Segundos niveles de los dominios de país («uni.edu.ar», «uni.ac.uk»). */
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'edu', 'gov', 'gob', 'gouv', 'ac', 'mil', 'nom', 'sch', 'or', 'ne', 'go', 'ed'])

/** El «sitio» de un nombre: sus dos últimas partes («moodle.uni.local» → «uni.local»), o tres con un segundo nivel de país
 * («campus.uni.edu.ar» → «uni.edu.ar»). Un nombre de una sola palabra es su propio sitio. */
function siteOf(host: string): string {
  const parts = host.toLowerCase().replace(/\.+$/, '').split('.').filter(Boolean)
  // «*.localhost» (pruebas y desarrollo): todo es el mismo sitio, como si «localhost» fuera el dominio
  if (parts[parts.length - 1] === 'localhost') return 'localhost'
  if (parts.length <= 2) return parts.join('.')
  const take = SECOND_LEVEL.has(parts[parts.length - 2]) ? 3 : 2
  return parts.slice(-take).join('.')
}

const isIPLiteral = (host: string): boolean => /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')

/**
 * Con una plataforma de la red local, ¿puede esta dirección usar la red local? Solo los servidores de la propia plataforma
 * (su nombre o los de su mismo sitio: su CAS o su SSO de la intranet), nunca el resto de la red (A2-P2-10: antes la sesión
 * entera llegaba al router, a 127.0.0.1:11434…).
 */
export function privateAllowedFor(baseURL: string, url: string): boolean {
  const base = hostOf(baseURL)?.toLowerCase()
  const host = hostOf(url)?.toLowerCase()
  if (!base || !host) return false
  if (host === base) return true
  if (isIPLiteral(base) || isIPLiteral(host)) return false
  return siteOf(host) === siteOf(base)
}

