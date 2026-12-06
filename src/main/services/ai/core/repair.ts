// Lectura tolerante de JSON generado por modelos: delega en la implementación canónica de `@engine/base/jsonRepair`.
import {
  AMBIGUOUS_AFTER_NEWLINE,
  ambiguousIsCommand,
  extractCandidate,
  fixDecodedLaTeX,
  hasSuspiciousControlChars,
  JSONRepairFailure,
  LATEX_COMMANDS,
  repairJSON,
  repairParse
} from '@engine/base/jsonRepair'
import type { JSONValue } from '@shared/ai/json'

export {
  AMBIGUOUS_AFTER_NEWLINE,
  ambiguousIsCommand,
  extractCandidate,
  fixDecodedLaTeX,
  hasSuspiciousControlChars,
  JSONRepairFailure,
  LATEX_COMMANDS,
  repairJSON
}

/** Interpreta `text` como JSON, reparándolo si hace falta. Lanza `JSONRepairFailure` si ni así. */
export function parseLenientJSON(text: string): JSONValue {
  return repairParse(text) as JSONValue
}

export function tryParseLenientJSON(text: string): JSONValue | undefined {
  try {
    return parseLenientJSON(text)
  } catch {
    return undefined
  }
}

/** Repara el LaTeX con barra simple que quedó como caracteres de control en todas las cadenas de un valor. */
export function fixLaTeXInValue(v: JSONValue): JSONValue {
  if (typeof v === 'string') return fixDecodedLaTeX(v)
  if (Array.isArray(v)) return v.map(fixLaTeXInValue)
  if (v && typeof v === 'object') {
    const out: Record<string, JSONValue> = {}
    for (const [k, x] of Object.entries(v)) out[k] = fixLaTeXInValue(x)
    return out
  }
  return v
}
