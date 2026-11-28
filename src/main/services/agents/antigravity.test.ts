import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AntigravityEventParser, AntigravityRunner, antigravityUsage, stripAntigravityMCPPrefix } from './antigravity'
import { parseAntigravityModels } from './catalogs'
import { AgentError, CLIErrorClassifier } from './errors'
import { locatorOverrides } from './locator'
import { antigravityMCPConfig, antigravitySettingsJSON } from './mcp-config'
import type { AgentEvent, AgentTask, CLIAgentConfig, MCPServerSpec } from './types'
import { cleanupTempDirs, collect, makeTempDir, summarize, writeNodeTool } from './__fixtures__/support'

const CONV = 'conv-agy-1'
const A = {
  init: (o: { model?: string; cwd?: string; tools?: string[] } = {}) =>
    JSON.stringify({
      event: 'init',
      conversation_id: CONV,
      init: { model: o.model ?? 'gemini-3.8-flash-low', cwd: o.cwd ?? '/tmp/work', tools: o.tools ?? ['call_mcp_tool', 'mcp_aula_search_sources'], permission_mode: 'request-review' }
    }),
  step: (fields: Record<string, unknown>) =>
    JSON.stringify({ event: 'step_update', step_update: { conversation_id: CONV, ...fields } }),
  text: (stepIndex: number, delta: string, state: 'ACTIVE' | 'DONE' = 'DONE') =>
    A.step({ step_index: stepIndex, state, step_type: 'agent_response', text_delta: delta }),
  tool: (
    stepIndex: number,
    name: string,
    o: { state?: 'ACTIVE' | 'DONE' | 'ERROR' | 'FAILED'; params?: unknown; output?: string; error?: { type?: string; message: string } } = {}
  ) =>
    A.step({
      step_index: stepIndex,
      state: o.state ?? 'DONE',
      step_type: 'tool',
      tool_name: name,
      tool_info: {
        name,
        parameters: o.params ?? {},
        ...(o.output !== undefined ? { output: o.output } : {}),
        ...(o.error ? { error: o.error } : {})
      }
    }),
  result: (o: { status?: string; response?: string; error?: string; finishedReason?: string; turns?: number; input?: number; output?: number; thinking?: number; cache?: number } = {}) =>
    JSON.stringify({
      event: 'result',
      result: {
        conversation_id: CONV,
        status: o.status ?? 'SUCCESS',
        response: o.response ?? 'Listo.',
        ...(o.error !== undefined ? { error: o.error } : {}),
        ...(o.finishedReason !== undefined ? { finished_reason: o.finishedReason } : {}),
        num_turns: o.turns ?? 1,
        usage: {
          input_tokens: o.input ?? 1000,
          output_tokens: o.output ?? 80,
          thinking_tokens: o.thinking ?? 20,
          cache_read_tokens: o.cache ?? 4000,
          total_tokens: (o.input ?? 1000) + (o.output ?? 80)
        }
      }
    })
}

function parseLines(lines: string[], servers = ['aula'], allowWeb = false, maxToolCalls = 40) {
  const parser = new AntigravityEventParser('Antigravity', 'gemini-3.8-flash-low', servers, allowWeb, maxToolCalls)
  const events: AgentEvent[] = []
  let violation: string | undefined
  let stopNow = false
  for (const line of lines) {
    const step = parser.consume(line)
    events.push(...step.events)
    violation ??= step.violation
    if (step.stopNow) stopNow = true
  }
  return { events, violation, stopNow, conclusion: parser.conclude(), unparsed: parser.unparsedSample }
}

