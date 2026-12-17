import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { app, clipboard, ClipboardItem, shell, type WebContents } from 'electron'
import { mediaKind, mimeFor, pageFile, resolveAgainst, viewerOrder, PAGE_CSP } from '@shared/media'
import { LOCAL_HOST, type ClaudeFileEntry, type HostId, type MediaItem, type MediaPage } from '@shared/types'
import type { AgentService } from './agents'
import { b64 } from './hosts/exec'
import { pdfPage } from './pdfPage'

const MB = 1024 * 1024
/** the largest plot or PDF the viewer reads: it is held in memory, here and in the window */
const MAX_MEDIA_BYTES = 1024 * MB
/** the largest piece of a PDF read at once */
const MAX_RANGE_BYTES = 16 * MB
/** a Markdown file past this is not a note to read in the viewer */
const MAX_MD_BYTES = 4 * MB
/** an HTML page, or a file it loads, past this is not served (an artifact is at most 16 MB) */
const MAX_PAGE_BYTES = 64 * MB
/** page addresses can't be guessed (and so not navigated to) by another page; new each run */
const PAGE_SECRET = randomBytes(16)
/** a .claude file past this is not shown */
const MAX_CLAUDE_FILE_BYTES = 2 * MB
/** files kept for going back and forth, at most this much in all (the newest is kept whatever its size) */
const CACHE_BYTES = 512 * MB
const CACHE_FILES = 30
/** reading a file over ssh: two minutes, plus four seconds a megabyte (a slow link, ~250 KB/s) */
const readTimeout = (size: number): number => 120_000 + Math.ceil(size / MB) * 4000
const sizeText = (n: number): string => (n >= 1024 * MB ? `${n / 1024 / MB} GB` : `${n / MB} MB`)

/**
 * Images/PDFs an agent produced or mentioned, and the files behind them.
 * Browsing goes backwards one reply at a time: Space shows what the latest
 * reply mentioned (one `stat` on the host), older replies load only when the
 * user keeps going, and the folder scan (`find`, slow on shared disks) comes last.
 */
export class MediaService {
  private cache = new Map<string, { data: Buffer; at: number }>()
  /** the folders of the HTML pages shown so far, by their `kuna-page://` host */
  private pages = new Map<string, { host: HostId; dir: string }>()
  /** a page's reads, one at a time per host: a busy page never takes both of the host's command slots from the agents */
  private pageReads = new Map<HostId, Promise<unknown>>()

  constructor(private agents: AgentService) {}

  async list(key: string, page: { before?: number; scan?: boolean } = {}): Promise<MediaPage> {
    const agent = this.agents.agent(key)
    if (!agent) return { items: [], next: null }
    const host = this.agents.hostOf(key)
    const base = agent.worktree ?? agent.cwd
    if (page.scan) {
      const res =
        agent.kind === 'claude'
          ? await host.exec(
              ['media', agent.id, b64(base), String(Math.max(5, Math.ceil((Date.now() / 1000 - agent.createdAt) / 60) + 2))],
              { timeoutMs: 30_000 }
            )
          : await host.exec(['media', agent.id, b64(agent.cwd)], { timeoutMs: 30_000 })
      const found = res.code === 0 ? parseStat(res.stdout.toString('utf8')).sort((a, b) => b.mtime - a.mtime) : []
      return { items: viewerOrder(dedupe(found)), next: null }
    }

    // mentions grouped by reply, newest first
    const byTurn = new Map<number, string[]>()
    for (const r of this.agents.details(key)?.mediaRefs ?? []) {
      if (page.before !== undefined && r.turn >= page.before) continue
      const list = byTurn.get(r.turn) ?? []
      list.push(resolveAgainst(base, r.path))
      byTurn.set(r.turn, list)
    }
    const turns = [...byTurn.keys()].sort((x, y) => y - x)
    // the newest replies' files in one `stat` (up to ~80 paths: a whole session
    // so far, usually), so all their PDFs can come before the images
    let i = 0
    while (i < turns.length) {
      const batch: number[] = []
      let count = 0
      while (i < turns.length && (!batch.length || count + byTurn.get(turns[i])!.length <= 80)) {
        batch.push(turns[i])
        count += byTurn.get(turns[i])!.length
        i++
      }
      const paths = batch.flatMap((t) => byTurn.get(t)!)
      const res = await host.exec(['stat', b64(paths.join('\n'))], { timeoutMs: 20_000 })
      if (res.code !== 0) continue
      const found = new Map(parseStat(res.stdout.toString('utf8')).map((it) => [it.path, it]))
      // PDFs first, then images, Markdown, pages; each newest reply first, in the order the reply names them
      const items = viewerOrder(dedupe(paths.flatMap((p) => found.get(p) ?? [])))
      if (items.length) return { items, next: i < turns.length ? { before: batch[batch.length - 1] } : { scan: true } }
    }
    return { items: [], next: { scan: true } }
  }

