// Cobertura específica del módulo de verificación independiente (claves, formato, matching, árbitro y aplicación).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeExercise, makePack, makeSkill, makeSkillRef, type Answer, type Exercise, type MatchingAnswer } from '@shared/schema'
import { Library, type PackStore } from '../store'
import { boundValidator } from '../study/assets'
import {
  applyVerification,
  decodeVerificationFile,
  isVerifiable,
  labeledParts,
  listDisagreements,
  listExercisesToSolve,
  matchKey,
  matchingRightOrder,
  parseMatching,
  parseSolverAnswer,
  presentation,
  renderPlain,
  resolveDisagreement,
  seededShuffle,
  submitSolution,
  VerificationStore
} from './verification'
import type { ToolContext } from './context'

const numAns = (value: string): Answer => ({
  kind: 'numeric',
  value,
  alternatives: [],
  absTol: 0,
  relTol: 0,
  form: 'any',
  unitMode: 'ignore',
  angle: 'radians'
})

const shortAns = (accepted: string[]): Answer => ({
  kind: 'short',
  accepted,
  keywords: [],
  typoTolerance: false,
  aiGrade: false
})

const openAns = (text: string): Answer => ({
  kind: 'open',
  modelAnswer: text,
  rubric: [{ text, points: 1 }]
})

function ex(partial: Partial<Exercise> & Pick<Exercise, 'id' | 'answer'>): Exercise {
  return makeExercise({
    skill: 's1',
    level: 1,
    prompt: [{ id: 'p1', type: 'text', md: 'Resuelve.' }],
    ...partial
  })
}