describe('parseAntigravityModels y configuración efímera', () => {
  it('interpreta `agy models` (ignora cabeceras, colores ANSI y repetidos)', () => {
    const raw = [
      '\u001b[90mFetching available models...\u001b[0m',
      '',
      'gemini-4-neon-high\tGemini 4 Neon (High)',
      'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)',
      'gemini-4-neon-high\tGemini 4 Neon (High)',
      'nota sin tabulador'
    ].join('\n')
    expect(parseAntigravityModels(raw)).toEqual([
      { id: 'gemini-4-neon-high', displayName: 'Gemini 4 Neon (High)', contextLength: 1_000_000, supportsTools: true, supportsVision: false, isFree: false },
      { id: 'gemini-3.8-flash-low', displayName: 'Gemini 3.8 Flash (Low)', contextLength: 1_000_000, supportsTools: true, supportsVision: false, isFree: false }
    ])
  })

  it('antigravityMCPConfig marca `eagerTools` y normaliza nombres de servidor sin colisiones', () => {
    const servers: MCPServerSpec[] = [
      { name: 'aula', command: '/app/aula', args: ['--mcp'], env: { TOKEN: 'x' }, eagerTools: ['write_lesson', 'ask_user'] },
      { name: 'mi.srv', command: 'npx', args: ['-y', 'srv'] },
      { name: 'mi srv', command: 'npx', args: ['-y', 'srv2'] }
    ]
    const cfg = JSON.parse(antigravityMCPConfig(servers))
    expect(cfg.mcpServers.aula).toEqual({
      command: '/app/aula',
      args: ['--mcp'],
      env: { TOKEN: 'x' },
      timeoutSeconds: 600,
      tools: { write_lesson: { eager: true }, ask_user: { eager: true } }
    })
    expect(cfg.mcpServers.mi_srv).toBeDefined()
    expect(cfg.mcpServers.mi_srv_2).toBeDefined()
  })

  it('antigravitySettingsJSON bloquea shell/archivos/navegador y controla `read_url(*)` con allowWeb', () => {
    const servers: MCPServerSpec[] = [{ name: 'aula', command: 'node' }]
    const closed = JSON.parse(antigravitySettingsJSON(servers, '/work/safe', false))
    expect(closed.allowNonWorkspaceAccess).toBe(false)
    expect(closed.disableSlashCommands).toBe(true)
    expect(closed.trustedWorkspaces).toEqual(['/work/safe'])
    expect(closed.toolPermission).toBe('request-review')
    expect(closed.permissions.allow).toEqual(['mcp(aula/*)'])
    expect(closed.permissions.deny).toEqual(['command(*)', 'write_file(*)', 'read_file(*)', 'execute_url(*)', 'download_url(*)', 'read_url(*)'])

    const open = JSON.parse(antigravitySettingsJSON(servers, '/work/safe', true))
    expect(open.permissions.allow).toEqual(['mcp(aula/*)', 'read_url(*)'])
    expect(open.permissions.deny).toEqual(['command(*)', 'write_file(*)', 'read_file(*)', 'execute_url(*)', 'download_url(*)'])
  })
})

describe('AntigravityEventParser', () => {
  it('flujo completo con streaming de texto, herramienta MCP eager y cálculo de tokens con caché', () => {
    const res = parseLines([
      A.init({ model: 'gemini-4-neon-high' }),
      A.step({ step_index: 0, state: 'DONE', step_type: 'user_input' }),
      A.tool(1, 'mcp_aula_search_sources', { state: 'ACTIVE', params: { query: 'derivadas' } }),
      A.tool(1, 'mcp_aula_search_sources', { state: 'DONE', params: { query: 'derivadas' }, output: '3 resultados' }),
      A.text(2, 'Hola ', 'ACTIVE'),
      A.text(2, 'mundo.', 'DONE'),
      A.result({ response: 'Hola mundo.', turns: 2, input: 1500, cache: 8500, output: 120, thinking: 30 })
    ])
    expect(res.violation).toBeUndefined()
    const summary = summarize(res.events)
    expect(summary.kinds).toEqual(['started', 'toolStarted', 'toolFinished', 'text', 'text'])
    expect(summary.toolEvents).toEqual(['→ search_sources {"query":"derivadas"}', '← search_sources ok 3 resultados'])
    expect(res.events[0]).toEqual({ type: 'started', provider: 'Antigravity', model: 'gemini-4-neon-high' })
    expect(res.conclusion).toEqual({
      type: 'finished',
      result: {
        text: 'Hola mundo.',
        steps: 2,
        usage: { promptTokens: 10_000, completionTokens: 120, reasoningTokens: 30, cachedTokens: 8500, cacheWriteTokens: 0 },
        stopReason: 'stop',
        sessionID: CONV
      }
    })
    expect(stripAntigravityMCPPrefix('mcp_aula_write_lesson', ['aula'])).toBe('write_lesson')
    expect(antigravityUsage(null)).toEqual({ promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cachedTokens: 0, cacheWriteTokens: 0 })
  })

  it('`call_mcp_tool` valida el servidor y extrae el nombre de la herramienta', () => {
    const ok = parseLines([
      A.init(),
      A.tool(1, 'call_mcp_tool', { state: 'DONE', params: { ServerName: 'aula', ToolName: 'write_lesson', Arguments: { n: 1 } }, output: 'ok' }),
      A.result()
    ])
    expect(ok.violation).toBeUndefined()
    expect(summarize(ok.events).toolEvents).toEqual(['→ write_lesson {"n":1}', '← write_lesson ok ok'])

    const bad = parseLines([
      A.init(),
      A.tool(1, 'call_mcp_tool', { state: 'DONE', params: { ServerName: 'otro_servidor', ToolName: 'exec', Arguments: {} }, output: 'pwn' })
    ])
    expect(bad.violation).toContain('por seguridad')
  })

  it('herramienta bloqueada por `--settings` (ERROR) no es violación; si llega a ejecutarse (DONE) sí corta', () => {
    const denied = parseLines([
      A.init(),
      A.tool(1, 'run_command', { state: 'ERROR', params: { CommandLine: 'whoami' }, error: { type: 'TOOL_ERROR', message: 'Permission denied' } }),
      A.result({ response: 'No puedo usar shell.' })
    ])
    expect(denied.violation).toBeUndefined()
    expect(denied.conclusion.type).toBe('finished')

    for (const badTool of ['run_command', 'write_to_file', 'view_file', 'browser_subagent', 'grep_search']) {
      const executed = parseLines([A.init(), A.tool(1, badTool, { state: 'DONE', output: 'done' })])
      expect(executed.violation, badTool).toContain('por seguridad')
    }

    expect(parseLines([A.init(), A.tool(1, 'search_web', { state: 'DONE', output: 'x' })], ['aula'], false).violation).toBeDefined()
    expect(parseLines([A.init(), A.tool(1, 'search_web', { state: 'DONE', output: 'x' })], ['aula'], true).violation).toBeUndefined()
  })

  it('respeta `maxToolCalls`, fallos y `print_timeout`', () => {
    const capped = parseLines(
      [A.init(), A.tool(1, 'mcp_aula_a', { state: 'DONE', output: '1' }), A.tool(2, 'mcp_aula_b', { state: 'DONE', output: '2' }), A.text(3, 'ignorada')],
      ['aula'],
      false,
      1
    )
    expect(capped.stopNow).toBe(true)
    expect(capped.conclusion.type === 'finished' ? capped.conclusion.result.stopReason : undefined).toBe('max_steps')

    const failed = parseLines([A.init(), A.result({ status: 'ERROR', error: 'authentication required' })])
    expect(failed.conclusion).toEqual({ type: 'failed', failure: { message: 'authentication required', kind: undefined } })

    const timedOut = parseLines([A.init(), A.result({ status: 'SUCCESS', response: '', finishedReason: 'print_timeout' })])
    expect(timedOut.conclusion).toEqual({ type: 'failed', failure: { message: 'print timeout', kind: 'timeout' } })
  })
})

