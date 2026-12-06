import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeCalendarEvent } from '@engine/calendar'
import { backupPath } from '../fs'
import { ChangeHistory } from '../store/history/changeHistory'
import { ChangeContext } from '../store/history/context'
import { CalendarStore } from './store'

const dirs: string[] = []
function tempRoot(): string {
  const d = mkdtempSync(join(tmpdir(), 'aula-cal-store-'))
  dirs.push(d)
  return d
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('CalendarStore · recuperación desde .bak sin pérdida', () => {
  it('si body() falla durante la recuperación desde .bak, el calendario NO se borra', () => {
    const root = tempRoot()
    const store = new CalendarStore(root)
    // Primera escritura crea calendar.json; la segunda crea .calendar.json.bak con el evento 1
    store.modify((f) => { f.events.push(makeCalendarEvent({ id: 'e1', title: 'Examen 1', kind: 'exam', start: new Date('2026-12-10T09:00:00Z') })) })
    store.modify((f) => { f.events.push(makeCalendarEvent({ id: 'e2', title: 'Examen 2', kind: 'exam', start: new Date('2026-12-11T09:00:00Z') })) })
    expect(existsSync(backupPath(store.fileURL))).toBe(true)
    // Corromper calendar.json
    writeFileSync(store.fileURL, '{roto')
    // Un modify que lanza error no debe borrar calendar.json ni dejar vacío el calendario
    expect(() => store.modify(() => { throw new Error('fallo de validación') })).toThrow('fallo de validación')
    expect(store.read().events.map((e) => e.id)).toEqual(['e1'])
  })

  it('deshacer un cambio de IA sobre un archivo recuperado desde .bak restaura el calendario en vez de borrarlo', () => {
    const root = tempRoot()
    const history = new ChangeHistory(root)
    const store = new CalendarStore(root, { history: () => history })
    store.modify((f) => { f.events.push(makeCalendarEvent({ id: 'e1', title: 'Examen 1', kind: 'exam', start: new Date('2026-12-10T09:00:00Z') })) })
    store.modify((f) => { f.events.push(makeCalendarEvent({ id: 'e2', title: 'Examen 2', kind: 'exam', start: new Date('2026-12-11T09:00:00Z') })) })
    writeFileSync(store.fileURL, '{roto')
    ChangeContext.run({ group: 'g1', kind: 'chat', label: 'Añadir evento' }, () => {
      store.modify((f) => { f.events.push(makeCalendarEvent({ id: 'e3', title: 'Repaso IA', kind: 'study', start: new Date('2026-12-12T09:00:00Z') })) })
    })
    expect(store.read().events.map((e) => e.id)).toEqual(['e1', 'e3'])
    history.undo('g1')
    expect(store.read().events.map((e) => e.id)).toEqual(['e1'])
  })
})