describe('verification helpers', () => {
  it('renderPlain serializa texto, matemáticas, tablas, callouts e identifica imágenes', () => {
    const plain = renderPlain([
      { id: '1', type: 'text', md: 'Hola' },
      { id: '2', type: 'math', tex: 'x^2' },
      { id: '3', type: 'callout', kind: 'tip', title: 'Nota', md: 'cuidado' },
      { id: '4', type: 'table', headers: ['A', 'B'], rows: [['1', '2']], align: ['left', 'left'], highlightRows: [], firstColumnIsHeader: false }
    ])
    expect(plain.hasImage).toBe(false)
    expect(plain.text).toContain('$$x^2$$')
    expect(plain.text).toContain('**Nota** cuidado')
    expect(plain.text).toContain('| A | B |')

    const withImg = renderPlain([{ id: 'i1', type: 'image', asset: 'a.png', alt: 'Gráfica', hotspots: [] }])
    expect(withImg.hasImage).toBe(true)
    expect(withImg.text).toContain('[Image: Gráfica]')
  })

  it('seededShuffle es determinista para una misma semilla y no muta la entrada', () => {
    const src = ['a', 'b', 'c', 'd', 'e']
    const first = seededShuffle(src, 'seed-1')
    const second = seededShuffle(src, 'seed-1')
    expect(first).toEqual(second)
    expect(src).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect([...first].sort()).toEqual(src)
  })

  it('matchKey normaliza tildes, espacios, $ y comandos de espaciado LaTeX', () => {
    expect(matchKey('$\\left( Á \\, + \\\\beta \\right)$')).toBe('(a+\\beta)')
  })

  it('labeledParts extrae partes etiquetadas por línea o punto y coma', () => {
    expect(labeledParts('a) 4\nb) x = 2', ['a', 'b'])).toEqual({ a: '4', b: 'x = 2' })
    expect(labeledParts('(a) 1; (b) 2', ['a', 'b'])).toEqual({ a: '1', b: '2' })
    expect(labeledParts('a) solo una', ['a', 'b'])).toBeUndefined()
  })

  it('isVerifiable excluye abiertos, label e imágenes', () => {
    expect(isVerifiable(ex({ id: 'e1', answer: numAns('4') }))).toBe(true)
    expect(isVerifiable(ex({ id: 'e2', answer: openAns('bien') }))).toBe(false)
    expect(
      isVerifiable(
        ex({
          id: 'e3',
          prompt: [{ id: 'img', type: 'image', asset: 'fig.png', alt: 'fig', hotspots: [] }],
          answer: numAns('4')
        })
      )
    ).toBe(false)
  })

  it('presentation genera instrucciones y distractores barajados para matching, ordering y multi', () => {
    const matching: MatchingAnswer = {
      pairs: [
        { left: 'H2O', right: 'Agua' },
        { left: 'NaCl', right: 'Sal' }
      ],
      extraRights: ['Aire']
    }
    const pm = presentation(ex({ id: 'm1', answer: { kind: 'matching', ...matching } }))
    expect(pm?.extra.left).toEqual(['H2O', 'NaCl'])
    expect((pm?.extra.right_shuffled as string[]).sort()).toEqual(['Agua', 'Aire', 'Sal'])

    const multi = presentation(
      ex({
        id: 'mu1',
        answer: {
          kind: 'multi',
          parts: [
            { label: 'a', prompt: [{ id: 'p1', type: 'text', md: 'Parte A' }], answer: shortAns(['si']), points: 1, hints: [] },
            { label: 'b', prompt: [{ id: 'p2', type: 'text', md: 'Parte B' }], answer: { kind: 'truefalse', value: true, explainWhy: false }, points: 1, hints: [] }
          ]
        }
      })
    )
    expect(multi?.format).toContain('"a"')
    expect(multi?.format).toContain('"b"')
  })

  it('parseMatching acepta objeto, cadena JSON, líneas flecha y posiciones 1-based', () => {
    const m: MatchingAnswer = {
      pairs: [
        { left: 'Ácido', right: 'pH < 7' },
        { left: 'Base', right: 'pH > 7' }
      ],
      extraRights: ['pH = 7']
    }
    const rightOrder = matchingRightOrder(m, 'm1')
    const pAcid = rightOrder.indexOf('pH < 7') + 1
    const pBase = rightOrder.indexOf('pH > 7') + 1

    expect(parseMatching(m, { Ácido: 'pH < 7', Base: 'pH > 7' }, rightOrder).ok).toBe(true)
    expect(parseMatching(m, `{"Acido": ${pAcid}, "Base": ${pBase}}`, rightOrder).ok).toBe(true)
    expect(parseMatching(m, 'Acido -> pH < 7\nBase -> pH > 7', rightOrder).ok).toBe(true)
    const missing = parseMatching(m, { Ácido: 'pH < 7' }, rightOrder)
    expect(missing.ok).toBe(false)
  })

  it('parseSolverAnswer valida cloze, ordering, multi y rechaza vacíos o abiertos', () => {
    const cloze: Answer = {
      kind: 'cloze',
      text: 'A ___ y ___',
      blanks: [
        { accepted: ['1'], numeric: true },
        { accepted: ['2'], numeric: true }
      ]
    }
    expect(parseSolverAnswer(cloze, '1 | 2').ok).toBe(true)
    expect(parseSolverAnswer(cloze, 'solo uno').ok).toBe(false)

    expect(parseSolverAnswer({ kind: 'ordering', items: ['Paso 1', 'Paso 2'] }, '["Paso 1", "Paso 2"]').ok).toBe(true)
    expect(parseSolverAnswer({ kind: 'ordering', items: ['Paso 1', 'Paso 2'] }, '["Paso 1", "Paso 1"]').ok).toBe(false)

    const multiAns: Answer = {
      kind: 'multi',
      parts: [
        { label: 'a', prompt: [], answer: { kind: 'truefalse', value: true, explainWhy: false }, points: 1, hints: [] },
        { label: 'b', prompt: [], answer: shortAns(['ok']), points: 1, hints: [] }
      ]
    }
    expect(parseSolverAnswer(multiAns, 'a) true\nb) ok').ok).toBe(true)
    expect(parseSolverAnswer(multiAns, ['true', 'ok']).ok).toBe(true)
    expect(parseSolverAnswer(multiAns, { a: 'true' }).ok).toBe(false)

    expect(parseSolverAnswer(openAns('r'), 'texto').ok).toBe(false)
    expect(parseSolverAnswer(numAns('5'), '   ').ok).toBe(false)
  })

  it('decodeVerificationFile ignora registros corruptos y conserva los válidos', () => {
    const decoded = decodeVerificationFile(
      {
        skill: 's1',
        presented: ['e1', 42],
        skipped: { e2: 'img', bad: 10 },
        records: {
          e1: { exerciseID: 'e1', outcome: 'match', solverAnswer: '4', work: 'w', feedback: 'correct', exerciseHash: 'abc', resolved: false },
          broken: { noId: true }
        }
      },
      'fallback'
    )
    expect(decoded?.presented).toEqual(['e1'])
    expect(decoded?.skipped).toEqual({ e2: 'img' })
    expect(Object.keys(decoded?.records ?? {})).toEqual(['e1'])
    expect(decodeVerificationFile('invalido', 's1')).toBeUndefined()
  })
})