  /** `stamp` (mtime:size) keys the cache, so a re-made plot is never served stale. */
  async fetch(hostId: HostId, path: string, stamp = ''): Promise<{ data: Uint8Array; mime: string } | { error: string }> {
    // only plots, PDFs and Markdown: the viewer has no business reading other files
    const kind = typeof path === 'string' ? mediaKind(path) : null
    if (!kind) return { error: 'Not an image, PDF, HTML page or Markdown file.' }
    const max = kind === 'md' ? MAX_MD_BYTES : kind === 'html' ? MAX_PAGE_BYTES : MAX_MEDIA_BYTES
    const ck = `${hostId}\0${path}\0${stamp}`
    const hit = this.cache.get(ck)
    if (hit && (stamp || Date.now() - hit.at < 5000)) return { data: hit.data, mime: mimeFor(path) }
    const size = Number(String(stamp).split(':')[1]) || 0
    if (size > max) return { error: `File is larger than ${sizeText(max)}.` }
    const res = await this.agents.host(hostId).exec(['cat', b64(path)], { timeoutMs: readTimeout(size), maxBytes: max })
    if (res.code !== 0) return { error: res.stderr.trim() || `could not read ${path}` }
    if (res.stdout.length > max) return { error: `File is larger than ${sizeText(max)}.` }
    this.cache.delete(ck)
    this.cache.set(ck, { data: res.stdout, at: Date.now() })
    let total = 0
    for (const v of this.cache.values()) total += v.data.length
    while (this.cache.size > 1 && (this.cache.size > CACHE_FILES || total > CACHE_BYTES)) {
      const oldest = this.cache.keys().next().value!
      total -= this.cache.get(oldest)!.data.length
      this.cache.delete(oldest)
    }
    return { data: res.stdout, mime: mimeFor(path) }
  }

