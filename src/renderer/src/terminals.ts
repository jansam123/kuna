import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'
import { screenState } from '@shared/input'
import { linksIn, mediaRanges } from '@shared/media'
import { get, set, toast } from './store'
import { TERMINAL_FACE } from './fonts'
import { themeById } from './themes'

/**
 * Live terminals, one per open tab, kept outside React so they survive
 * re-layout: the pane component only re-parents `el` into its slot.
 */
export interface TermEntry {
  key: string
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  ptyId?: string
  /** characters typed during the current typing session (for Esc Esc) */
  typed: number
  attaching: boolean
  retries: number
  disposed: boolean
  gotData?: boolean
  /** ms timestamp of the last output, to tell when the screen has settled */
  lastData?: number
  /** ms timestamps of the user's last input to and mouse release in this terminal (clipboard writes) */
  lastInput?: number
  lastMouseUp?: number
  /** PageUp took it into tmux's scroll mode: what is typed next leaves that first */
  paged?: boolean
  /** when Kuna last left tmux's scroll mode: the host's report of it lags behind */
  leftScroll?: number
  /** leaving tmux's scroll mode, until tmux has done it */
  leaving?: Promise<void>
  /** when the current pty attached */
  attachedAt?: number
  slowTimer?: ReturnType<typeof setTimeout>
}

const entries = new Map<string, TermEntry>()
const byPty = new Map<string, TermEntry>()

/** OSC 52 payloads past this size are dropped */
const MAX_CLIPBOARD = 512 * 1024

/**
 * A program in a pane may set the clipboard (OSC 52) only right after the user
 * did something there: a mouse selection that tmux copies (released ≤1.5 s
 * ago) or a command they typed, like Claude Code's /copy (≤10 s ago).
 * Otherwise any output (a file being printed, a build script) could swap what
 * the next ⌘V pastes.
 */
function clipboardWrite(e: TermEntry, data: string): void {
  const b64 = data.slice(data.indexOf(';') + 1)
  if (!b64 || b64 === '?') return // a query: never answered
  const now = Date.now()
  if (now - (e.lastMouseUp ?? 0) > 1500 && now - (e.lastInput ?? 0) > 10_000) {
    toast('Output in an agent pane tried to set your clipboard; Kuna ignored it.', 'warn')
    return
  }
  if (b64.length > (MAX_CLIPBOARD * 4) / 3) return
  try {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    window.kuna.copyText(new TextDecoder().decode(bytes))
  } catch {
    /* malformed payload */
  }
}
/** the terminal where text was last selected, for ⌘C */
let lastSelected: string | undefined

/** Put the terminal's selection on the clipboard; false when nothing is selected. */
function copyFrom(e: TermEntry | undefined): boolean {
  const text = e?.term.hasSelection() ? e.term.getSelection() : ''
  if (!text) return false
  window.kuna.copyText(text)
  return true
}

/** ⌘C: the text selected in an agent terminal (the given one's, else the last selected). */
export function copyTerminalSelection(key?: string): boolean {
  return copyFrom(key ? entries.get(key) : undefined) || copyFrom(lastSelected ? entries.get(lastSelected) : undefined)
}
let wired = false

function wire(): void {
  if (wired) return
  wired = true
  window.kuna.pty.onData((id, data) => {
    const e = byPty.get(id)
    if (!e) return
    e.gotData = true
    e.lastData = Date.now()
    e.term.write(data)
  })
  window.kuna.pty.onExit((id) => {
    const e = byPty.get(id)
    byPty.delete(id)
    if (!e || e.disposed) return
    e.ptyId = undefined
    // a drop after a good while attached (sleep, Wi-Fi) starts the count again; failed
    // attempts end sooner (ssh gives up connecting after 20 s), even when they print an error
    if (Date.now() - (e.attachedAt ?? 0) > 60_000) e.retries = 0
    const agent = get().agents[e.key]
    if (agent?.alive && e.retries < 3) {
      e.retries++
      e.term.write('\r\n\x1b[2m[kuna] connection dropped, reattaching…\x1b[0m\r\n')
      setTimeout(() => void attach(e), 1500 * e.retries)
    } else {
      e.term.write('\r\n\x1b[2m[kuna] detached. Press Enter on this tab to reattach.\x1b[0m\r\n')
    }
  })
}

const SLOW_CONNECT_MS = 12_000

