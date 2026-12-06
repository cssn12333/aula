// JSON compacto con claves ordenadas (como `JSONValue.compact` de BaseKit) y lectura tolerante de JSON escrito por modelos,
// delegando la reparación en `@engine/base/jsonRepair`.
import {
  extractCandidate,
  fixDecodedLaTeX,
  hasSuspiciousControlChars,
  JSONRepairFailure,
  repairJSON,
  repairParse
} from '@engine/base/jsonRepair'
import type { JSONObject } from './types'

export { extractCandidate, fixDecodedLaTeX, hasSuspiciousControlChars, repairJSON }

export function isObject(v: unknown): v is JSONObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Ordena las claves de los objetos (recursivo). */
export function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (isObject(v)) {
    const out: JSONObject = {}
    for (const key of Object.keys(v).sort()) {
      const value = v[key]
      if (value !== undefined) out[key] = sortKeys(value)
    }
    return out
  }
  return v
}

/** JSON compacto con claves ordenadas (estable para comparar y para los resúmenes). */
export function compactJSON(v: unknown): string {
  try {
    return JSON.stringify(sortKeys(v)) ?? 'null'
  } catch {
    return 'null'
  }
}

/** Texto utilizable de un valor: cadena tal cual; número/bool convertidos; null → ''; resto, JSON compacto. */
export function asText(v: unknown): string {
  if (typeof v === 'string') return v
  if (typeof v === 'number') return String(v)
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (v === null || v === undefined) return ''
  return compactJSON(v)
}

/** `JSON.parse` que devuelve `undefined` en vez de lanzar. */
export function tryParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// Accesores tolerantes para JSON externo (eventos de las CLIs, respuestas de servidores).
export function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}
export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}
/** Entero (como `JSONValue.int`: solo números con valor entero exacto). */
export function int(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) ? v : undefined
}
export function bool(v: unknown): boolean | undefined {
  return typeof v === 'boolean' ? v : undefined
}
export function arr(v: unknown): unknown[] | undefined {
  return Array.isArray(v) ? v : undefined
}
export function obj(v: unknown): JSONObject | undefined {
  return isObject(v) ? v : undefined
}
/** `get(o, 'a', 'b')` = `o?.a?.b` sobre JSON desconocido. */
export function get(v: unknown, ...keys: (string | number)[]): unknown {
  let cur: unknown = v
  for (const key of keys) {
    if (typeof key === 'number') {
      if (!Array.isArray(cur)) return undefined
      cur = cur[key]
    } else {
      if (!isObject(cur)) return undefined
      cur = cur[key]
    }
  }
  return cur
}

// MARK: Reparación (delega en `@engine/base/jsonRepair`)

export class JSONRepairError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JSONRepairError'
  }
}

/** Interpreta `text` como JSON, reparándolo si hace falta (LaTeX con una sola barra, comas finales, JSON truncado…). */
export function parseLenient(text: string): unknown {
  try {
    return repairParse(text)
  } catch (err) {
    if (err instanceof JSONRepairFailure) throw new JSONRepairError(err.message)
    throw new JSONRepairError('JSON inválido incluso tras repararlo')
  }
}

/** Aplica `fixDecodedLaTeX` a todas las cadenas de un valor (argumentos de herramientas ya decodificados). */
export function repairStrings(v: unknown): unknown {
  if (typeof v === 'string') return fixDecodedLaTeX(v)
  if (Array.isArray(v)) return v.map(repairStrings)
  if (isObject(v)) {
    const out: JSONObject = {}
    for (const [k, value] of Object.entries(v)) out[k] = repairStrings(value)
    return out
  }
  return v
}