  /**
   * A piece of a PDF: the viewer reads a large one's page count and maker
   * from the few pieces that hold them, not the whole file. From the file
   * itself when it is here already.
   */
  async range(hostId: HostId, path: string, stamp: string, begin: number, end: number): Promise<Uint8Array | null> {
    if (typeof path !== 'string' || mediaKind(path) !== 'pdf') return null
    if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end <= begin || end - begin > MAX_RANGE_BYTES) return null
    const hit = this.cache.get(`${hostId}\0${path}\0${stamp}`)
    if (hit) return hit.data.subarray(begin, end)
    const res = await this.agents.host(hostId).exec(['read', b64(path), String(begin), String(end - begin)], { timeoutMs: 60_000, maxBytes: end - begin })
    return res.code === 0 ? res.stdout : null
  }

  /**
   * The address an HTML page is shown at: `kuna-page://<folder token>/<name>`.
   * Each folder is its own origin (storage included) and reads only what is
   * inside it; the token is only made here, for a page the window shows.
   */
  page(hostId: HostId, path: string): { url: string } | { error: string } {
    const cut = typeof path === 'string' ? path.lastIndexOf('/') : -1
    if (cut < 0 || mediaKind(path) !== 'html') return { error: 'Not an HTML page.' }
    this.agents.host(hostId) // a real host name, or this throws
    const dir = path.slice(0, cut)
    const token = createHash('sha256').update(PAGE_SECRET).update(`${hostId}\0${dir}`).digest('hex').slice(0, 32)
    this.pages.set(token, { host: hostId, dir })
    return { url: `kuna-page://${token}/${encodeURIComponent(path.slice(cut + 1))}` }
  }

  /**
   * A request from a page in the viewer: a file below its folder, of a kind
   * web pages are made of. The helper's `pcat` checks it on the host as well:
   * no symlinked file, and no symlinked folder leading out of the page's.
   */
  async servePage(req: Request): Promise<Response> {
    const u = new URL(req.url)
    const page = this.pages.get(u.hostname)
    const file = page && pageFile(page.dir, u.pathname)
    if (!page || !file) return new Response('Not found', { status: 404 })
    const host = this.agents.host(page.host)
    const read = (this.pageReads.get(page.host) ?? Promise.resolve()).then(() =>
      host.exec(['pcat', b64(page.dir || '/'), b64(file.path)], { timeoutMs: readTimeout(MAX_PAGE_BYTES), maxBytes: MAX_PAGE_BYTES })
    )
    this.pageReads.set(page.host, read.catch(() => undefined))
    const res = await read
    if (res.code !== 0) return new Response(res.stderr.trim() || 'Not found', { status: 404 })
    if (res.stdout.length > MAX_PAGE_BYTES) return new Response(`Larger than ${sizeText(MAX_PAGE_BYTES)}`, { status: 413 })
    return new Response(new Uint8Array(res.stdout), {
      headers: { 'content-type': file.mime, 'content-security-policy': PAGE_CSP, 'x-dns-prefetch-control': 'off', 'cache-control': 'no-store' }
    })
  }

  /** A copy of the file on this Mac, in a folder of its own, for another app to take. */
  private async localCopy(hostId: HostId, path: string, stamp: string): Promise<string | null> {
    const res = await this.fetch(hostId, path, stamp)
    if ('error' in res) return null
    const file = join(mkdtempSync(join(tmpdir(), 'kuna-media-')), basename(path))
    writeFileSync(file, res.data, { flag: 'wx' })
    return file
  }

  /**
   * Copy the file locally and open it in the default macOS app. SVGs and HTML
   * pages are shown in Finder instead: their default app is a browser, which
   * runs their scripts unsandboxed.
   */
  async openExternal(hostId: HostId, path: string, stamp = ''): Promise<void> {
    const file = await this.localCopy(hostId, path, stamp)
    if (!file) return
    const kind = mediaKind(path)
    if (kind === 'svg' || kind === 'html') shell.showItemInFolder(file)
    else await shell.openPath(file)
  }

  /**
   * ⌥-drag out of the viewer, into Finder or another app: a copy, so a drop
   * in Finder never moves the agent's own file. The system's drag has to start
   * while the mouse is still down, so a file on another host that is not read
   * yet is fetched for the next try instead. Returns why not, if not.
   */
  async drag(sender: WebContents, hostId: HostId, path: string, stamp = ''): Promise<string | undefined> {
    if (hostId !== LOCAL_HOST && !this.cache.has(`${hostId}\0${path}\0${stamp}`)) {
      void this.fetch(hostId, path, stamp)
      return 'Copying it to this Mac: drag it again in a moment'
    }
    const file = await this.localCopy(hostId, path, stamp)
    if (!file) return 'Could not read the file to drag it'
    sender.startDrag({ file, icon: await app.getFileIcon(file) })
    return undefined
  }

  /**
   * A right-click on a picture or a PDF in the viewer: onto the clipboard as
   * what it is, a picture as a picture and a PDF as a PDF (`page`, from 0:
   * that page alone), to paste into slides or a document. Returns why not, if not.
   */
  async copy(hostId: HostId, path: string, stamp = '', page?: number): Promise<string | undefined> {
    const res = await this.fetch(hostId, path, stamp)
    if ('error' in res) return res.error
    const pdf = res.mime === 'application/pdf'
    if (!pdf && res.mime !== 'image/png' && res.mime !== 'image/jpeg') return 'Only PNG, JPEG and PDF files are copied: ⌥-drag takes any file out of Kuna'
    const data = pdf && page !== undefined ? await pdfPage(res.data, page) : res.data
    if (!data) return 'Could not take that page out of the PDF'
    // the web has no clipboard type for a PDF: macOS's own
    const type = pdf ? 'electron application/osclipboard;format="com.adobe.pdf"' : res.mime
    await clipboard.write([new ClipboardItem({ [type]: new Blob([data],{ type: res.mime }) })]).catch(() => undefined)
    // the clipboard leaves out a file it cannot read without a word
    return (await clipboard.has(pdf ? type : 'image/png')) ? undefined : 'Could not copy it: the file may be damaged'
  }

  /** Save a copy in ~/Downloads (the viewer's cached bytes, so no second read on the host). */
  async save(hostId: HostId, path: string, stamp = ''): Promise<{ file: string } | { error: string }> {
    const res = await this.fetch(hostId, path, stamp)
    if ('error' in res) return res
    const file = downloadsName(path)
    try {
      writeFileSync(file, res.data, { flag: 'wx' })
    } catch (err) {
      return { error: `Could not save: ${(err as Error).message}` }
    }
    return { file }
  }

  /**
   * Any file, of any size, into ~/Downloads: streamed from the host to the
   * disk, never held whole. A copy that fails part way leaves nothing behind.
   */
  async download(hostId: HostId, path: string): Promise<{ file: string } | { error: string }> {
    if (typeof path !== 'string' || !path) return { error: 'No file to download' }
    const file = downloadsName(path)
    const child = this.agents.host(hostId).catStream(path)
    child.stdin.end()
    let err = ''
    child.stderr.on('data', (b: Buffer) => (err = (err + b.toString('utf8')).slice(-2000)))
    // 'exit', not 'close': a jump host's ssh can keep stderr open after the copy is done
    const exited = new Promise<number>((resolve) => {
      child.on('exit', (code) => resolve(code ?? 1))
      child.on('error', (e) => {
        err += String(e)
        resolve(127)
      })
    })
    const out = createWriteStream(file, { flags: 'wx' })
    let mine = false
    out.on('open', () => (mine = true))
    try {
      const [, code] = await Promise.all([pipeline(child.stdout, out), exited])
      if (code !== 0) throw new Error(err.trim().split('\n').pop() || `could not read ${path}`)
      return { file }
    } catch (e) {
      child.kill()
      // only what this download wrote: a name taken in the meantime is someone else's file
      if (mine) rmSync(file, { force: true })
      return { error: `Could not download ${basename(path)}: ${(e as Error).message}` }
    }
  }
}

