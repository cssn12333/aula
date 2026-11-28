// Agente que usa la CLI oficial de Google Antigravity (`agy --output-format stream-json --input-format stream-json`)
// con la sesión de Google del estudiante.
//
// Seguridad: sin comandos, sin edición/lectura de archivos ni navegador propios. Cada ejecución usa una carpeta de trabajo
// privada vacía y un `--settings` efímero que niega `command(*)`, `write_file(*)`, `read_file(*)`, `execute_url(*)` y
// `download_url(*)` (y `read_url(*)` salvo que `allowWeb`), permitiendo solo `mcp(<servidor>/*)`. Las herramientas de Aula se
// registran como `eager` en `<trabajo>/.agents/mcp_config.json` para llamarse como `mcp_aula_<herramienta>` sin leer esquemas
// de disco. Si aun así aparece una herramienta peligrosa ejecutada con éxito, se corta la ejecución por seguridad.
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tr } from '@shared/ai/i18n'
import { effectiveModel, savedEffort } from './claude'
import {
  eventStream,
  prefixChars,
  runCLI,
  step,
  summarizeArguments,
  summarizeResult,
  truncate,
  type CLIConclusion,
  type CLIEventParser,
  type CLIFailure,
  type CLIParseStep
} from './engine'
import { AgentError, AgentL10n, CLIErrorClassifier, droppableFlag, type AgentErrorKind } from './errors'
import { asText, compactJSON, get, int, isObject, str, tryParse } from './json'
import { childEnvironment, findExecutable, prepareLocator } from './locator'
import { antigravityMCPConfig, antigravityServerEntries, antigravitySettingsJSON } from './mcp-config'
import { AgentSandbox } from './sandbox'
import {
  DEFAULT_MAX_STEPS,
  DEFAULT_TIMEOUT_MS,
  emptyUsage,
  fullPrompt,
  type AgentEvent,
  type AgentRunner,
  type AgentTask,
  type CLIAgentConfig,
  type JSONObject,
  type Usage
} from './types'

/** Herramientas integradas de Antigravity CLI que ejecutan comandos, tocan archivos, lanzan subagentes o usan el navegador. */
export const ANTIGRAVITY_DANGEROUS_BUILTINS = new Set([
  'run_command',
  'send_command_input',
  'command_status',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'sed_file',
  'notebook_edit',
  'notebook_execution',
  'view_file',
  'list_dir',
  'find_by_name',
  'grep_search',
  'invoke_subagent',
  'define_subagent',
  'manage_subagents',
  'run_workflow',
  'schedule',
  'manage_task',
  'manage_inbox',
  'send_message',
  'generate_image',
  'delete_knowledge',
  'search_marketplace',
  'list_plugin_accounts',
  'list_permissions',
  'list_resources',
  'read_resource',
  'browser_subagent',
  'open_browser_url',
  'read_browser_page',
  'execute_browser_javascript',
  'browser_click_element',
  'browser_input',
  'browser_press_key',
  'browser_drag_pixel_to_pixel',
  'browser_mouse_down',
  'browser_mouse_up',
  'browser_move_mouse',
  'browser_scroll',
  'browser_scroll_dom',
  'browser_select_option',
  'browser_refresh_page',
  'browser_resize_window',
  'browser_get_dom',
  'browser_get_network_request',
  'browser_list_network_requests',
  'click_browser_pixel',
  'capture_browser_console_logs',
  'capture_browser_screenshot',
  'list_browser_pages'
])

/** Herramientas web integradas de Antigravity CLI (solo válidas si `allowWeb === true`). */
export const ANTIGRAVITY_WEB_TOOLS = new Set(['read_url_content', 'search_web'])

const CONTROL_BUILTINS = new Set(['finish', 'wait', 'wait_5_seconds'])

/** Quita `mcp_<servidor>_` del nombre de una herramienta MCP en Antigravity CLI. */
export function stripAntigravityMCPPrefix(name: string, serverNames: readonly string[]): string {
  for (const server of [...serverNames].sort((a, b) => b.length - a.length)) {
    const prefix = `mcp_${server}_`
    if (name.startsWith(prefix) && name.length > prefix.length) return name.slice(prefix.length)
  }
  return name
}

