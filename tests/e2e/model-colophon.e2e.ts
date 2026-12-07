import { test, expect } from 'playwright/test'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { go, homeWithDemoCourse, launch, readJSON } from './helpers'

test('la ficha de creación se abre con el teclado y devuelve el foco al curso', async () => {
  const home = homeWithDemoCourse()
  const id = 'test-provenance'
  const dir = join(home, 'Packs', id)
  renameSync(join(home, 'Packs', 'exam-2-math112'), dir)
  const file = join(dir, 'pack.json')
  const pack = readJSON<Record<string, unknown>>(file)
  pack.id = id
  pack.generation = [{
    id: 'run-provenance', date: '2026-11-01T13:00:00Z', model: 'gpt-6.2-sol', provider: 'Codex',
    summary: '', promptTokens: 124, completionTokens: 20, status: 'done'
  }]
  writeFileSync(file, JSON.stringify(pack))
  const { app, page } = await launch({ home })
  try {
    await go(page, { name: 'course', id })
    const badge = page.getByRole('button', { name: /GPT-6.2 Sol/i })
    await badge.focus()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Build colophon' })
    await expect(panel).toBeFocused()
    await expect(panel.getByText('144 tokens')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(badge).toBeFocused()
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})