/** A free name in ~/Downloads for the file: "fit.pdf", else "fit (1).pdf"… */
function downloadsName(path: string): string {
  const dir = app.getPath('downloads')
  const ext = extname(basename(path))
  const stem = basename(path, ext)
  let file = join(dir, `${stem}${ext}`)
  for (let n = 1; existsSync(file); n++) file = join(dir, `${stem} (${n})${ext}`)
  return file
}

/** "mtime<TAB>size<TAB>path" lines from `kuna stat` / `kuna media`, in the order given. */
function parseStat(text: string): MediaItem[] {
  const items: MediaItem[] = []
  for (const line of text.split('\n')) {
    const [mtime, size, ...rest] = line.split('\t')
    const path = rest.join('\t')
    const kind = mediaKind(path)
    if (path && kind) items.push({ path, mtime: Number(mtime) || 0, size: Number(size) || 0, kind })
  }
  return items
}

/**
 * The same file is often reachable by two paths (/tmp vs /private/tmp,
 * symlinked scratch dirs): keep the first of each name+size+mtime.
 */
function dedupe(items: MediaItem[]): MediaItem[] {
  const seen = new Set<string>()
  return items.filter((it) => {
    const id = `${it.path.split('/').pop()}\0${it.size}\0${it.mtime}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

function classify(path: string): ClaudeFileEntry['kind'] {
  if (/\/skills\//.test(path)) return 'skill'
  if (/\/agents\//.test(path)) return 'agent'
  if (/\/commands\//.test(path) || /\/output-styles\//.test(path)) return 'command'
  if (/(CLAUDE|AGENTS)(\.local)?\.md$/.test(path)) return 'memory'
  if (/\.json$/.test(path)) return 'settings'
  return 'other'
}

function nameOf(path: string, kind: ClaudeFileEntry['kind']): string {
  const parts = path.split('/')
  const file = parts[parts.length - 1]
  if (kind === 'skill' && /^SKILL\.md$/i.test(file)) return parts[parts.length - 2]
  if (kind === 'skill') {
    // a file inside a skill directory: skillname/relative
    const i = parts.lastIndexOf('skills')
    return parts.slice(i + 1).join('/')
  }
  return file.replace(/\.md$/, '')
}

/** Browse ~/.claude and project .claude directories on any host. */
export class ClaudeFilesService {
  private dirCache = new Map<string, { list: string[]; at: number }>()
  /** per host, the files the last listing showed: only those can be read */
  private listed = new Map<HostId, Set<string>>()

  constructor(private agents: AgentService) {}

  async list(hostId: HostId, cwds: string[]): Promise<ClaudeFileEntry[]> {
    const host = this.agents.host(hostId)
    if (host.state.status !== 'ready') await host.connect()
    const res = await host.exec(['claude-files', b64(cwds.join('\n'))], { timeoutMs: 30_000 })
    const out: ClaudeFileEntry[] = []
    const seen = new Set<string>()
    for (const line of res.stdout.toString('utf8').split('\n')) {
      const [scope, ...rest] = line.split('\t')
      const path = rest.join('\t')
      if (!path || seen.has(path)) continue
      seen.add(path)
      const kind = classify(path)
      out.push({
        path,
        kind,
        name: nameOf(path, kind),
        scope: scope === 'P' ? 'plugin' : scope === 'L' ? 'project' : 'global'
      })
    }
    this.listed.set(hostId, seen)
    return out
  }

  async read(hostId: HostId, path: string): Promise<string> {
    if (!this.listed.get(hostId)?.has(path)) return `Not one of the listed .claude files: ${path}`
    const res = await this.agents.host(hostId).exec(['cat', b64(path)], { timeoutMs: 30_000, maxBytes: MAX_CLAUDE_FILE_BYTES })
    if (res.code !== 0) return `Could not read ${path}\n\n${res.stderr}`
    if (res.stdout.length > MAX_CLAUDE_FILE_BYTES) return `${path} is larger than ${sizeText(MAX_CLAUDE_FILE_BYTES)}; open it in an editor.`
    return res.stdout.toString('utf8')
  }

  async dirs(hostId: HostId, dir: string): Promise<string[]> {
    const ck = `${hostId}\0${dir}`
    const hit = this.dirCache.get(ck)
    if (hit && Date.now() - hit.at < 60_000) return hit.list
    const list = await this.listDirs(hostId, dir)
    this.dirCache.set(ck, { list, at: Date.now() })
    return list
  }

  /** Physical paths of directories on a host (symlinks resolved); missing ones are left out. */
  async realPaths(hostId: HostId, paths: string[]): Promise<Record<string, string>> {
    const host = this.agents.host(hostId)
    if (host.state.status !== 'ready') await host.connect()
    const res = await host.exec(['realpath', b64(paths.join('\n'))], { timeoutMs: 15_000 })
    const out: Record<string, string> = {}
    for (const line of res.stdout.toString('utf8').split('\n')) {
      const [path, real] = line.split('\t')
      if (path && real) out[path] = real
    }
    return out
  }

  private async listDirs(hostId: HostId, dir: string): Promise<string[]> {
    const host = this.agents.host(hostId)
    if (host.state.status !== 'ready') await host.connect()
    const res = await host.exec(['ls', b64(dir || '~')], { timeoutMs: 15_000 })
    return res.stdout
      .toString('utf8')
      .split('\n')
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b))
  }
}