function isAllowedAntigravityMCP(rawName: string, serverNames: readonly string[], params: unknown): { allowed: boolean; displayName: string } {
  for (const server of [...serverNames].sort((a, b) => b.length - a.length)) {
    const prefix = `mcp_${server}_`
    if (rawName.startsWith(prefix) && rawName.length > prefix.length) {
      return { allowed: true, displayName: rawName.slice(prefix.length) }
    }
  }
  if (rawName === 'call_mcp_tool') {
    const serverName = str(get(params, 'ServerName')) ?? ''
    const toolName = str(get(params, 'ToolName')) ?? ''
    if (serverName && serverNames.includes(serverName)) {
      return { allowed: true, displayName: toolName || 'call_mcp_tool' }
    }
    return { allowed: false, displayName: toolName || 'call_mcp_tool' }
  }
  return { allowed: false, displayName: rawName }
}

/**
 * Analiza la salida NDJSON de `agy --output-format stream-json`:
 *  - `init` (`conversation_id`, `init { model, cwd, tools, permission_mode }`)
 *  - `step_update` (`step_update { step_index, state, step_type, text_delta, tool_name, tool_info }`)
 *  - `result` (`result { conversation_id, status, response, error, finished_reason, num_turns, usage }`)
 */
export class AntigravityEventParser implements CLIEventParser {
  private sessionID?: string
  private model?: string
  private started = false
  private emittedText = false
  private lastTextStepIndex?: number
  private lastAgentText = ''
  private readonly startedTools = new Map<string, string>()
  private readonly finishedTools = new Set<string>()
  private toolCalls = 0
  private limitReached = false
  private result?: { status: string; response?: string; error?: string; finishedReason?: string; turns: number; usage: Usage; sessionID?: string }
  private readonly unparsed: string[] = []

  constructor(
    readonly providerName: string,
    readonly requestedModel: string,
    readonly serverNames: readonly string[],
    readonly allowWeb: boolean,
    /** Máximo de llamadas a herramientas antes de cortar (`agy` no tiene `--max-turns`). */
    readonly maxToolCalls = DEFAULT_MAX_STEPS
  ) {}

  get unparsedSample(): string {
    return this.unparsed.join('\n')
  }

  consume(line: string): CLIParseStep {
    if (this.limitReached) return step()
    const trimmed = line.trim()
    if (!trimmed) return step()
    const json = trimmed.startsWith('{') ? tryParse(trimmed) : undefined
    if (!isObject(json)) {
      if (this.unparsed.length < 8) this.unparsed.push(prefixChars(trimmed, 300))
      return step()
    }
    const s = step()
    switch (json.event) {
      case 'init':
        this.consumeInit(json, s)
        break
      case 'step_update':
        this.consumeStepUpdate(json.step_update, s)
        break
      case 'result':
        this.consumeResult(json.result, s)
        break
    }
    return s
  }

  private beginIfNeeded(s: CLIParseStep, model?: string): void {
    if (this.started) return
    this.started = true
    const effective = model || this.model || this.requestedModel || AgentL10n.defaultModel
    s.events.push({ type: 'started', provider: this.providerName, model: effective })
  }

  private consumeInit(json: JSONObject, s: CLIParseStep): void {
    this.sessionID = str(json.conversation_id) ?? this.sessionID
    const init = isObject(json.init) ? json.init : undefined
    this.model = str(init?.model) ?? this.model
    this.beginIfNeeded(s, this.model)
  }

  private consumeStepUpdate(raw: unknown, s: CLIParseStep): void {
    if (!isObject(raw)) return
    this.sessionID = str(raw.conversation_id) ?? this.sessionID
    this.beginIfNeeded(s)
    const stepType = str(raw.step_type) ?? ''
    const state = str(raw.state) ?? ''
    const index = int(raw.step_index)

    if (stepType === 'agent_response') {
      const delta = str(raw.text_delta)
      if (delta) {
        if (this.lastTextStepIndex !== index) {
          if (this.emittedText) s.events.push({ type: 'text', text: '\n\n' })
          this.lastTextStepIndex = index
          this.lastAgentText = delta
        } else {
          this.lastAgentText += delta
        }
        this.emittedText = true
        s.events.push({ type: 'text', text: delta })
      }
      return
    }

    if (stepType === 'tool') {
      this.consumeToolStep(raw, index, state, s)
    }
  }

