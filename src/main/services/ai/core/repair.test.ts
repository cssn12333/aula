// Pruebas directas de `@main/services/ai/core/repair` (delegando en `@engine/base/jsonRepair`).
import { describe, expect, it } from 'vitest'
import {
  ambiguousIsCommand,
  fixLaTeXInValue,
  JSONRepairFailure,
  parseLenientJSON,
  repairJSON,
  tryParseLenientJSON
} from './repair'

describe('ai/core/repair', () => {
  it('parseLenientJSON repara bloques ```json, comas finales, Python literals y LaTeX con barra simple', () => {
    const raw = 'Aquí tienes:\n```json\n{"expr": "\\frac{1}{2} + \\theta", "ok": True, "items": [1, 2,],}\n```'
    const parsed = parseLenientJSON(raw)
    expect(parsed).toEqual({ expr: '\\frac{1}{2} + \\theta', ok: true, items: [1, 2] })
  })

  it('cierra JSON truncado y preserva saltos de línea reales frente a comandos ambiguos', () => {
    expect(parseLenientJSON('{"a": "hola", "b": [1, 2')).toEqual({ a: 'hola', b: [1, 2] })
    const normalNewline = parseLenientJSON('{"text": "Paso 1\\nu = v0 + at"}')
    expect(normalNewline).toEqual({ text: 'Paso 1\nu = v0 + at' })
    const latexNu = parseLenientJSON('{"text": "$\\nu = c / \\lambda$"}')
    expect(latexNu).toEqual({ text: '$\\nu = c / \\lambda$' })
  })

  it('lanza JSONRepairFailure cuando ni tras reparar es JSON válido y tryParseLenientJSON devuelve undefined', () => {
    expect(() => parseLenientJSON('esto no es json ni de lejos')).toThrow(JSONRepairFailure)
    expect(tryParseLenientJSON('esto no es json')).toBeUndefined()
    expect(tryParseLenientJSON('{"x": 1}')).toEqual({ x: 1 })
  })

  it('fixLaTeXInValue repara recursivamente cadenas ya decodificadas en arrays y objetos', () => {
    const input = {
      title: 'Fórmula \frac{a}{b}',
      list: ['\theta = 0', 42, { nested: '\beta + \neq' }]
    }
    expect(fixLaTeXInValue(input)).toEqual({
      title: 'Fórmula \\frac{a}{b}',
      list: ['\\theta = 0', 42, { nested: '\\beta + \\neq' }]
    })
  })

  it('ambiguousIsCommand acepta null y undefined por igual y repairJSON sanea comentarios', () => {
    expect(ambiguousIsCommand(null, '{', false, false)).toBe(true)
    expect(ambiguousIsCommand(undefined, ' ', false, false)).toBe(false)
    expect(JSON.parse(repairJSON('{ /* comentario */ "a": None }'))).toEqual({ a: null })
  })
})