async function attach(e: TermEntry): Promise<void> {
  if (e.disposed || e.ptyId || e.attaching) return
  e.attaching = true
  const agent = get().agents[e.key]
  const where = agent && agent.host !== 'local' ? ` to ${agent.host}` : ''
  e.term.write(`\x1b[2m[kuna] connecting${where}…\x1b[0m\r\n`)
  e.gotData = false
  clearTimeout(e.slowTimer)
  e.slowTimer = setTimeout(() => {
    if (!e.disposed && !e.gotData)
      e.term.write(
        `\x1b[2m[kuna] still connecting${where} — the host (or its login node) is slow to accept a new ssh connection. It keeps trying; ⌘W gives up.\x1b[0m\r\n`
      )
  }, SLOW_CONNECT_MS)
  try {
    const id = await window.kuna.pty.attach(e.key, e.term.cols, e.term.rows)
    if (e.disposed) {
      window.kuna.pty.close(id)
      return
    }
    e.ptyId = id
    e.attachedAt = Date.now()
    byPty.set(id, e)
  } catch (err) {
    clearTimeout(e.slowTimer)
    // nothing tries again by itself (each fit would print this once more): Enter does
    e.retries++
    const why = String(err).replace(/^(Error: )?Error invoking remote method '[^']*': (Error: )?/, '').trim()
    if (!e.disposed) e.term.write(`\x1b[2m[kuna] could not attach: ${why.replace(/[.:]?$/, '.')} Press Enter on this tab to try again.\x1b[0m\r\n`)
  } finally {
    e.attaching = false
  }
}

/** The text of a terminal's bottom screen, top to bottom. */
export function screenLines(key: string): string[] {
  const e = entries.get(key)
  if (!e) return []
  const b = e.term.buffer.active
  const out: string[] = []
  for (let i = 0; i < e.term.rows; i++) out.push(b.getLine(b.baseY + i)?.translateToString(true) ?? '')
  return out
}

export function reattach(key: string): void {
  const e = entries.get(key)
  if (!e || e.ptyId) return
  e.retries = 0
  e.term.reset()
  void attach(e)
}

/**
 * The agent terminals' font: the one Claude Code runs in for the user (iTerm2's
 * default profile, else VS Code's terminal), at the size chosen with ⌘+ / ⌘−.
 */
export function termFont(): { family: string; size: number; lineHeight: number; letterSpacing: number } {
  const { fonts, settings } = get()
  const t = fonts?.terminal
  return {
    family: t ? (t.faces ? `"${TERMINAL_FACE}", ${t.family}` : t.family) : 'Menlo, monospace',
    size: settings.termFontSize ?? t?.size ?? 12,
    lineHeight: t?.lineHeight ?? 1,
    letterSpacing: t?.letterSpacing ?? 0
  }
}

/** the agent in zen mode (⇧⌘Enter): its text is larger than the others' */
let zenKey: string | null = null

/** zen mode's text size: the one set with ⌘+ / ⌘− in zen, else a little (15%) larger than the panes' */
export function zenFontSize(): number {
  const z = get().settings.zenFontSize
  return z ?? Math.min(28, Math.round(termFont().size * 1.15))
}

/** zen mode's column, in characters: set with ⌘[ ⌘] in zen, else 160 */
export function zenColumns(): number {
  return get().settings.zenColumns ?? 160
}

/** A terminal's text size: zen mode's for the agent in it, the panes' for the rest. */
function fontSizeOf(key: string): number {
  return key === zenKey ? zenFontSize() : termFont().size
}

/**
 * Zen mode is on this agent: its terminal takes zen's text size (the one set
 * with ⌘+ / ⌘− in zen, the same for every agent), the one before goes back to
 * the panes'; a later fit sizes them. Again on the same agent: zen's size may
 * have changed.
 */
export function setZenTerminal(key: string): void {
  const before = zenKey
  zenKey = key
  for (const k of [before, key]) {
    const e = k ? entries.get(k) : undefined
    if (e) e.term.options.fontSize = fontSizeOf(e.key)
  }
}

/**
 * This agent has left zen mode. Only when it is still the one in zen: moving
 * zen to another agent sets that one first or after, in either order.
 */
export function leaveZenTerminal(key: string): void {
  if (zenKey !== key) {
    const e = entries.get(key)
    if (e) e.term.options.fontSize = fontSizeOf(key)
    return
  }
  zenKey = null
  const e = entries.get(key)
  if (e) e.term.options.fontSize = fontSizeOf(key)
}

