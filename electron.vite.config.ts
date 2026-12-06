import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { thirdPartyLicenses } from './scripts/build/third-party-licenses'
import { figureRenderAssets } from './scripts/build/figure-render-assets'

/** Deja solo .woff2 en katex.min.css: Electron, iOS Safari y Android WebView los soportan todos (−798 KB de .woff/.ttf). */
function stripLegacyKatexFonts(): Plugin {
  return {
    name: 'aula:strip-legacy-katex-fonts',
    enforce: 'pre',
    transform(code, id) {
      if (!/\.css(?:\?|$)/.test(id) || !code.includes('KaTeX_')) return null
      const next = code.replace(/,\s*url\([^)]*KaTeX_[^)]+\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/g, '')
      return next === code ? null : { code: next, map: null }
    }
  }
}

const alias = {
  '@shared': resolve(__dirname, 'src/shared'),
  '@engine': resolve(__dirname, 'src/engine'),
  '@main': resolve(__dirname, 'src/main'),
  '@renderer': resolve(__dirname, 'src/renderer/src')
}

export default defineConfig({
  main: {
    // thirdPartyLicenses: avisos de licencia de lo que va dentro de la app → out/THIRD_PARTY_LICENSES.txt
    plugins: [externalizeDepsPlugin(), thirdPartyLicenses('main', { production: true })],
    resolve: { alias },
    // compilación de auditoría: la app empaquetada acepta --remote-debugging-port (src/main/electron/debug-guard.ts)
    define: { __AULA_AUDIT_BUILD__: JSON.stringify(process.env.AULA_AUDIT_BUILD === '1') },
    build: {
      // electron-vite 6 no minifica por defecto: −1,9 MB en el asar y menos que leer al arrancar (J4-5)
      minify: true,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'aula-mcp': resolve(__dirname, 'src/main/mcp/aula-mcp.ts'),
          'ingest-worker': resolve(__dirname, 'src/main/ingest-worker.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin(), thirdPartyLicenses('preload')],
    resolve: { alias },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          browser: resolve(__dirname, 'src/preload/browser.ts')
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: { alias },
    plugins: [stripLegacyKatexFonts(), react(), tailwindcss(), figureRenderAssets(), thirdPartyLicenses('renderer', { css: ['src/renderer/src/styles.css', 'src/renderer/src/screens/figures/figure-render.css'] })],
    build: {
      // minificada: −4,6 MB de JavaScript (un 40 %), en el asar y en cada actualización (J4-5)
      minify: 'esbuild',
      chunkSizeWarningLimit: 4000,
      // La sesión de figuras sólo admite fuentes locales enumeradas, nunca fuentes data:.
      assetsInlineLimit: file => /\.(?:woff2?|ttf|otf)$/i.test(file) ? false : undefined,
      rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html'), raster: resolve(__dirname, 'src/renderer/raster.html'), 'figure-render': resolve(__dirname, 'src/renderer/figure-render.html') } }
    }
  }
})
