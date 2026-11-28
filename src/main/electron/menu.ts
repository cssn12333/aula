// Menú nativo de la app: lo de siempre en cada sistema (Edición para copiar y pegar, Ventana, Ayuda) y los atajos de Aula
// (ir a cada pantalla, nuevo curso, ajustes, preguntar a Aula y, al final de Ayuda, «Apoyar a Aula…»). Los comandos llegan a
// la interfaz como 'app.command'.
import { app, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import type { AppCommand } from '@shared/ipc/contract'
import { getSettings, onSettingsChange } from '@main/services/settings'
import { paths } from '@main/services/paths'
import { emit } from './rpc'
import { getMainWindow } from './window'
import { reveal } from './visibility'
import { AULA_COPYRIGHT } from '@shared/legal'

type Lang = 'es' | 'en' | 'zh'

const TEXT = {
  es: {
    about: 'Acerca de Aula', settings: 'Ajustes…', services: 'Servicios', hide: 'Ocultar Aula', hideOthers: 'Ocultar otros', showAll: 'Mostrar todo', quit: 'Salir de Aula',
    file: 'Archivo', newCourse: 'Nuevo curso…', importCourse: 'Importar curso…', close: 'Cerrar ventana',
    edit: 'Edición', undo: 'Deshacer', redo: 'Rehacer', cut: 'Cortar', copy: 'Copiar', paste: 'Pegar', pasteMatch: 'Pegar con el mismo estilo', del: 'Eliminar', selectAll: 'Seleccionar todo', find: 'Buscar en Aula…',
    view: 'Ver', sidebar: 'Mostrar u ocultar la barra lateral', zoomIn: 'Aumentar', zoomOut: 'Reducir', zoomReset: 'Tamaño real', fullscreen: 'Pantalla completa', reload: 'Recargar', devtools: 'Herramientas de desarrollo',
    go: 'Ir', home: 'Hoy', chat: 'Aula', calendar: 'Calendario', tools: 'Herramientas', documents: 'Documentos', inbox: 'Novedades', stats: 'Estadísticas', back: 'Atrás', forward: 'Adelante', ask: 'Preguntar a Aula',
    window: 'Ventana', minimize: 'Minimizar', zoom: 'Zoom', front: 'Traer todo al frente',
    help: 'Ayuda', report: 'Informar de un problema…', logs: 'Mostrar los registros', data: 'Mostrar la carpeta de datos', support: 'Apoyar a Aula…',
    legal: 'Software libre con la licencia GNU AGPL v3 · Sin ninguna garantía'
  },
  en: {
    about: 'About Aula', settings: 'Settings…', services: 'Services', hide: 'Hide Aula', hideOthers: 'Hide Others', showAll: 'Show All', quit: 'Quit Aula',
    file: 'File', newCourse: 'New Course…', importCourse: 'Import Course…', close: 'Close Window',
    edit: 'Edit', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', pasteMatch: 'Paste and Match Style', del: 'Delete', selectAll: 'Select All', find: 'Search Aula…',
    view: 'View', sidebar: 'Show or Hide Sidebar', zoomIn: 'Zoom In', zoomOut: 'Zoom Out', zoomReset: 'Actual Size', fullscreen: 'Full Screen', reload: 'Reload', devtools: 'Developer Tools',
    go: 'Go', home: 'Today', chat: 'Aula', calendar: 'Calendar', tools: 'Tools', documents: 'Documents', inbox: 'Inbox', stats: 'Statistics', back: 'Back', forward: 'Forward', ask: 'Ask Aula',
    window: 'Window', minimize: 'Minimize', zoom: 'Zoom', front: 'Bring All to Front',
    help: 'Help', report: 'Report a Problem…', logs: 'Show Logs', data: 'Show Data Folder', support: 'Support Aula…',
    legal: 'Free software under the GNU AGPL v3 · No warranty'
  },
  zh: {
    about: '关于 青笺 (Qingjian)', settings: '设置…', services: '服务', hide: '隐藏青笺', hideOthers: '隐藏其他', showAll: '全部显示', quit: '退出青笺',
    file: '文件', newCourse: '新建课程…', importCourse: '导入课程…', close: '关闭窗口',
    edit: '编辑', undo: '撤销', redo: '重做', cut: '剪切', copy: '复制', paste: '粘贴', pasteMatch: '粘贴并匹配样式', del: '删除', selectAll: '全选', find: '搜索青笺…',
    view: '视图', sidebar: '显示或隐藏侧边栏', zoomIn: '放大', zoomOut: '缩小', zoomReset: '实际大小', fullscreen: '全屏', reload: '重新加载', devtools: '开发者工具',
    go: '前往', home: '今日', chat: '青笺对话', calendar: '日历', tools: '工具', documents: '文档', inbox: '动态', stats: '统计', back: '后退', forward: '前进', ask: '向青笺提问',
    window: '窗口', minimize: '最小化', zoom: '缩放', front: '前置全部窗口',
    help: '帮助', report: '报告问题…', logs: '打开日志文件夹', data: '打开数据文件夹', support: '支持原作 Aula / 青笺…',
    legal: '基于 luumlabs/aula 的 GNU AGPL v3 自由软件 · 不附带任何担保'
  }
} as const

const ISSUES_URL = 'https://github.com/luumlabs/aula/issues/new/choose'

/** Idioma del menú: el de los ajustes o, con «sistema», el del sistema si es español o chino. */
export function menuLanguage(pref: string, locale: string): Lang {
  if (pref === 'es' || pref === 'en' || pref === 'zh') return pref
  const l = locale.toLowerCase()
  if (l.startsWith('zh')) return 'zh'
  return l.startsWith('es') ? 'es' : 'en'
}

function send(command: AppCommand): void {
  reveal(getMainWindow(), { focus: false })
  emit('app.command', { command })
}

export function buildMenuTemplate(lang: Lang, platform: NodeJS.Platform, dev: boolean): MenuItemConstructorOptions[] {
  const t = TEXT[lang]
  const mac = platform === 'darwin'
  const cmd = (label: string, command: AppCommand, accelerator?: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => send(command) })
  const appMenu: MenuItemConstructorOptions = {
    label: 'Aula',
    submenu: [
      { label: t.about, role: 'about' },
      { type: 'separator' },
      cmd(t.settings, 'settings', 'CmdOrCtrl+,'),
      { type: 'separator' },
      // los Servicios del sistema sobre el texto seleccionado (buscar, consultar, hablar…)
      { label: t.services, role: 'services' },
      { type: 'separator' },
      { label: t.hide, role: 'hide' },
      { label: t.hideOthers, role: 'hideOthers' },
      { label: t.showAll, role: 'unhide' },
      { type: 'separator' },
      { label: t.quit, role: 'quit' }
    ]
  }
  const file: MenuItemConstructorOptions = {
    label: t.file,
    submenu: [
      cmd(t.newCourse, 'newCourse', 'CmdOrCtrl+N'),
      cmd(t.importCourse, 'importCourse', 'CmdOrCtrl+O'),
      { type: 'separator' },
      ...(mac ? [{ label: t.close, role: 'close' } as MenuItemConstructorOptions] : [cmd(t.settings, 'settings', 'CmdOrCtrl+,'), { type: 'separator' } as MenuItemConstructorOptions, { label: t.quit, role: 'quit' } as MenuItemConstructorOptions])
    ]
  }
  const edit: MenuItemConstructorOptions = {
    label: t.edit,
    submenu: [
      { label: t.undo, role: 'undo' },
      { label: t.redo, role: 'redo' },
      { type: 'separator' },
      { label: t.cut, role: 'cut' },
      { label: t.copy, role: 'copy' },
      { label: t.paste, role: 'paste' },
      ...(mac ? [{ label: t.pasteMatch, role: 'pasteAndMatchStyle' } as MenuItemConstructorOptions] : []),
      { label: t.del, role: 'delete' },
      { label: t.selectAll, role: 'selectAll' },
      { type: 'separator' },
      cmd(t.find, 'search', 'CmdOrCtrl+K')
    ]
  }
  const view: MenuItemConstructorOptions = {
    label: t.view,
    submenu: [
      cmd(t.sidebar, 'toggleSidebar', mac ? 'Cmd+Ctrl+S' : 'Ctrl+\\'),
      { type: 'separator' },
      { label: t.zoomReset, role: 'resetZoom' },
      { label: t.zoomIn, role: 'zoomIn' },
      { label: t.zoomOut, role: 'zoomOut' },
      { type: 'separator' },
      { label: t.fullscreen, role: 'togglefullscreen' },
      ...(dev ? [{ type: 'separator' } as MenuItemConstructorOptions, { label: t.reload, role: 'reload' } as MenuItemConstructorOptions, { label: t.devtools, role: 'toggleDevTools' } as MenuItemConstructorOptions] : [])
    ]
  }
  const go: MenuItemConstructorOptions = {
    label: t.go,
    submenu: [
      // en el orden de la barra lateral
      cmd(t.home, 'goHome', 'CmdOrCtrl+1'),
      cmd(t.chat, 'goChat', 'CmdOrCtrl+2'),
      cmd(t.inbox, 'goInbox', 'CmdOrCtrl+3'),
      cmd(t.calendar, 'goCalendar', 'CmdOrCtrl+4'),
      cmd(t.documents, 'goDocuments', 'CmdOrCtrl+5'),
      cmd(t.tools, 'goTools', 'CmdOrCtrl+6'),
      cmd(t.stats, 'goStats', 'CmdOrCtrl+7'),
      { type: 'separator' },
      cmd(t.back, 'back', mac ? 'Cmd+[' : 'Alt+Left'),
      cmd(t.forward, 'forward', mac ? 'Cmd+]' : 'Alt+Right'),
      { type: 'separator' },
      cmd(t.ask, 'askAula', 'CmdOrCtrl+J')
    ]
  }
  const windowMenu: MenuItemConstructorOptions = {
    label: t.window,
    role: 'window',
    submenu: mac
      ? [{ label: t.minimize, role: 'minimize' }, { label: t.zoom, role: 'zoom' }, { type: 'separator' }, { label: t.front, role: 'front' }]
      : [{ label: t.minimize, role: 'minimize' }, { label: t.close, role: 'close' }]
  }
  const help: MenuItemConstructorOptions = {
    label: t.help,
    role: 'help',
    submenu: [
      { label: t.report, click: () => void shell.openExternal(ISSUES_URL) },
      { type: 'separator' },
      { label: t.logs, click: () => void shell.openPath(paths.logs()) },
      { label: t.data, click: () => void shell.openPath(paths.root()) },
      { type: 'separator' },
      // a Ajustes → Acerca de, a «Apoya a Aula»: no abre la web (allí se explica antes de donar). Lo último del menú
      cmd(t.support, 'support')
    ]
  }
  return [...(mac ? [appMenu] : []), file, edit, view, go, windowMenu, help]
}

/** Pone el menú y lo rehace cuando cambia el idioma. */
export function installMenu(): void {
  let lang: Lang | null = null
  const apply = (pref: string) => {
    const next = menuLanguage(pref, app.getLocale())
    if (next === lang) return
    lang = next
    Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate(next, process.platform, !app.isPackaged)))
    app.setAboutPanelOptions({ applicationName: 'Aula', applicationVersion: app.getVersion(), copyright: aboutCopyright(next) })
  }
  apply(getSettings().general.language)
  onSettingsChange((s) => apply(s.general.language))
}

/** El panel «Acerca de» de macOS: el aviso de copyright y de la licencia (AGPL v3, §0). */
export function aboutCopyright(lang: Lang): string {
  return `${AULA_COPYRIGHT}\n${TEXT[lang].legal}`
}
