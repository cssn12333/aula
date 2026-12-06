// En Vitest las pruebas de componentes importan `@renderer/i18n` y renderizan al instante sin pasar por `screens.tsx`:
// precargamos todos los espacios de nombres síncronamente una sola vez por proceso de trabajo.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import i18n, { prepareBundle, SUPPORTED } from './index'

const LOCALES_DIR = join(__dirname, 'locales')
for (const lang of SUPPORTED) {
  const dir = join(LOCALES_DIR, lang)
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue
    const ns = file.slice(0, -5)
    if (i18n.hasResourceBundle(lang, ns)) continue
    const data = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, unknown>
    i18n.addResourceBundle(lang, ns, prepareBundle(data), true, true)
  }
}