  private consumeToolStep(raw: JSONObject, index: number | undefined, state: string, s: CLIParseStep): void {
    const info = isObject(raw.tool_info) ? raw.tool_info : {}
    const rawName = str(raw.tool_name) ?? str(info.name)
    if (!rawName) return
    const id = index !== undefined ? `step-${index}` : `tool-${this.startedTools.size + 1}`
    const params = rawName === 'call_mcp_tool' ? get(info.parameters, 'Arguments') ?? info.parameters ?? {} : info.parameters ?? {}
    const mcpCheck = isAllowedAntigravityMCP(rawName, this.serverNames, info.parameters)
    const displayName = mcpCheck.displayName

    if (!this.startedTools.has(id)) {
      this.startedTools.set(id, displayName)
      let summary: string
      if (rawName === 'search_web') summary = truncate(asText(get(info.parameters, 'query')), 120)
      else if (rawName === 'read_url_content') summary = truncate(asText(get(info.parameters, 'Url') ?? get(info.parameters, 'url')), 120)
      else summary = summarizeArguments(params)
      s.events.push({ type: 'toolStarted', id, name: displayName, summary })
    }

    const isDone = state === 'DONE' || state === 'ERROR' || state === 'FAILED'
    if (!isDone || this.finishedTools.has(id)) return
    this.finishedTools.add(id)

    const errorObj = isObject(info.error) ? info.error : undefined
    const errorMsg = str(errorObj?.message) ?? str(errorObj?.type)
    const ok = state === 'DONE' && errorMsg === undefined
    const summaryText = ok ? str(info.output) ?? '' : errorMsg ?? ''
    s.events.push({ type: 'toolFinished', id, name: this.startedTools.get(id) ?? displayName, ok, summary: summarizeResult(summaryText) })

    // Solo es violación si una herramienta prohibida SE EJECUTÓ con éxito; bloqueos por `--settings` (`ERROR`) son esperados.
    if (ok) {
      const isWeb = ANTIGRAVITY_WEB_TOOLS.has(rawName)
      const isControl = CONTROL_BUILTINS.has(rawName)
      const allowed = mcpCheck.allowed || (isWeb && this.allowWeb) || isControl
      if (!allowed || ANTIGRAVITY_DANGEROUS_BUILTINS.has(rawName)) {
        s.violation = tr(
          `Antigravity ejecutó una herramienta que no está permitida (${rawName}). Se detuvo la ejecución por seguridad.`,
          `Antigravity ran a tool that isn’t allowed (${rawName}). The run was stopped for security.`
        )
        return
      }
    }

    this.toolCalls += 1
    if (this.maxToolCalls > 0 && this.toolCalls >= this.maxToolCalls && !this.limitReached) {
      this.limitReached = true
      s.stopNow = true
      s.events.push({
        type: 'notice',
        text: tr(`El agente llegó al máximo de pasos (${this.maxToolCalls}); se detuvo.`, `The agent reached the step limit (${this.maxToolCalls}) and stopped.`)
      })
    }
  }

  private consumeResult(raw: unknown, s: CLIParseStep): void {
    if (!isObject(raw)) return
    this.result = {
      status: str(raw.status) ?? '',
      response: str(raw.response),
      error: str(raw.error),
      finishedReason: str(raw.finished_reason),
      turns: int(raw.num_turns) ?? 0,
      usage: antigravityUsage(raw.usage),
      sessionID: str(raw.conversation_id) ?? this.sessionID
    }
    s.isTerminal = true
  }

  conclude(): CLIConclusion {
    if (this.limitReached) {
      return {
        type: 'finished',
        result: {
          text: this.result?.response?.trim() ? this.result.response : this.lastAgentText,
          steps: Math.max(this.toolCalls + 1, this.result?.turns ?? 0),
          usage: this.result?.usage ?? emptyUsage(),
          stopReason: 'max_steps',
          sessionID: this.sessionID
        }
      }
    }
    const r = this.result
    if (!r) return { type: 'noResult' }
    if (r.error || (r.status && r.status !== 'SUCCESS')) {
      const message = r.error || `status: ${r.status}`
      let kind: AgentErrorKind | undefined
      if (r.finishedReason === 'print_timeout') kind = 'timeout'
      return { type: 'failed', failure: { message, kind } }
    }
    const text = r.response && r.response.trim() ? r.response : this.lastAgentText
    if (r.finishedReason === 'print_timeout' && !text.trim()) {
      return { type: 'failed', failure: { message: 'print timeout', kind: 'timeout' } }
    }
    return {
      type: 'finished',
      result: {
        text,
        steps: Math.max(r.turns, this.toolCalls + 1),
        usage: r.usage,
        stopReason: 'stop',
        sessionID: r.sessionID ?? this.sessionID
      }
    }
  }
}