export function getTerminal(key: string): TermEntry {
  wire()
  let e = entries.get(key)
  if (e) return e
  const { settings } = get()
  const el = document.createElement('div')
  el.className = 'term-host'
  const font = termFont()
  const term = new Terminal({
    fontFamily: font.family,
    fontSize: fontSizeOf(key),
    lineHeight: font.lineHeight,
    letterSpacing: font.letterSpacing,
    fontWeight: 'normal',
    fontWeightBold: 'bold',
    cursorBlink: false,
    cursorStyle: 'bar',
    cursorInactiveStyle: 'none',
    allowProposedApi: true,
    scrollback: 5000,
    macOptionIsMeta: true,
    // tmux owns the mouse (wheel scrolls its history); Option+drag selects in xterm
    macOptionClickForcesSelection: true,
    theme: themeById(settings.theme).terminal,
    // keys only reach xterm in typing mode; app shortcuts are handled first
    disableStdin: false
  })
  /**
   * The web addresses on line `y` of the buffer (from 1), each with its first and last cell (from 1).
   * shortcut: an address broken over two rows is only known up to the end of its row; passing OSC 8 through tmux would carry it whole
   */
  const linksOn = (y: number): { url: string; from: number; to: number; file?: true }[] => {
    const line = term.buffer.active.getLine(y - 1)
    // the cell each character is in: a wide one takes two
    const cells: number[] = []
    let text = ''
    for (let x = 0; line && x < line.length; x++) {
      const c = line.getCell(x)
      if (!c?.getWidth()) continue
      const chars = c.getChars() || ' '
      text += chars
      for (let i = 0; i < chars.length; i++) cells.push(x + 1)
    }
    const urls = linksIn(text).map(({ at, url }) => ({ url, at, from: cells[at], to: cells[at + url.length - 1] }))
    // and the files it names (a plot, a PDF, notes, a page), outside the addresses
    const files = mediaRanges(text)
      .filter(({ at, path }) => !urls.some((u) => at < u.at + u.url.length && u.at < at + path.length))
      .map(({ at, path }) => ({ url: path, from: cells[at], to: cells[at + path.length - 1], file: true as const }))
    return [...urls.map(({ url, from, to }) => ({ url, from, to })), ...files]
  }
  // an address is underlined under the pointer; the ⌘click on it is taken at the press, below (xterm's own comes at the release, after tmux has redrawn)
  term.registerLinkProvider({
    provideLinks: (y, done) => done(linksOn(y).map(({ url, from, to }) => ({ text: url, range: { start: { x: from, y }, end: { x: to, y } }, activate: () => {} })))
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(el)
  try {
    const gl = new WebglAddon()
    gl.onContextLoss(() => gl.dispose())
    term.loadAddon(gl)
  } catch {
    /* falls back to the DOM renderer */
  }
  e = { key, term, fit, el, typed: 0, attaching: false, retries: 0, disposed: false }
  const entry = e
  // OSC 52: tmux copy-mode selections (mouse drag) and /copy reach the macOS clipboard
  term.parser.registerOscHandler(52, (data) => {
    clipboardWrite(entry, data)
    return true
  })
  // copy on select, as in iTerm: letting go of an Option+drag (a plain drag is
  // tmux's, copied through OSC 52 above) puts the selection on the clipboard
  term.onSelectionChange(() => {
    if (term.hasSelection()) lastSelected = key
  })
  el.addEventListener(
    'mousedown',
    (ev) => {
      // ⌘click on a web address: your browser (⇧⌘click: the page in the viewer beside the agent); on a file it names: that file there; tmux never sees the click
      const screen = ev.metaKey && ev.button === 0 ? el.querySelector('.xterm-screen')?.getBoundingClientRect() : undefined
      if (screen) {
        const x = Math.floor(((ev.clientX - screen.left) / screen.width) * term.cols) + 1
        const y = Math.floor(((ev.clientY - screen.top) / screen.height) * term.rows) + 1 + term.buffer.active.viewportY
        const hit = linksOn(y).find((l) => l.from <= x && x <= l.to)
        if (hit) {
          ev.preventDefault()
          ev.stopPropagation()
          if (!hit.file && !ev.shiftKey) return void window.open(hit.url)
          return set({ overlay: hit.file ? { kind: 'media', key, file: hit.url } : { kind: 'media', key, url: hit.url } })
        }
      }
      const up = (): void => {
        window.removeEventListener('mouseup', up, true)
        entry.lastMouseUp = Date.now()
        setTimeout(() => copyFrom(entry), 0)
      }
      window.addEventListener('mouseup', up, true)
    },
    true
  )
  term.onData((data) => {
    if (!entry.ptyId) return
    window.kuna.pty.write(entry.ptyId, data)
    // count typed characters only: not terminal reports (focus, cursor position) or arrow keys, but pastes
    const text = data.startsWith('\x1b[200~') ? data.slice(6).replace(/\x1b\[201~$/, '') : data.startsWith('\x1b') ? '' : data
    // the user's own keys, not replies a program can provoke (cursor position, focus)
    if (text) entry.lastInput = Date.now()
    for (const ch of text) {
      if (ch === '\x7f') entry.typed = Math.max(0, entry.typed - 1)
      else if (ch >= ' ') entry.typed++
    }
  })
  term.onResize(({ cols, rows }) => {
    if (entry.ptyId) window.kuna.pty.resize(entry.ptyId, cols, rows)
  })
  entries.set(key, e)
  // attach once the element has a real size (see fitTerminal)
  return e
}

/**
 * A terminal moved to a place of another width (into the plot viewer's or the
 * review view's column, back to its pane): Claude Code's screen comes out of
 * the resize garbled (tmux rewraps its old lines, and its own redraw then
 * erases the wrong number of them). Its Ctrl+L redraws everything at the new
 * width, so Kuna sends it once the resize has gone through, unless a question
 * or panel is on screen (keys there are answers) or tmux is in scroll mode.
 * Other agent programs get nothing.
 */
export function redrawAfterMove(key: string, colsBefore: number): void {
  setTimeout(() => {
    const e = entries.get(key)
    const a = get().agents[key]
    if (!e?.ptyId || !a?.alive || e.term.cols === colsBefore) return
    const claude = a.kind === 'claude' || /(^|[\s/])claude(\s|$)/.test(a.command ?? '')
    if (!claude || a.inCopyMode || e.paged) return
    const state = screenState(screenLines(key))
    if (state === 'question' || state === 'menu') return
    window.kuna.pty.write(e.ptyId, '\x0c')
  }, 700)
}

export function fitTerminal(key: string): void {
  const e = entries.get(key)
  if (!e || !e.el.isConnected || e.el.clientWidth < 20 || e.el.clientHeight < 20) return
  try {
    e.fit.fit()
  } catch {
    return
  }
  if (!e.ptyId && !e.attaching && e.retries === 0) void attach(e)
}

export function writeToAgent(key: string, data: string): boolean {
  const e = entries.get(key)
  if (!e?.ptyId) return false
  e.lastInput = Date.now()
  window.kuna.pty.write(e.ptyId, data)
  return true
}

/** tmux scrolls this many lines per wheel notch (copy mode's WheelUpPane) */
const WHEEL_LINES = 5

/**
 * PageUp / PageDown on a pane: a page of the agent's history, the way the
 * mouse wheel scrolls it. With tmux in between (it has the mouse): wheel
 * notches, which tmux scrolls five lines each, the first only entering its
 * scroll mode (`scrolling`: already in it); scrolling back to the bottom
 * leaves it. Without (a background session): the terminal's own history.
 */
export function pageAgent(key: string, dir: -1 | 1, scrolling: boolean): void {
  const e = entries.get(key)
  if (!e) return
  const { term } = e
  if (term.modes.mouseTrackingMode === 'none') {
    if (term.buffer.active.type === 'normal') term.scrollPages(dir)
    else writeToAgent(key, dir < 0 ? '\x1b[5~' : '\x1b[6~')
    return
  }
  const screen = term.element?.querySelector('.xterm-screen')
  if (!term.element || !screen) return
  const r = screen.getBoundingClientRect()
  const notches = Math.max(1, Math.ceil((term.rows - 1) / WHEEL_LINES)) + (dir < 0 && !scrolling ? 1 : 0)
  const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }
  for (let i = 0; i < notches; i++) {
    term.element.dispatchEvent(new WheelEvent('wheel', { deltaY: dir, deltaMode: WheelEvent.DOM_DELTA_LINE, ...at, bubbles: true, cancelable: true }))
  }
  if (dir < 0) e.paged = true
}

export function disposeTerminal(key: string): void {
  const e = entries.get(key)
  if (!e) return
  e.disposed = true
  clearTimeout(e.slowTimer)
  if (e.ptyId) {
    window.kuna.pty.close(e.ptyId)
    byPty.delete(e.ptyId)
  }
  e.term.dispose()
  e.el.remove()
  entries.delete(key)
  if (lastSelected === key) lastSelected = undefined
}

export function terminalEntry(key: string): TermEntry | undefined {
  return entries.get(key)
}

export function restyleTerminals(): void {
  const { settings } = get()
  const theme = themeById(settings.theme).terminal
  for (const e of entries.values()) {
    const font = termFont()
    e.term.options.theme = theme
    e.term.options.fontFamily = font.family
    e.term.options.fontSize = fontSizeOf(e.key)
    e.term.options.lineHeight = font.lineHeight
    e.term.options.letterSpacing = font.letterSpacing
    fitTerminal(e.key)
  }
}