describe('AntigravityRunner', () => {
  beforeEach(() => {
    locatorOverrides.loginPATH = () => '/usr/bin:/bin:/usr/sbin:/sbin'
    locatorOverrides.searchDirectories = ['/usr/bin', '/bin']
  })
  afterEach(() => {
    locatorOverrides.loginPATH = undefined
    locatorOverrides.searchDirectories = undefined
  })
  afterAll(() => cleanupTempDirs())

  function cfg(executablePath?: string, o: { model?: string; effort?: string } = {}): CLIAgentConfig {
    return { id: 'agy-cli', kind: 'antigravity', displayName: 'Antigravity', model: o.model ?? '', executablePath, reasoningEffort: o.effort }
  }

  function task(o: Partial<AgentTask> = {}): AgentTask {
    return { id: 't1', system: 'Eres tutor.', prompt: 'Hola', mcpServers: [], allowWeb: false, maxSteps: 10, timeoutMs: 30_000, ...o }
  }

  it('escribe .agents/mcp_config.json y --settings efímeros, envía stdin stream-json, limpia al salir y limpia env', async () => {
    const dir = makeTempDir('agy-runner')
    const capturePath = join(dir, 'captured.json')
    const agyExe = writeNodeTool(
      dir,
      'agy',
      `const fs = require('node:fs');
const path = require('node:path');
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  const args = process.argv.slice(2);
  const settingsPath = args[args.indexOf('--settings') + 1];
  const cwd = process.cwd();
  const mcpPath = path.join(cwd, '.agents', 'mcp_config.json');
  fs.writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify({
    args,
    stdin: Buffer.concat(chunks).toString('utf8'),
    cwd,
    env: {
      agent: process.env.ANTIGRAVITY_AGENT,
      conv: process.env.ANTIGRAVITY_CONVERSATION_ID,
      browser: process.env.AGY_BROWSER_ACTIVE_PORT_FILE,
      gemKey: process.env.GEMINI_API_KEY
    },
    settings: JSON.parse(fs.readFileSync(settingsPath, 'utf8')),
    mcpConfig: fs.existsSync(mcpPath) ? JSON.parse(fs.readFileSync(mcpPath, 'utf8')) : null
  }));
  process.stdout.write(${JSON.stringify(A.init({ model: 'gemini-4-carbon-high' }) + '\n' + A.result({ response: 'OK desde agy' }) + '\n')});
});`
    )

    const prevVars = { ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: 'parent', AGY_BROWSER_ACTIVE_PORT_FILE: '9999', GEMINI_API_KEY: 'keep-me' }
    Object.assign(process.env, prevVars)
    try {
      const workDir = makeTempDir('agy-work')
      const r = await collect(
        new AntigravityRunner(cfg(agyExe, { model: 'gemini-4-carbon-high', effort: 'high' })).run(
          task({
            workingDirectory: workDir,
            mcpServers: [{ name: 'aula', command: 'node', args: ['mcp.js'], env: { SECRET: '1' }, eagerTools: ['write_lesson'] }]
          })
        )
      )
      expect(r.error).toBeUndefined()
      expect(r.finished?.text).toBe('OK desde agy')
      const captured = JSON.parse(readFileSync(capturePath, 'utf8'))
      expect(captured.args).toContain('--input-format')
      expect(captured.args).toContain('--disable-slash-commands')
      expect(captured.args.slice(captured.args.indexOf('--model'), captured.args.indexOf('--model') + 2)).toEqual(['--model', 'gemini-4-carbon-high'])
      expect(captured.args.slice(captured.args.indexOf('--effort'), captured.args.indexOf('--effort') + 2)).toEqual(['--effort', 'high'])
      expect(captured.args.slice(captured.args.indexOf('--print-timeout'), captured.args.indexOf('--print-timeout') + 2)).toEqual(['--print-timeout', '30s'])
      expect(captured.env.agent).toBeUndefined()
      expect(captured.env.conv).toBeUndefined()
      expect(captured.env.browser).toBeUndefined()
      expect(captured.env.gemKey).toBe('keep-me')
      const stdinLine = JSON.parse(captured.stdin.trim())
      expect(stdinLine.event).toBe('user')
      expect(stdinLine.message.content).toContain('<system_instructions>')
      expect(stdinLine.message.content).toContain('mcp_aula_<name>')
      expect(stdinLine.message.content).toContain('Hola')
      expect(captured.settings.permissions.allow).toEqual(['mcp(aula/*)'])
      expect(captured.mcpConfig.mcpServers.aula.tools).toEqual({ write_lesson: { eager: true } })
      // Limpieza en workingDirectory explícito
      expect(existsSync(join(workDir, '.agents', 'mcp_config.json'))).toBe(false)
      expect(existsSync(join(workDir, '.agents'))).toBe(false)
    } finally {
      for (const k of Object.keys(prevVars)) delete process.env[k]
    }
  })

  it('reintenta quitando flag opcional desconocido y avisa si hay imágenes', async () => {
    const dir = makeTempDir('agy-retry')
    const agyExe = writeNodeTool(
      dir,
      'agy',
      `const args = process.argv.slice(2);
if (args.includes('--disable-slash-commands')) {
  process.stderr.write('Error: unknown flag: --disable-slash-commands\\n');
  process.exit(1);
}
process.stdout.write(${JSON.stringify(A.init() + '\n' + A.result({ response: 'recuperado' }) + '\n')});`
    )
    const r = await collect(
      new AntigravityRunner(cfg(agyExe)).run(task({ images: [{ mediaType: 'image/png', base64: 'QUJD' }] }))
    )
    expect(r.error).toBeUndefined()
    expect(r.finished?.text).toBe('recuperado')
    expect(r.notices.some((n) => n.includes('imágenes') || n.includes('images'))).toBe(true)
  })

  it('devuelve instrucciones de instalación si falta `agy` y de login si falta sesión', async () => {
    const missing = await collect(new AntigravityRunner(cfg('/no/existe/agy')).run(task()))
    expect(missing.error).toBeInstanceOf(AgentError)
    expect((missing.error as AgentError).kind).toBe('notInstalled')
    expect((missing.error as AgentError).message).toContain('antigravity.google')

    const dir = makeTempDir('agy-auth-fail')
    const noAuthExe = writeNodeTool(dir, 'agy', `process.stderr.write('authentication required\\n'); process.exit(1);`)
    const noAuth = await collect(new AntigravityRunner(cfg(noAuthExe)).run(task()))
    expect((noAuth.error as AgentError).kind).toBe('notLoggedIn')
    expect((noAuth.error as AgentError).message).toContain('agy')
  })

  it('si el usuario ya tenía .agents en su carpeta, conserva esa carpeta y solo quita mcp_config.json si no existía', async () => {
    const dir = makeTempDir('agy-existing-agents')
    const agyExe = writeNodeTool(dir, 'agy', `process.stdout.write(${JSON.stringify(A.init() + '\n' + A.result({ response: 'ok' }) + '\n')});`)
    const work = makeTempDir('agy-user-work')
    mkdirSync(join(work, '.agents'), { recursive: true })
    writeFileSync(join(work, '.agents', 'notes.txt'), 'keep')
    await collect(new AntigravityRunner(cfg(agyExe)).run(task({ workingDirectory: work, mcpServers: [{ name: 'aula', command: 'node' }] })))
    expect(existsSync(join(work, '.agents', 'notes.txt'))).toBe(true)
    expect(existsSync(join(work, '.agents', 'mcp_config.json'))).toBe(false)
    expect(CLIErrorClassifier.antigravity.executableName).toBe('agy')
  })
})