/** `usage` de Antigravity CLI -> `Usage`: `input_tokens` excluye `cache_read_tokens`, así que `promptTokens` los suma. */
export function antigravityUsage(json: unknown): Usage {
  if (!isObject(json)) return emptyUsage()
  const input = int(json.input_tokens) ?? 0
  const cacheRead = int(json.cache_read_tokens) ?? 0
  return {
    promptTokens: input + cacheRead,
    completionTokens: int(json.output_tokens) ?? 0,
    reasoningTokens: int(json.thinking_tokens) ?? 0,
    cachedTokens: cacheRead,
    cacheWriteTokens: 0
  }
}

// MARK: Agente

export interface AntigravityOptions {
  /** Esfuerzo de razonamiento (`low`, `medium`, `high`, `xhigh`, `max`). */
  effort?: string
  extraArguments?: string[]
  extraEnvironment?: Record<string, string>
}

export const ANTIGRAVITY_OPTIONAL_FLAGS = new Set(['--disable-slash-commands', '--effort', '--print-timeout'])

export function antigravitySystemPrompt(task: AgentTask): string {
  const names = antigravityServerEntries(task.mcpServers ?? []).map((e) => e.name)
  if (!names.length) return task.system
  const main = names.includes('aula') ? 'aula' : names[0]
  const others = names.filter((n) => n !== main).map((n) => `\`mcp_${n}_…\``).join(', ')
  const note =
    `\n\n# Tool names in this session\nThe tools these instructions mention by their short name are MCP tools exposed directly as \`mcp_${main}_<name>\` (for example \`search_sources\` is \`mcp_${main}_search_sources\`). Always call those MCP tools rather than built-in shell, file, or browser tools (which are disabled in this session).` +
    (others ? ` Tools from other servers are named \`${others}\`.` : '')
  return task.system + note
}