describe('flujo completo de árbitro y verificación', () => {
  let root: string
  let store: PackStore
  let ctx: ToolContext

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'aula-verify-'))
    store = new Library(root, { recordsHistory: false }).createPack(
      makePack({
        id: '',
        title: 'Álgebra',
        units: [{ id: 'u1', title: 'U1', skillIDs: ['s1'] }],
        skills: [makeSkillRef({ id: 's1', title: 'Ecuaciones', unit: 'u1', objectives: ['Resolver'] })]
      })
    )
    store.saveSkill(
      makeSkill({
        id: 's1',
        title: 'Ecuaciones',
        exercises: [
          ex({ id: 'e1', answer: numAns('5') }),
          ex({ id: 'e2', answer: numAns('10') }),
          ex({ id: 'e3', answer: openAns('explica') })
        ]
      })
    )
    ctx = { store, validator: () => boundValidator(store), notify: () => {}, runID: 'run-1', assignedSkill: 's1' }
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  async function runTool(tool: { run: (a: never, c: never) => unknown }, args: unknown): Promise<{ isError: boolean; json: Record<string, unknown> }> {
    const res = await tool.run(args as never, { signal: new AbortController().signal, callId: 'c1' } as never)
    const obj = typeof res === 'string' ? { text: res, isError: false } : (res as { text: string; isError?: boolean })
    let json: Record<string, unknown> = {}
    try {
      json = JSON.parse(obj.text) as Record<string, unknown>
    } catch {
      json = {}
    }
    return { isError: Boolean(obj.isError) || json.ok === false, json }
  }

  it('exige modificar el ejercicio antes de resolver key_wrong y aplica los resultados al curso', async () => {
    const list = await runTool(listExercisesToSolve(ctx), {})
    expect(list.isError).toBe(false)
    expect(list.json.count).toBe(2)
    expect(list.json.skipped).toBe(1)

    // e1 coincide; e2 discrepa
    const s1 = await runTool(submitSolution(ctx), { exercise_id: 'e1', answer: '5', work: 'ok' })
    expect(s1.isError).toBe(false)
    expect(s1.json.remaining).toBe(1)

    const s2 = await runTool(submitSolution(ctx), { exercise_id: 'e2', answer: '9', work: 'me dio 9' })
    expect(s2.isError).toBe(false)
    expect(s2.json.remaining).toBe(0)

    // No ofrecido (abierto) → error
    const s3 = await runTool(submitSolution(ctx), { exercise_id: 'e3', answer: 'x', work: 'x' })
    expect(s3.isError).toBe(true)

    const dis = await runTool(listDisagreements(ctx), {})
    expect(dis.json.count).toBe(1)

    // key_wrong sin haber editado el ejercicio debe rechazarse
    const reject = await runTool(resolveDisagreement(ctx), { exercise_id: 'e2', verdict: 'key_wrong', note: 'era 9' })
    expect(reject.isError).toBe(true)

    // Corregimos la clave en el store y volvemos a resolver
    store.updateSkill('s1', (sk) => {
      sk.exercises = sk.exercises.map((e) => (e.id === 'e2' ? { ...e, answer: numAns('9') } : e))
    })
    const accept = await runTool(resolveDisagreement(ctx), { exercise_id: 'e2', verdict: 'key_wrong', note: 'Clave corregida a 9.' })
    expect(accept.isError).toBe(false)
    expect(accept.json.left).toBe(0)

    const origHash = VerificationStore.hash(store.loadSkill('s1').exercises[0])
    expect(origHash).toHaveLength(16)

    const summary = applyVerification(store, 'run-1', 's1', new Date('2026-12-01T12:00:00Z'))
    expect(summary).toEqual({ verified: 1, fixed: 1, flagged: 0, disagreements: 1, skipped: 1 })
    const updated = store.loadSkill('s1').exercises
    expect(updated.find((e) => e.id === 'e1')?.review?.state).toBe('verified')
    expect(updated.find((e) => e.id === 'e2')?.review?.state).toBe('fixed')
  })
})