export function antigravityArguments(
  task: AgentTask,
  config: CLIAgentConfig,
  options: AntigravityOptions,
  settingsPath: string,
  dropping: ReadonlySet<string> = new Set()
): string[] {
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json']
  const addOptional = (flag: string, value?: string): void => {
    if (dropping.has(flag)) return
    args.push(flag)
    if (value !== undefined) args.push(value)
  }
  addOptional('--disable-slash-commands')
  args.push('--settings', settingsPath)
  const model = effectiveModel(task, config)
  if (model) args.push('--model', model)
  const effort = options.effort ?? savedEffort(config, model)
  if (effort) addOptional('--effort', effort)
  const timeoutSec = Math.max(1, Math.ceil((task.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000))
  addOptional('--print-timeout', `${timeoutSec}s`)
  args.push(...(options.extraArguments ?? []))
  return args
}

export function antigravityStdin(task: AgentTask): string {
  const system = antigravitySystemPrompt(task).trim()
  const prompt = fullPrompt(task)
  const content = system ? `<system_instructions>\n${system}\n</system_instructions>\n\n${prompt}` : prompt
  return compactJSON({ event: 'user', message: { content } }) + '\n'
}

export class AntigravityRunner implements AgentRunner {
  constructor(
    readonly config: CLIAgentConfig,
    private readonly options: AntigravityOptions = {}
  ) {}

  run(task: AgentTask, signal?: AbortSignal): AsyncIterableIterator<AgentEvent> {
    return eventStream<AgentEvent>((emit, sig) => this.execute(task, emit, sig), signal)
  }

  private async execute(task: AgentTask, emit: (e: AgentEvent) => void, signal: AbortSignal): Promise<void> {
    const classifier = CLIErrorClassifier.antigravity
    await prepareLocator()
    const executable = findExecutable('agy', this.config.executablePath)
    if (!executable) throw classifier.notInstalled
    if (!fullPrompt(task).trim()) throw new AgentError('other', AgentL10n.emptyPrompt(classifier.cliName))
    if ((task.inProcessToolCount ?? 0) > 0 && !task.mcpServers?.length) emit({ type: 'notice', text: AgentL10n.inProcessToolsUnsupported(classifier.cliName) })
    if (task.images?.length) {
      emit({
        type: 'notice',
        text: tr(
          'Antigravity CLI no admite imágenes adjuntas en modo sin interfaz; se enviará solo el texto.',
          'Antigravity CLI doesn’t support attached images in headless mode; sending text only.'
        )
      })
    }

    // Cada ejecución de `agy` necesita su propia carpeta vacía si no se pidió una (escribe `.agents/mcp_config.json` dentro).
    const sandbox = new AgentSandbox(task.workingDirectory, false)
    const cleanupFiles: { mcpFile?: string; agentsDir?: string } = {}
    try {
      const servers = task.mcpServers ?? []
      if (servers.length > 0) {
        const agentsDir = join(sandbox.workingDirectory, '.agents')
        const agentsExisted = existsSync(agentsDir)
        if (!agentsExisted) mkdirSync(agentsDir, { recursive: true, mode: 0o700 })
        const mcpFile = join(agentsDir, 'mcp_config.json')
        const mcpExisted = existsSync(mcpFile)
        writeFileSync(mcpFile, antigravityMCPConfig(servers), { mode: 0o600 })
        try {
          chmodSync(mcpFile, 0o600)
        } catch {
          /* Windows */
        }
        if (task.workingDirectory) {
          if (!mcpExisted) cleanupFiles.mcpFile = mcpFile
          if (!agentsExisted) cleanupFiles.agentsDir = agentsDir
        }
      }

      const settingsPath = sandbox.write(antigravitySettingsJSON(servers, sandbox.workingDirectory, !!task.allowWeb), 'settings.json')
      const dropped = new Set<string>()
      const model = effectiveModel(task, this.config)
      const serverNames = antigravityServerEntries(servers).map((e) => e.name)

      for (let attempt = 0; attempt < 5; attempt++) {
        const invocation = {
          executable,
          arguments: antigravityArguments(task, this.config, this.options, settingsPath, dropped),
          environment: childEnvironment({ PWD: sandbox.workingDirectory, ...(this.options.extraEnvironment ?? {}) }),
          workingDirectory: sandbox.workingDirectory,
          stdin: antigravityStdin(task)
        }
        const parser = new AntigravityEventParser(this.config.displayName || 'Antigravity', model ?? '', serverNames, !!task.allowWeb, Math.max(1, task.maxSteps ?? DEFAULT_MAX_STEPS))
        try {
          await runCLI(invocation, parser, classifier, { timeoutMs: task.timeoutMs ?? DEFAULT_TIMEOUT_MS, signal, emit })
          return
        } catch (err) {
          if (!(err instanceof AgentError)) throw err
          const flag = droppableFlag(err, ANTIGRAVITY_OPTIONAL_FLAGS, dropped)
          if (flag) {
            if (flag === '--effort' && (this.options.effort || savedEffort(this.config, model))) {
              throw new AgentError(
                'unsupported',
                tr(
                  'La versión instalada de Antigravity CLI no permite elegir el esfuerzo de razonamiento. Actualiza Antigravity CLI o elige Automático junto al modelo.',
                  'The installed version of Antigravity CLI doesn’t let you choose the reasoning effort. Update Antigravity CLI or choose Automatic next to the model.'
                )
              )
            }
            dropped.add(flag)
            continue
          }
          throw err
        }
      }
      throw new AgentError('unsupported', AgentL10n.tooOld(classifier))
    } finally {
      if (cleanupFiles.mcpFile) {
        try {
          rmSync(cleanupFiles.mcpFile, { force: true })
        } catch {
          /* nada */
        }
      }
      if (cleanupFiles.agentsDir) {
        try {
          rmSync(cleanupFiles.agentsDir, { recursive: true, force: true })
        } catch {
          /* nada */
        }
      }
      sandbox.cleanup()
    }
  }
}
