import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildTree,
  defaultBase,
  isImagePath,
  repoLabel,
  isSha,
  looksBinary,
  reviewMessage,
  touchCache,
  validRef,
  type ChangeKind,
  type DirListing,
  type FileChange,
  type GitBlob,
  type GitCommit,
  type GitCompare,
  type GitInfo,
  type GitRepo,
  type GitSide,
  type GitStatus,
  type ReviewComment,
  type TreeDir
} from '@shared/git'
import { parentDir } from '@shared/paths'
import type { ReviewMemo } from '@shared/types'
import type { VscodeLook } from '@shared/vscode'
import { discardTyped, leaveScroll, sendEsc } from '../actions'
import { ago } from '../format'
import { loadMarkdownImages, renderDiagrams, renderMarkdown } from '../markdown'
import { isPrintable, panelOnScreen, typeToAgent } from '../keys'
import { DiffPane, type Draft, type PaneApi, type Shown } from '../review/DiffPane'
import { FileIcon, vscodeLook } from '../review/look'
import { loadEditor, type EditorEnv } from '../review/monaco'
import { RefOption, refOptions, RefPicker } from '../review/RefPicker'
import { get, set, updateSettings, useKuna } from '../store'
import { copyTerminalSelection, terminalEntry, writeToAgent } from '../terminals'
import '../review/review.css'
import { AgentChat } from './MediaViewer'
import { closeOverlay, useOverlayKeys } from './Overlays'

type Tab = 'changes' | 'local' | 'files' | 'commits' | 'folder'
const TABS: Tab[] = ['changes', 'local', 'files', 'commits', 'folder']

interface Entry {
  id: string
  /** in the repository; in the Folder tab, in the agent's folder */
  path: string
  /** the Folder tab: the file's own path on the host (read as it is, git or not) */
  abs?: string
  oldPath?: string
  kind: ChangeKind | 'file'
  added?: number
  removed?: number
  binary?: boolean
  left: GitSide
  right: GitSide
  mode: 'diff' | 'file'
  /** which diff this is (comments belong to one) and how to say so to the agent */
  anchor: string
  context: string
}

type Row =
  | { type: 'dir'; id: string; path: string; name: string; depth: number; open: boolean }
  | { type: 'file'; id: string; entry: Entry; name: string; depth: number; dir?: string }
  | { type: 'group'; id: string; label: string; count: number }
  | { type: 'commit'; id: string; commit: GitCommit }
  /** "../" atop the Folder tab: the folder above, browsed in its place */
  | { type: 'up'; id: string; path: string }
  /** a line in the Folder tab: reading a folder, its error, entries not shown */
  | { type: 'note'; id: string; text: string; depth: number }

/** comments not sent yet, per repository: they survive closing the view */
const pendingComments = new Map<string, ReviewComment[]>()

/** while the agent works, the view reads the repository again at most this often */
const AUTO_REFRESH_MS = 6000
/** file contents kept for going back and forth, at most this much */
const CACHE_BYTES = 96 * 1024 * 1024
const MIN_LIST = 200
const MIN_CHAT = 320
const chatDefault = (): number => Math.round(Math.min(600, Math.max(400, window.innerWidth * 0.3)))
const EMPTY: GitSide = { kind: 'empty' }
/** what is checked out: its branch, else HEAD; nothing before the first commit */
const checkedOut = (i: GitInfo): string | null => i.branch ?? (i.head ? 'HEAD' : null)

/** a pull request's files: each as it was where the branch left base, and as it is at head */
function compareEntries(c: GitCompare, context: string): Entry[] {
  const anchor = `cmp:${c.base}...${c.head ?? ''}`
  return c.files.map((f) => ({
    id: `c:${f.path}`,
    anchor,
    context,
    ...f,
    left: f.kind === 'A' || f.kind === '?' ? EMPTY : { kind: 'rev', rev: c.mergeBase, path: f.oldPath ?? f.path },
    right: f.kind === 'D' ? EMPTY : c.head === null ? { kind: 'worktree', path: f.path } : { kind: 'rev', rev: c.tip, path: f.path },
    mode: 'diff'
  }))
}

/** uncommitted changes in VS Code's groups: staged (HEAD → index), changes (index → disk), untracked, conflicts */
function localGroups(st: GitStatus, head: string | undefined): { id: string; label: string; entries: Entry[] }[] {
  const CONTEXT: Record<string, string> = {
    u: 'the files in conflict',
    s: 'the staged changes',
    w: 'the unstaged changes (not committed yet)',
    n: 'the new, untracked files'
  }
  const make = (g: string, files: FileChange[], left: (f: FileChange) => GitSide, right: (f: FileChange) => GitSide): Entry[] =>
    files.map((f) => ({ id: `l:${g}:${f.path}`, anchor: `l:${g}`, context: CONTEXT[g], ...f, left: left(f), right: right(f), mode: 'diff' }))
  // HEAD by its commit id, so a cached side never outlives a new commit; none before the first
  const atHead = (path: string): GitSide => (head ? { kind: 'rev', rev: head, path } : EMPTY)
  return [
    { id: 'conflicts', label: 'Merge conflicts', entries: make('u', st.conflicts, (f) => atHead(f.path), (f) => ({ kind: 'worktree', path: f.path })) },
    {
      id: 'staged',
      label: 'Staged changes',
      entries: make(
        's',
        st.staged,
        (f) => (f.kind === 'A' ? EMPTY : atHead(f.oldPath ?? f.path)),
        (f) => (f.kind === 'D' ? EMPTY : { kind: 'index', path: f.path })
      )
    },
    {
      id: 'unstaged',
      label: 'Changes',
      entries: make('w', st.unstaged, (f) => ({ kind: 'index', path: f.path }), (f) => (f.kind === 'D' ? EMPTY : { kind: 'worktree', path: f.path }))
    },
    { id: 'untracked', label: 'Untracked', entries: make('n', st.untracked, () => EMPTY, (f) => ({ kind: 'worktree', path: f.path })) }
  ].filter((g) => g.entries.length)
}

/** a tree as rows, folders open unless `closed` says (or, `openByDefault` false, unless `open` does) */
function treeRows(tree: TreeDir<Entry>, isOpen: (path: string) => boolean): Row[] {
  const rows: Row[] = []
  const walk = (d: TreeDir<Entry>, depth: number): void => {
    for (const sub of d.dirs) {
      const open = isOpen(sub.path)
      rows.push({ type: 'dir', id: `d:${sub.path}`, path: sub.path, name: sub.name, depth, open })
      if (open) walk(sub, depth + 1)
    }
    for (const f of d.files) rows.push({ type: 'file', id: f.item.id, entry: f.item, name: f.name, depth })
  }
  walk(tree, 0)
  return rows
}

/** ⌘P: the letters in order anywhere in the path, a match in the name first */
function fuzzy(path: string, q: string): number {
  const p = path.toLowerCase()
  let at = 0
  let score = 0
  for (const ch of q) {
    const i = p.indexOf(ch, at)
    if (i < 0) return -1
    score += i - at
    at = i + 1
  }
  const name = p.slice(p.lastIndexOf('/') + 1)
  return score + (name.includes(q) ? 0 : 50) + p.length / 100
}

const KIND_LABEL: Record<string, string> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'type changed', U: 'conflict', '?': 'untracked' }

function decode(blob: GitBlob | undefined, path: string, urls: string[]): { text?: string | null; image?: string | null; binary?: boolean; tooBig?: boolean; size?: number } {
  if (!blob || blob.missing) return isImagePath(path) ? { image: null } : { text: null }
  if (blob.tooBig) return { tooBig: true, size: blob.size }
  const data = blob.data ?? new Uint8Array()
  if (isImagePath(path)) {
    const type = path.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : `image/${path.split('.').pop()!.toLowerCase().replace('jpg', 'jpeg')}`
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
    urls.push(url)
    return { image: url, size: blob.size }
  }
  if (looksBinary(data)) return { binary: true, size: blob.size }
  return { text: new TextDecoder().decode(data), size: blob.size }
}

/**
 * ⌘G: an agent's work as a pull request would show it, before you open one.
 * The branch against a base branch (base...head, from where it branched off),
 * or the uncommitted changes as VS Code's Source Control lists them, or every
 * file to browse; Monaco shows them with VS Code's own diff, in the user's
 * VS Code theme, font and icons. Comments on lines (C) collect into a review
 * that ⌘↵ sends to the agent, whose terminal sits on the right.
 * `browse` (⇧⌘E) is the same view as a file browser: the folder's files alone
 * (the Folder list), and no git is asked of the host.
 */
export function ReviewView({ host, dir: folder, agentKey, browse }: { host: string; dir: string; agentKey?: string; browse?: boolean }): React.JSX.Element {
  const agent = useKuna((s) => (agentKey ? s.agents[agentKey] : undefined))
  const settings = useKuna((s) => s.settings)
  /**
   * The repositories in and below the agent's folder: agents often start a
   * level above their repositories, beside configs, builds and run folders.
   */
  const [repos, setRepos] = useState<GitRepo[] | null>(null)
  const [repo, setRepo] = useState<string | null>(null)
  /** the repository shown (every git call below goes there) */
  const dir = repo ?? ''
  const repoKey = `${host}:${folder}`
  const [look, setLook] = useState<VscodeLook | null>(null)
  const [env, setEnv] = useState<EditorEnv | null>(null)
  const [envError, setEnvError] = useState<string | null>(null)
  const [info, setInfo] = useState<GitInfo | null>(null)
  const [status, setStatus] = useState<GitStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [base, setBase] = useState<string | undefined>()
  /** null: the working tree; undefined: not decided yet */
  const [head, setHead] = useState<string | null | undefined>()
  /** one commit on its own (from the Commits tab): base and head stay for going back */
  const [commit, setCommit] = useState<GitCommit | null>(null)
  const [compare, setCompare] = useState<GitCompare | null>(null)
  /** head's commit, from the last base...head comparison (not from a commit shown on its own) */
  const [headTip, setHeadTip] = useState<string | null>(null)
  const [compareError, setCompareError] = useState<string | null>(null)
  const [comparing, setComparing] = useState(false)
  const [files, setFiles] = useState<string[] | null>(null)
  /** how the view was left from this folder last time: the list, the Folder tab's open folders and pick */
  const [folderMemo] = useState(() => get().settings.reviewView?.[`${host}:${folder}`])
  const [tab, setTab] = useState<Tab>(() => (browse ? 'folder' : TABS.includes(folderMemo?.tab as Tab) ? (folderMemo!.tab as Tab) : 'changes'))
  const [cursor, setCursor] = useState<Partial<Record<Tab, string>>>(() => (folderMemo?.cursor?.folder ? { folder: folderMemo.cursor.folder } : {}))
  const [closedDirs, setClosedDirs] = useState<Set<string>>(new Set())
  const [openDirs, setOpenDirs] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [picker, setPicker] = useState<'base' | 'head' | 'repo' | null>(null)
  const [shown, setShown] = useState<Shown | null>(null)
  /** a Markdown file shown as a page instead of its text (⌘U), for every one until switched back */
  const [mdRendered, setMdRendered] = useState(false)
  const mdRoot = useRef<HTMLElement | null>(null)
  const [tick, setTick] = useState(0)
  /** readings of the repository in flight, and when the last one came */
  const [reading, setReading] = useState(0)
  const [readAt, setReadAt] = useState<number | null>(null)
  /** readings of the repository so far: each starts one comparison */
  const [seq, setSeq] = useState(0)
  /** where the comments not sent yet are kept: the repository, else the folder itself (also while repositories are looked for) */
  const store = `${host}:${dir || folder}`
  const [comments, setCommentsState] = useState<ReviewComment[]>(() => pendingComments.get(store) ?? [])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [typed, setTyped] = useState(0)
  const [escHint, setEscHint] = useState(false)
  const escAt = useRef(0)
  const pane = useRef<PaneApi | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const filterRef = useRef<HTMLInputElement>(null)
  const urls = useRef<string[]>([])
  const blobCache = useRef(new Map<string, GitBlob>())
  /** bumped whenever the cache is emptied: a file read before that is not put back */
  const cacheGen = useRef(0)
  const sideBySide = !settings.reviewInline
  const root = info?.root ?? dir
  const repoRef = useRef(dir)
  repoRef.current = dir
  const [live, setLive] = useState(() => {
    if (!agentKey) return false
    const a = get().agents[agentKey]
    return !!terminalEntry(agentKey) || (!!a && (a.alive || a.kind === 'tmux'))
  })

  const setComments = (next: ReviewComment[]): void => {
    pendingComments.set(store, next)
    setCommentsState(next)
  }

  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), 4000)
    return () => clearTimeout(t)
  }, [note])

  // VS Code's look and the editor, while git answers
  useEffect(() => {
    let live = true
    void vscodeLook()
      .then((l) => {
        if (live) setLook(l)
        return loadEditor(l)
      })
      .then((e) => live && setEnv(e))
      .catch((e: unknown) => live && setEnvError(`The editor did not load: ${String(e)}`))
    return () => {
      live = false
    }
  }, [])

  // which repositories: the one the folder is in, else those below it; the one used last here, else the one worked in last
  const scanRepos = useCallback(async () => {
    // browsing files: no repository, so only the Folder list
    if (browse) return setRepos([])
    const res = await window.kuna.git.repos(host, folder)
    if ('error' in res) {
      setRepos([])
      setError(res.error)
      return
    }
    setRepos(res)
    if (!res.length) {
      // nothing in git: the folder itself is still there to browse
      setError(`No git repository in ${folder}, or in the three levels of folders below it.`)
      setTab('folder')
      return
    }
    const cur = repoRef.current
    if (cur && res.some((r) => r.path === cur)) return
    const saved = get().settings.reviewRepo?.[repoKey]
    if (saved && res.some((r) => r.path === saved)) return setRepo(saved)
    // several and none picked here before: the latest worked in shows, and the list is open to choose from
    setRepo(res[0].path)
    if (res.length > 1) setPicker('repo')
  }, [host, folder, repoKey, browse])

  useEffect(() => {
    void scanRepos()
  }, [scanRepos])

  // another repository: everything about the last one goes
  const lastRepo = useRef(dir)
  useEffect(() => {
    if (lastRepo.current === dir) return
    const first = !lastRepo.current
    lastRepo.current = dir
    if (!dir) return
    // as it was left in this repository: what was compared, the files picked, the folders rolled in or out
    const memo = get().settings.reviewView?.[`${host}:${dir}`]
    const remembered = (): void => {
      setHead(memo?.head === undefined || memo.head === '@checkout' ? undefined : memo.head)
      const { folder: _ignored, ...gitCursor } = (memo?.cursor ?? {}) as Partial<Record<Tab, string>>
      setCursor((c) => ({ ...(c.folder ? { folder: c.folder } : {}), ...gitCursor }))
      setClosedDirs(new Set(memo?.closedDirs ?? []))
      setOpenDirs(new Set(memo?.openDirs ?? []))
    }
    const early = `${host}:${folder}`
    if (first && store !== early && pendingComments.has(early)) {
      // comments written on the folder while its repositories were being looked for come along
      pendingComments.set(store, [...(pendingComments.get(store) ?? []), ...pendingComments.get(early)!])
      pendingComments.delete(early)
    }
    setCommentsState(pendingComments.get(store) ?? [])
    if (first) return remembered()
    setInfo(null)
    setStatus(null)
    setError(null)
    setBase(undefined)
    setCommit(null)
    setCompare(null)
    setHeadTip(null)
    setCompareError(null)
    setFiles(null)
    if (tab !== 'folder') setTab('changes')
    setFilter('')
    setShown(null)
    setDraft(null)
    remembered()
    chose.current = tab === 'folder'
    blobCache.current.clear()
    cacheGen.current++
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir])

  /** re-read everything (⌘R, or the agent finished a turn) */
  const lastRefresh = useRef(Date.now())
  /** readings of the repository in flight, and whether a refresh was asked for meanwhile */
  const inFlight = useRef(0)
  const again = useRef(false)
  const refresh = useCallback(() => {
    // one reading at a time: a slow host is not asked again until it answers, then once more
    if (inFlight.current) return void (again.current = true)
    lastRefresh.current = Date.now()
    // only a file at a full commit id stays the same; the index, the disk, HEAD and branches move
    for (const k of [...blobCache.current.keys()]) if (!(k.startsWith('G') && isSha(k.slice(1, k.indexOf(':'))))) blobCache.current.delete(k)
    cacheGen.current++
    // the folders open in the Folder tab are read again (what is on screen stays until then)
    setFolderGen((g) => g + 1)
    setTick((t) => t + 1)
  }, [])

  // the repository: branches, worktrees, uncommitted changes
  const loadOverview = useCallback(async () => {
    if (!dir) return
    inFlight.current++
    setReading((n) => n + 1)
    const ov = await window.kuna.git.overview(host, dir).finally(() => {
      inFlight.current--
      // the next reading by itself counts its few seconds from here
      lastRefresh.current = Date.now()
      setReading((n) => n - 1)
      setReadAt(Date.now())
      if (!inFlight.current && again.current) {
        again.current = false
        refresh()
      }
    })
    // another repository was picked meanwhile
    if (repoRef.current !== dir) return
    if ('error' in ov) {
      setError(ov.error)
      return
    }
    setError(null)
    setInfo(ov.info)
    setStatus(ov.status)
    setBase((b) => {
      if (b) return b
      const saved = get().settings.reviewBase?.[`${host}:${ov.info.root}`]
      if (saved && ov.info.refs.some((r) => r.short === saved)) return saved
      // no main, master or origin: the branch itself, until another is picked (⌘B)
      return defaultBase(ov.info) ?? ov.info.branch ?? (ov.info.head ? 'HEAD' : undefined)
    })
    // the head picked (now or last time), any name git takes: one that does not compare falls back below; else what is checked out
    setHead((h) => (h === null || (!!h && validRef(h)) ? h : checkedOut(ov.info)))
    // what follows (the comparison, the file list) goes once per reading of the repository
    setSeq((n) => n + 1)
  }, [host, dir, refresh])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview, tick])

  // base...head, or one commit
  const cmpBase = commit ? `${commit.sha}^` : base
  const cmpHead = commit ? commit.sha : head
  const noCommits = !!info && !info.head
  useEffect(() => {
    if (!seq) return
    if (noCommits) {
      setCompare(null)
      setCompareError('No commits yet: what there is shows under Uncommitted.')
      return
    }
    if (!cmpBase || cmpHead === undefined) return
    let live = true
    setComparing(true)
    void window.kuna.git.compare(host, dir, cmpBase, cmpHead).then((res) => {
      if (!live) return
      setComparing(false)
      if ('error' in res) {
        setCompareError(res.error)
        setCompare(null)
        // the helper says head is gone (a branch deleted, a name typed wrong): back to what is checked out; any other error keeps it
        if (!commit && info && cmpHead && res.error === `unknown branch or commit: ${cmpHead}`) {
          setNote(res.error)
          setHead(checkedOut(info))
        }
      } else {
        setCompareError(null)
        setCompare(res)
      }
      if (!commit) setHeadTip('error' in res ? null : res.tip || null)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, noCommits, host, dir, cmpBase, cmpHead])

  // every file, once the Files tab is looked at: what is on disk when head is checked out here, else at head (not at a commit shown on its own)
  const filesRev = head === null || (info && head === info.branch) ? null : headTip
  const filesKey = `${dir}:${filesRev ?? 'disk'}:${seq}`
  const filesAsked = useRef<string | null>(null)
  useEffect(() => {
    if (tab !== 'files' || filesAsked.current === filesKey || !info) return
    filesAsked.current = filesKey
    const key = filesKey
    void window.kuna.git.files(host, dir, filesRev).then((res) => {
      // only the answer to the latest question counts
      if (filesAsked.current !== key) return
      if ('error' in res) {
        setFiles([])
        setNote(res.error)
      } else setFiles(res)
    })
  }, [tab, filesKey, filesRev, host, dir, info])

  /**
   * Read again by itself when the agent does something: its transcript grows
   * (each tool call, each reply), a hook fires, its tool or status changes.
   * Not more often than every few seconds while it works, right away when a
   * turn ends; nothing is asked of the host while the agent is quiet.
   */
  const agentSig = useKuna((s) => {
    const a = agentKey ? s.agents[agentKey] : undefined
    return a ? `${a.transcriptSize}|${a.lastEventTs ?? ''}|${a.tool ?? ''}|${a.detail ?? ''}|${a.status}` : ''
  })
  const agentWorking = agent?.status === 'working'
  /** the agent as it was when the view last read by itself */
  const seenSig = useRef(agentSig)
  useEffect(() => {
    // while a reading is in flight, nothing is asked: this runs again when it answers
    if (!agentSig || agentSig === seenSig.current || reading) return
    const since = Date.now() - lastRefresh.current
    const wait = agentWorking ? Math.max(1500, AUTO_REFRESH_MS - since) : 800
    const t = setTimeout(() => {
      seenSig.current = agentSig
      refresh()
    }, wait)
    return () => clearTimeout(t)
  }, [agentSig, agentWorking, refresh, reading])

  /** ⌘R and the Refresh button: everything, the list of repositories too (one may have been cloned since) */
  const refreshAll = (): void => {
    void scanRepos()
    refresh()
  }

  // and when Kuna's window comes back to the front: edits made in an editor or a terminal meanwhile
  useEffect(() => {
    const onFocus = (): void => {
      if (Date.now() - lastRefresh.current > 3000) refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  // ------------------------------------------------------------ the lists --

  const changeEntries = useMemo(() => {
    if (!compare) return []
    const context =
      commit && compare.head === commit.sha
        ? `commit ${commit.short} ("${commit.subject}")`
        : compare.head === null
          ? `the working tree of \`${info?.branch ?? 'HEAD'}\` (uncommitted changes included), compared with \`${compare.base}\``
          : `\`${compare.head}\` compared with \`${compare.base}\``
    return compareEntries(compare, context)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compare])
  const groups = useMemo(() => (status ? localGroups(status, info?.head) : []), [status, info?.head])
  const localCount = groups.reduce((n, g) => n + g.entries.length, 0)
  const changedKind = useMemo(() => {
    const m = new Map<string, string>()
    for (const e of changeEntries) m.set(e.path, e.kind)
    for (const g of groups) for (const e of g.entries) m.set(e.path, e.kind)
    return m
  }, [changeEntries, groups])
  const fileEntries = useMemo<Entry[]>(
    () =>
      (files ?? []).map((p) => ({
        id: `f:${p}`,
        anchor: `f:${filesRev ?? ''}`,
        context: filesRev ? `the files at commit ${filesRev.slice(0, 7)}` : 'the files as they are on disk',
        path: p,
        kind: 'file',
        left: EMPTY,
        right: filesRev ? { kind: 'rev', rev: filesRev, path: p } : { kind: 'worktree', path: p },
        mode: 'file'
      })),
    [files, filesRev]
  )

  // ------------------------------------------------- the Folder tab --
  // the agent's folder itself, git or not (configs, builds, run folders), read
  // one folder at a time as it is opened: run folders can hold thousands of files
  const [listing, setListing] = useState<Map<string, DirListing | { error: string }>>(new Map())
  const [openFolder, setOpenFolder] = useState<Set<string>>(() => new Set(folderMemo?.openFolder ?? []))
  const asking = useRef(new Set<string>())
  /** each refresh bumps it; a folder read in an older one is read again when shown, and stays on screen meanwhile */
  const [folderGen, setFolderGen] = useState(0)
  const readIn = useRef(new Map<string, number>())
  const folderName = folder.split('/').filter(Boolean).pop() ?? folder
  const up = parentDir(folder, useKuna((s) => s.hosts[host]?.home))
  const absOf = useCallback((rel: string): string => (rel ? `${folder.replace(/\/+$/, '')}/${rel}` : folder), [folder])
  useEffect(() => {
    if (tab !== 'folder') return
    // the folder and every open folder inside it whose parents are open too
    const shown = (p: string): boolean => {
      const parts = p.split('/')
      return parts.every((_, i) => openFolder.has(parts.slice(0, i + 1).join('/')))
    }
    for (const rel of ['', ...[...openFolder].filter(shown)]) {
      if ((listing.has(rel) && readIn.current.get(rel) === folderGen) || asking.current.has(rel)) continue
      asking.current.add(rel)
      const gen = folderGen
      void window.kuna.git.listDir(host, absOf(rel)).then((res) => {
        asking.current.delete(rel)
        readIn.current.set(rel, gen)
        setListing((m) => new Map(m).set(rel, res))
      })
    }
  }, [tab, listing, openFolder, host, absOf, folderGen])

  const folderEntry = useCallback(
    (rel: string): Entry => ({
      id: `F:${rel}`,
      path: rel,
      abs: absOf(rel),
      kind: 'file',
      left: EMPTY,
      right: EMPTY,
      mode: 'file',
      anchor: `dir:${folder}`,
      context: `the files in the folder ${folderName} (paths relative to it)`
    }),
    [absOf, folder, folderName]
  )

  // ------------------------------------------------ remembered next time --
  // per repository: what was compared, the rows picked, the folders rolled in
  // or out; per agent folder: the list it was on and the Folder tab. Written a
  // moment after a change and when the view closes, kept for the 40 used last.
  const memoNow = useRef<() => void>(() => undefined)
  memoNow.current = () => {
    const all: Record<string, ReviewMemo> = { ...(get().settings.reviewView ?? {}) }
    const at = Date.now()
    const { folder: folderCursor, ...gitCursor } = cursor
    const fk = `${host}:${folder}`
    all[fk] = { ...all[fk], at, tab: browse ? all[fk]?.tab : tab, openFolder: [...openFolder], cursor: { ...(fk === `${host}:${dir}` ? all[fk]?.cursor : {}), ...(folderCursor ? { folder: folderCursor } : {}) } }
    if (dir && info) {
      const rk = `${host}:${dir}`
      all[rk] = {
        ...all[rk],
        at,
        // the checked-out branch is followed (an agent may switch); anything else was picked on purpose
        head: head === undefined ? all[rk]?.head : head !== null && head === info.branch ? '@checkout' : head,
        cursor: { ...(rk === fk ? all[rk]?.cursor : {}), ...gitCursor, ...(rk === fk && folderCursor ? { folder: folderCursor } : {}) },
        closedDirs: [...closedDirs],
        openDirs: [...openDirs]
      }
    }
    for (const k of Object.keys(all)
      .sort((a, b) => all[b].at - all[a].at)
      .slice(40))
      delete all[k]
    // the repository shown is the one to open next time, picked or kept from the list that opened by itself
    const repoPicks = get().settings.reviewRepo ?? {}
    const keepRepo = dir && (repos?.length ?? 0) > 1 && repoPicks[fk] !== dir
    updateSettings({ reviewView: all, ...(keepRepo ? { reviewRepo: { ...repoPicks, [fk]: dir } } : {}) })
  }
  useEffect(() => {
    const t = setTimeout(() => memoNow.current(), 1500)
    return () => clearTimeout(t)
  }, [tab, cursor, head, closedDirs, openDirs, openFolder, dir, info])
  useEffect(() => () => memoNow.current(), [])

  // paths match by letters in order, spaces ignored; commits by every word typed
  const q = filter.trim().toLowerCase().replace(/\s+/g, '')
  const rows = useMemo<Row[]>(() => {
    const flat = (entries: Entry[]): Row[] =>
      entries
        .map((e) => ({ e, s: fuzzy(e.path, q) }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => a.s - b.s)
        .slice(0, 400)
        .map(({ e }) => {
          const cut = e.path.lastIndexOf('/')
          return { type: 'file' as const, id: e.id, entry: e, name: e.path.slice(cut + 1), dir: cut > 0 ? e.path.slice(0, cut) : '', depth: 0 }
        })
    switch (tab) {
      case 'changes':
        if (q) return flat(changeEntries)
        return treeRows(
          buildTree(changeEntries, (e) => e.path),
          (p) => !closedDirs.has(p)
        )
      case 'files':
        if (q) return flat(fileEntries)
        return treeRows(
          buildTree(fileEntries, (e) => e.path, false),
          (p) => openDirs.has(p)
        )
      case 'local': {
        const out: Row[] = []
        for (const g of groups) {
          const hits = q ? g.entries.filter((e) => fuzzy(e.path, q) >= 0) : g.entries
          if (!hits.length) continue
          out.push({ type: 'group', id: `g:${g.id}`, label: g.label, count: hits.length })
          for (const e of hits) {
            const cut = e.path.lastIndexOf('/')
            out.push({ type: 'file', id: e.id, entry: e, name: e.path.slice(cut + 1), dir: cut > 0 ? e.path.slice(0, cut) : '', depth: 0 })
          }
        }
        return out
      }
      case 'commits':
        return (compare?.commits ?? [])
          .filter((c) => filter.toLowerCase().split(/\s+/).every((w) => `${c.subject} ${c.short} ${c.author}`.toLowerCase().includes(w)))
          .map((c) => ({ type: 'commit' as const, id: `k:${c.sha}`, commit: c }))
      case 'folder': {
        if (q) {
          // ⌘P finds among the folders read so far
          const all: Entry[] = []
          for (const [rel, l] of listing) if (!('error' in l)) for (const en of l.entries) if (!en.dir) all.push(folderEntry(rel ? `${rel}/${en.name}` : en.name))
          return flat(all)
        }
        const out: Row[] = up ? [{ type: 'up', id: 'up', path: up }] : []
        const walk = (rel: string, depth: number): void => {
          const l = listing.get(rel)
          if (!l) return void out.push({ type: 'note', id: `n:${rel}`, text: 'Reading…', depth })
          if ('error' in l) return void out.push({ type: 'note', id: `n:${rel}`, text: l.error, depth })
          if (!l.entries.length) out.push({ type: 'note', id: `n:${rel}`, text: 'Empty', depth })
          for (const en of l.entries) {
            const p = rel ? `${rel}/${en.name}` : en.name
            if (en.dir) {
              const open = openFolder.has(p)
              out.push({ type: 'dir', id: `D:${p}`, path: p, name: en.name, depth, open })
              if (open) walk(p, depth + 1)
            } else out.push({ type: 'file', id: `F:${p}`, entry: folderEntry(p), name: en.name, depth })
          }
          if (l.more) out.push({ type: 'note', id: `m:${rel}`, text: `${l.more - l.entries.length} more not listed`, depth })
        }
        walk('', 0)
        return out
      }
    }
  }, [tab, q, filter, changeEntries, fileEntries, groups, compare, closedDirs, openDirs, listing, openFolder, folderEntry, up])

  // the row the cursor is on: kept, else the first file
  const selectable = rows.filter((r) => r.type !== 'group' && r.type !== 'note')
  const curId = cursor[tab]
  const current = selectable.find((r) => r.id === curId) ?? selectable.find((r) => r.type === 'file') ?? selectable[0]
  const currentEntry = current?.type === 'file' ? current.entry : null
  // a Markdown file on its own (not a diff), with where it is on disk for its pictures
  const mdPath =
    currentEntry && shown?.key.endsWith(`|${currentEntry.id}`) && shown.mode === 'file' && typeof shown.right === 'string' && /\.(md|markdown)$/i.test(shown.path)
      ? (currentEntry.abs ?? `${dir}/${currentEntry.path}`)
      : null
  // the file as it is on disk (the Folder tab's, or a change not committed yet): what ⌘S downloads
  const diskPath = currentEntry ? (currentEntry.abs ?? (currentEntry.right.kind === 'worktree' ? `${dir}/${currentEntry.right.path}` : null)) : null
  const [downloading, setDownloading] = useState(0)
  const download = (): void => {
    if (!diskPath) return setNote(currentEntry ? 'Only a file as it is on disk downloads, not one at a commit' : 'No file to download')
    const name = diskPath.split('/').pop()
    setNote(`Downloading ${name}…`)
    setDownloading((n) => n + 1)
    void window.kuna.media
      .download(host, diskPath)
      .then((res) => setNote('error' in res ? res.error : `Saved to Downloads as ${res.file.split('/').pop()}`))
      .finally(() => setDownloading((n) => n - 1))
  }
  const mdHtml = useMemo(() => (mdPath && mdRendered && typeof shown?.right === 'string' ? renderMarkdown(shown.right) : null), [mdPath, mdRendered, shown])

  // the pictures and diagrams of a rendered Markdown file, once it is on screen
  useEffect(() => {
    const root = mdRoot.current
    if (mdHtml == null || !mdPath || !root) return
    let live = true
    const urls: string[] = []
    const keep = (u: string[]): void => {
      if (live) urls.push(...u)
      else u.forEach((x) => URL.revokeObjectURL(x))
    }
    // shortcut: pictures come from the disk even for a file shown at an older commit
    void loadMarkdownImages(root, host, mdPath, () => live).then(keep)
    void renderDiagrams(root, () => live).then(keep)
    return () => {
      live = false
      urls.forEach((x) => URL.revokeObjectURL(x))
    }
  }, [mdHtml, mdPath, host])

  // which tab to open on: the branch's changes, else what is uncommitted, else the files
  // left on a list last time: that one, not a guess
  const chose = useRef(browse || !!folderMemo?.tab)
  useEffect(() => {
    if (chose.current || !status || (!compare && !compareError)) return
    chose.current = true
    if (!changeEntries.length) setTab(localCount ? 'local' : 'files')
  }, [status, compare, compareError, changeEntries.length, localCount])

  useEffect(() => {
    listRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' })
  }, [current?.id, tab])

  // ------------------------------------------------------- the file shown --

  const entryKey = currentEntry ? `${currentEntry.id}\0${JSON.stringify(currentEntry.left)}\0${JSON.stringify(currentEntry.right)}\0${tick}` : ''
  useEffect(() => {
    const e = currentEntry
    if (!e) {
      setShown(null)
      return
    }
    let live = true
    const sides = e.mode === 'file' ? [e.right] : [e.left, e.right]
    const ck = (s: GitSide): string => (s.kind === 'rev' ? `G${s.rev}:${s.path}` : s.kind === 'index' ? `I${s.path}` : s.kind === 'worktree' ? `W${s.path}` : '')
    // a short wait, so holding ↓ does not read every file on the way
    const t = setTimeout(async () => {
      setShown((s) => (s?.key === `${e.anchor}|${e.id}` ? s : { key: `${e.anchor}|${e.id}`, anchor: e.anchor, context: e.context, path: e.path, oldPath: e.oldPath, mode: e.mode, loading: true }))
      // read before a refresh or in another repository: neither kept nor shown (the view reads again)
      const gen = cacheGen.current
      // the Folder tab: the file itself, git or not
      if (e.abs && !blobCache.current.has(`A${e.abs}`)) {
        const res = await window.kuna.git.readFile(host, e.abs)
        if ('error' in res) {
          if (live) setShown({ key: `${e.anchor}|${e.id}`, anchor: e.anchor, context: e.context, path: e.path, mode: e.mode, error: res.error })
          return
        }
        if (gen !== cacheGen.current) return
        blobCache.current.set(`A${e.abs}`, res)
      }
      const missing = sides.filter((s) => s.kind !== 'empty' && !blobCache.current.has(ck(s)))
      if (missing.length) {
        const res = await window.kuna.git.read(host, root, missing)
        if ('error' in res) {
          if (live) setShown({ key: `${e.anchor}|${e.id}`, anchor: e.anchor, context: e.context, path: e.path, mode: e.mode, error: res.error })
          return
        }
        if (gen !== cacheGen.current) return
        // kept even when the user has moved on: going back is then instant
        missing.forEach((s, i) => blobCache.current.set(ck(s), res[i]))
      }
      // the newest last, so the cache drops what was looked at longest ago, never this file
      touchCache(blobCache.current, e.abs ? [`A${e.abs}`] : sides.filter((s) => s.kind !== 'empty').map(ck), CACHE_BYTES, 400)
      if (!live) return
      const blob = (s: GitSide): GitBlob | undefined => (s.kind === 'empty' ? { size: 0, missing: true } : blobCache.current.get(ck(s)))
      const old = urls.current
      urls.current = []
      const l = e.mode === 'diff' ? decode(blob(e.left), e.oldPath ?? e.path, urls.current) : {}
      const r = decode(e.abs ? blobCache.current.get(`A${e.abs}`) : blob(e.right), e.path, urls.current)
      old.forEach((u) => URL.revokeObjectURL(u))
      const image = 'image' in l || 'image' in r
      setShown({
        key: `${e.anchor}|${e.id}`, anchor: e.anchor, context: e.context,
        path: e.path,
        oldPath: e.oldPath,
        mode: e.mode,
        left: l.text ?? (e.mode === 'diff' && !image ? null : undefined),
        right: r.text ?? null,
        leftImage: image && e.mode === 'diff' ? (l.image ?? null) : undefined,
        rightImage: image ? (r.image ?? null) : undefined,
        leftSize: l.size,
        rightSize: r.size,
        binary: l.binary || r.binary,
        tooBig: l.tooBig || r.tooBig
      })
    }, 60)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryKey, host, root])

  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), [])

  // ------------------------------------------------------------- actions --

  const move = (delta: number): void => {
    if (!selectable.length) return
    const i = Math.max(0, selectable.findIndex((r) => r.id === current?.id))
    const next = selectable[Math.min(selectable.length - 1, Math.max(0, i + delta))]
    setCursor((c) => ({ ...c, [tab]: next.id }))
  }

  const toggleDir = (path: string, open?: boolean): void => {
    if (tab === 'changes')
      setClosedDirs((s) => {
        const n = new Set(s)
        if (open ?? n.has(path)) n.delete(path)
        else n.add(path)
        return n
      })
    else
      (tab === 'folder' ? setOpenFolder : setOpenDirs)((s) => {
        const n = new Set(s)
        if (open ?? !n.has(path)) n.add(path)
        else n.delete(path)
        return n
      })
  }

  /** the lists there are: without a repository, only the folder */
  const tabs: Tab[] = dir ? TABS : ['folder']
  const stepTab = (back: boolean): void => {
    const i = Math.max(0, tabs.indexOf(tab))
    pickTab(tabs[(i + (back ? tabs.length - 1 : 1)) % tabs.length])
  }

  const pickTab = (t: Tab): void => {
    setTab(t)
    setFilter('')
  }

  const viewCommit = (c: GitCommit): void => {
    setCommit(c)
    setTab('changes')
    setCursor((x) => ({ ...x, changes: undefined }))
  }

  const activate = (r: Row | undefined): void => {
    if (!r) return
    if (r.type === 'dir') toggleDir(r.path)
    else if (r.type === 'up') set({ overlay: { kind: 'review', host, dir: r.path, key: agentKey, browse: true } })
    else if (r.type === 'commit') viewCommit(r.commit)
    else if (r.type === 'file') pane.current?.focus()
  }

  const pickRef = (which: 'base' | 'head', value: string | null): void => {
    setPicker(null)
    setCommit(null)
    if (which === 'base' && value) {
      setBase(value)
      if (info) updateSettings({ reviewBase: { ...(get().settings.reviewBase ?? {}), [`${host}:${info.root}`]: value } })
    } else if (which === 'head') setHead(value)
    setTab('changes')
    setCursor((x) => ({ ...x, changes: undefined }))
    setTimeout(() => listRef.current?.focus(), 0)
  }

  const pickRepo = (path: string | null): void => {
    setPicker(null)
    setTimeout(() => listRef.current?.focus(), 0)
    if (!path) return
    setRepo(path)
    updateSettings({ reviewRepo: { ...(get().settings.reviewRepo ?? {}), [repoKey]: path } })
  }

  /** to a comment's file, in the list of the diff it was written on */
  const toComment = (c: { path: string; anchor: string; context: string }): void => {
    const t: Tab = c.anchor.startsWith('l:') ? 'local' : c.anchor.startsWith('f:') ? 'files' : c.anchor.startsWith('dir:') ? 'folder' : 'changes'
    const id = t === 'changes' ? `c:${c.path}` : t === 'files' ? `f:${c.path}` : t === 'folder' ? `F:${c.path}` : `${c.anchor}:${c.path}`
    setTab(t)
    setFilter('')
    setCursor((x) => ({ ...x, [t]: id }))
    if (t === 'changes' && changeEntries[0]?.anchor !== c.anchor) setNote(`That comment is on ${c.context}`)
  }

  const saveDraft = (): void => {
    if (!draft) return
    const text = pane.current?.draftText().trim() ?? ''
    if (text) {
      if (draft.id) setComments(comments.map((c) => (c.id === draft.id ? { ...c, text } : c)))
      else {
        const { path, side, start, end, code, anchor, context } = draft
        setComments([...comments, { id: Math.random().toString(36).slice(2, 10), path, side, start, end, code, anchor, context, text }])
      }
    }
    setDraft(null)
    setTimeout(() => pane.current?.focus(), 0)
  }

  /** Into the agent's input box, out of tmux's scroll mode first. */
  const toAgent = (write: () => void): void => {
    if (!agentKey) return
    const e = terminalEntry(agentKey)
    if (!e?.ptyId) return
    e.term.focus()
    const leaving = leaveScroll(agentKey)
    if (leaving) void leaving.then(write)
    else write()
  }

  const sendReview = (): void => {
    if (!comments.length) {
      setNote('No comments yet: C on a line in the diff (or a click in its gutter) adds one.')
      return
    }
    const text = reviewMessage(comments)
    const e = agentKey ? terminalEntry(agentKey) : undefined
    if (!agentKey || !e?.ptyId) {
      window.kuna.copyText(text)
      setNote(agentKey ? 'The agent is not attached yet, so the review is on the clipboard.' : 'No agent here: the review is on the clipboard.')
      return
    }
    const n = comments.length
    toAgent(() => {
      e.term.paste(text)
      // Enter on its own, so Claude Code takes it as a key press and not as part of the paste
      setTimeout(() => {
        writeToAgent(agentKey, '\r')
        e.typed = 0
        setTyped(0)
      }, 200)
    })
    setComments([])
    setNote(`Sent ${n} comment${n === 1 ? '' : 's'} to the agent.`)
  }

  const enter = (key: string, shift: boolean): void => {
    if (shift) {
      writeToAgent(key, '\x1b\r')
      return
    }
    writeToAgent(key, '\r')
    const e = terminalEntry(key)
    if (e) e.typed = 0
    setTyped(0)
  }

  const focusList = (): void => {
    agentKey && terminalEntry(agentKey)?.term.blur()
    listRef.current?.focus()
  }

  /** Esc twice within half a second: true on the second */
  const doubleEsc = (): boolean => {
    const now = Date.now()
    if (now - escAt.current < 500) {
      escAt.current = 0
      setEscHint(false)
      return true
    }
    escAt.current = now
    setEscHint(true)
    setTimeout(() => setEscHint(false), 520)
    return false
  }

  /** ⌘ keys of the view, wherever the keyboard is */
  const viewKey = (ev: KeyboardEvent): boolean => {
    if (!ev.metaKey || ev.ctrlKey) return false
    const k = ev.key.toLowerCase()
    if (k === 'enter') {
      sendReview()
      return true
    }
    if (k === 'u' && mdPath) {
      setMdRendered((r) => !r)
      return true
    }
    if (k === 's' && !ev.shiftKey) {
      download()
      return true
    }
    // nothing to compare while browsing files
    if (browse && (k === 'b' || k === 'o' || k === 'u')) return true
    if (k === 'b') {
      if (!dir) {
        setNote(`No git repository in ${folder}: nothing to compare`)
        return true
      }
      // the pickers are in the branch's header: a commit shown on its own makes way
      setCommit(null)
      setPicker(ev.shiftKey ? 'head' : 'base')
      return true
    }
    if (k === 'o') {
      if ((repos?.length ?? 0) > 1) setPicker('repo')
      else setNote(`The only repository in ${folder}`)
      return true
    }
    if (k === 'r' && !ev.shiftKey) {
      refreshAll()
      return true
    }
    if (k === 'u') {
      updateSettings({ reviewInline: sideBySide })
      return true
    }
    if (k === 'p') {
      filterRef.current?.focus()
      filterRef.current?.select()
      return true
    }
    if (k === 'j') {
      const e = agentKey ? terminalEntry(agentKey) : undefined
      // a stopped session first comes back here (Enter is the file list's)
      if (agentKey && agent && !live) setLive(true)
      else if (e && e.el.contains(document.activeElement)) focusList()
      else if (e?.ptyId) e.term.focus()
      return true
    }
    if (/^[1-5]$/.test(k)) {
      const t = TABS[Number(k) - 1]
      if (tabs.includes(t)) pickTab(t)
      focusList()
      return true
    }
    if (k === 'w' && !ev.shiftKey) {
      closeOverlay()
      return true
    }
    if (k === '.' && agentKey) {
      sendEsc(agentKey)
      setNote('Sent Esc to the agent')
      return true
    }
    if (k === 'c' && ev.shiftKey) {
      if (comments.length) {
        window.kuna.copyText(reviewMessage(comments))
        setNote('Copied the review')
      }
      return true
    }
    return false
  }

  useOverlayKeys((ev) => {
    const el = document.activeElement as HTMLElement | null
    // the branch list: its input takes the keys, Esc closes it
    if (picker) {
      if (ev.key === 'Escape') {
        setPicker(null)
        setTimeout(focusList, 0)
        return true
      }
      return 'pass'
    }
    // writing a comment
    if (el?.closest('.rv-draft')) {
      if (ev.key === 'Enter' && ev.metaKey) {
        saveDraft()
        return true
      }
      if (ev.key === 'Escape') {
        if (!pane.current?.draftText().trim() || doubleEsc()) {
          setDraft(null)
          setTimeout(() => pane.current?.focus(), 0)
        }
        return true
      }
      return 'pass'
    }
    // the filter box
    if (el === filterRef.current) {
      if (ev.key === 'Escape') {
        setFilter('')
        focusList()
        return true
      }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        move(ev.key === 'ArrowDown' ? 1 : -1)
        return true
      }
      if (ev.key === 'Enter') {
        focusList()
        activate(current)
        return true
      }
      return viewKey(ev) || 'pass'
    }
    // the agent's terminal
    const term = agentKey ? terminalEntry(agentKey) : undefined
    if (agentKey && term && term.el.contains(el)) {
      if (viewKey(ev)) return true
      if (ev.metaKey && ev.key.toLowerCase() === 'c') return copyTerminalSelection(agentKey) || 'pass'
      if (term.ptyId && panelOnScreen(agentKey)) {
        if (ev.key === 'Escape') {
          sendEsc(agentKey)
          return true
        }
        return 'pass'
      }
      if (ev.key === 'Escape') {
        if (term.typed > 0) {
          if (doubleEsc()) {
            discardTyped(term)
            setTyped(0)
          }
        } else focusList()
        return true
      }
      if (term.ptyId && typeToAgent(agentKey, ev, enter)) return true
      return 'pass'
    }
    // the diff
    if (pane.current?.hasFocus()) {
      // Monaco's own boxes (find, go to line) are typed into, and their Esc closes them
      if (el?.closest('.find-widget, .quick-input-widget') || (el?.matches('input, textarea') && !el.closest('.rv-zone'))) return viewKey(ev) || 'pass'
      if (viewKey(ev)) return true
      const plain = !ev.metaKey && !ev.ctrlKey && !ev.altKey
      if (ev.key === 'Escape') {
        if (pane.current.findOpen()) return 'pass'
        focusList()
        return true
      }
      if (ev.key === 'Tab' && !ev.metaKey && !ev.altKey && !ev.ctrlKey) {
        // nothing to indent in a review: the next list, as in the file list
        stepTab(ev.shiftKey)
        focusList()
        return true
      }
      if (plain && (ev.key === 'c' || ev.key === 'C')) {
        pane.current.commentHere()
        return true
      }
      if ((plain && ev.key === 'n') || (ev.key === 'F7' && !ev.shiftKey)) {
        pane.current.nextChange(1)
        return true
      }
      if ((plain && (ev.key === 'p' || ev.key === 'N')) || (ev.key === 'F7' && ev.shiftKey)) {
        pane.current.nextChange(-1)
        return true
      }
      // a read-only editor: letters do nothing there
      if (isPrintable(ev)) return true
      return 'pass'
    }
    // a rendered Markdown page: ⌘C, ⌘A and the arrows do what they do on any page
    if (el && mdRoot.current?.contains(el)) {
      if (viewKey(ev)) return true
      if (ev.key === 'Escape') {
        focusList()
        return true
      }
      return 'pass'
    }
    // the file list
    if (viewKey(ev)) return true
    if (ev.metaKey && ev.key.toLowerCase() === 'c' && currentEntry) {
      window.kuna.copyText(currentEntry.path)
      setNote(`Copied ${currentEntry.path}`)
      return true
    }
    switch (ev.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        move(ev.key === 'ArrowDown' ? 1 : -1)
        return true
      case 'PageDown':
      case 'PageUp':
        move(ev.key === 'PageDown' ? 15 : -15)
        return true
      case 'ArrowRight':
        if (current?.type === 'dir' && !current.open) toggleDir(current.path, true)
        else if (current?.type === 'dir') move(1)
        else if (current?.type === 'file') pane.current?.focus()
        return true
      case 'ArrowLeft':
        if (current?.type === 'dir' && current.open) toggleDir(current.path, false)
        else if (current && current.type !== 'commit') {
          // up to the folder it is in
          const i = rows.findIndex((r) => r.id === current.id)
          const depth = current.type === 'dir' || current.type === 'file' ? current.depth : 0
          for (let j = i - 1; j >= 0; j--) {
            const r = rows[j]
            if (r.type === 'dir' && r.depth < depth) {
              setCursor((c) => ({ ...c, [tab]: r.id }))
              break
            }
          }
        }
        return true
      case 'Enter':
      case ' ':
        activate(current)
        return true
      case 'Tab': {
        stepTab(ev.shiftKey)
        return true
      }
      case 'Escape':
        if (commit) {
          setCommit(null)
          return true
        }
        // a comment half written, its box on this file or another: back to it, not away from it (Esc Esc leaves it)
        if (draft?.text?.trim() && !doubleEsc()) {
          if (pane.current?.draftText()) pane.current.focusDraft()
          else toComment(draft)
          setNote('Finish the comment (⌘↵) or discard it (Esc Esc) first')
          return true
        }
        return false // closes the view
    }
    // typing goes to the agent, as in the plot viewer
    if (agentKey && term?.ptyId && (isPrintable(ev) || ev.key === 'Backspace')) {
      const k = ev.key
      toAgent(() => {
        writeToAgent(agentKey, k === 'Backspace' ? '\x7f' : k)
        term.typed = k === 'Backspace' ? Math.max(0, term.typed - 1) : term.typed + 1
        setTyped(term.typed)
      })
      return true
    }
    return true
  })

  // focus starts on the file list
  useEffect(() => {
    const t = setTimeout(() => listRef.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [])

  // ------------------------------------------------------------ resizing --

  const drag = (e: React.PointerEvent<HTMLDivElement>, set: (x: number) => void): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      /* synthetic events have no pointer to capture */
    }
    document.body.classList.add('resizing')
    let frame = 0
    const moveP = (ev: PointerEvent): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => set(ev.clientX))
    }
    const up = (): void => {
      el.removeEventListener('pointermove', moveP)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      document.body.classList.remove('resizing')
    }
    el.addEventListener('pointermove', moveP)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
  const listW = Math.max(MIN_LIST, Math.min(settings.reviewListWidth ?? 380, window.innerWidth * 0.4))
  const chatW = agentKey ? Math.max(MIN_CHAT, Math.min(settings.reviewChatWidth ?? chatDefault(), window.innerWidth * 0.55)) : 0

  // ------------------------------------------------------------- drawing --

  const options = useMemo<{ base: RefOption[]; head: RefOption[] }>(
    () => (info ? { base: refOptions(info, false), head: refOptions(info, true) } : { base: [], head: [] }),
    [info]
  )
  const totals = changeEntries.reduce((t, e) => ({ a: t.a + (e.added ?? 0), r: t.r + (e.removed ?? 0) }), { a: 0, r: 0 })
  const repoName = root.split('/').filter(Boolean).pop() ?? root
  const headLabel = head === null ? 'Working tree' : (head ?? '…')
  const counts: Record<Tab, number | null> = {
    changes: compare ? changeEntries.length : null,
    local: status ? localCount : null,
    files: files ? files.length : null,
    commits: compare ? compare.commits.length : null,
    folder: null
  }
  const tabName: Record<Tab, string> = { changes: 'Changes', local: 'Uncommitted', files: 'Files', commits: 'Commits', folder: 'Folder' }
  const tabTitle: Record<Tab, string> = {
    changes: "the branch's changes against its base",
    local: 'staged, unstaged and untracked',
    files: "every file in the repository, at the branch's head",
    commits: 'the commits in the comparison',
    folder: `everything in ${folder}, git or not`
  }
  const commentCount = (e: Entry): number => comments.filter((c) => c.path === e.path && c.anchor === e.anchor).length
  const hint = escHint
    ? 'Esc again discards it'
    : typed
      ? 'Enter sends to the agent · Esc Esc takes it back'
      : draft
        ? '⌘↵ add the comment · Esc Esc discard'
        : browse
          ? `↑↓ files · → ← open, close a folder · Enter into the file · ⌘F find in it · ⌘P go to file · C comment${mdPath ? ` · ⌘U ${mdRendered ? 'source' : 'rendered'}` : ''}${diskPath ? ' · ⌘S download' : ''}${comments.length ? ` · ⌘↵ send (${comments.length})` : ''} · Esc close`
          : `↑↓ files · → into the diff · C comment · N next change · ⌘↵ send review${comments.length ? ` (${comments.length})` : ''} · ⌘B base · ⌘P find · ⌘U ${mdPath ? (mdRendered ? 'source' : 'rendered') : sideBySide ? 'inline' : 'side by side'} · Esc close`

  return (
    <div className="media-overlay rv" style={{ '--rv-list': `${listW}px`, '--side-w': `${chatW}px` } as React.CSSProperties}>
      <header className="media-head rv-head">
        <span className="rv-title">{browse ? 'Files' : 'Review'}</span>
        {repos && repos.length > 1 ? (
          <span className="rv-ref-wrap rv-refs">
            <button className="rv-ref rv-repo" title={`${root}\nAnother repository in ${folder} (⌘O)`} onMouseDown={(e) => e.preventDefault()} onClick={() => setPicker(picker === 'repo' ? null : 'repo')}>
              {dir ? repoLabel(dir, folder) : '…'} <span className="dim">· {repos.length} repos ▾</span>
            </button>
            {picker === 'repo' && (
              <RefPicker
                title={`Repositories in ${folder.split('/').filter(Boolean).pop() ?? folder}`}
                placeholder="Filter repositories"
                typed={false}
                options={repos.map((r) => ({
                  value: r.path,
                  label: repoLabel(r.path, folder),
                  detail: [r.branch ?? (r.head ? `detached at ${r.head}` : 'no commits yet'), r.path === folder ? 'the folder itself' : ''].filter(Boolean).join(' · '),
                  kind: 'repo',
                  time: r.active || undefined
                }))}
                current={dir}
                onPick={pickRepo}
                onClose={() => setPicker(null)}
              />
            )}
          </span>
        ) : (
          <span className="media-name" title={dir ? root : folder}>
            {dir ? repoName : folderName}
          </span>
        )}
        {host !== 'local' && <span className="media-meta">on {host}</span>}
        {browse ? (
          <span className="media-meta">{folder}</span>
        ) : !dir ? (
          <span className="media-meta">{repos ? 'no git repository here: the folder as it is' : 'looking for repositories…'}</span>
        ) : commit ? (
          <span className="rv-refs">
            <span className="rv-ref static">commit {commit.short}</span>
            <span className="rv-commit-subject">{commit.subject}</span>
            <button className="rv-ref" onClick={() => setCommit(null)} title="Back to the whole branch (Esc)">
              ← all of {headLabel}
            </button>
          </span>
        ) : (
          <span className="rv-refs">
            <span className="rv-ref-wrap">
              <button className="rv-ref" title="Compare with… (⌘B)" onMouseDown={(e) => e.preventDefault()} onClick={() => setPicker(picker === 'base' ? null : 'base')}>
                <span className="dim">base</span> {base ?? '…'} ▾
              </button>
              {picker === 'base' && (
                <RefPicker title="Compare with (base)" options={options.base} current={base} onPick={(v) => pickRef('base', v)} onClose={() => setPicker(null)} />
              )}
            </span>
            <span className="rv-arrow">←</span>
            <span className="rv-ref-wrap">
              <button className="rv-ref" title="The changes of… (⇧⌘B)" onMouseDown={(e) => e.preventDefault()} onClick={() => setPicker(picker === 'head' ? null : 'head')}>
                <span className="dim">changes in</span> {headLabel} ▾
              </button>
              {picker === 'head' && (
                <RefPicker title="Changes in (head)" options={options.head} current={head} onPick={(v) => pickRef('head', v)} onClose={() => setPicker(null)} />
              )}
            </span>
          </span>
        )}
        {compare && (
          <span className="media-meta">
            {changeEntries.length} file{changeEntries.length === 1 ? '' : 's'} <span className="rv-add">+{totals.a}</span> <span className="rv-del">−{totals.r}</span>
            {compare.commits.length ? ` · ${compare.commits.length} commit${compare.commits.length === 1 ? '' : 's'}` : ''}
          </span>
        )}
        <span className="ph-spacer" />
        {note ? <span className="media-note">{note}</span> : <span className="media-keys">{hint}</span>}
        <button
          className={`media-save rv-refresh ${reading || comparing ? 'busy' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={refreshAll}
          title={`Read the repository and the folder again (⌘R). It also does when the agent changes something, and when Kuna comes back to the front.${readAt ? `\nLast read ${new Date(readAt).toLocaleTimeString()}` : ''}`}
        >
          <span className="rv-refresh-icon">↻</span> {reading || comparing ? 'Reading…' : 'Refresh'}
        </button>
        {!browse && (
          <button className="media-save" onMouseDown={(e) => e.preventDefault()} onClick={() => updateSettings({ reviewInline: sideBySide })} title="Side by side or inline (⌘U)">
            {sideBySide ? 'Inline' : 'Side by side'}
          </button>
        )}
        {(!browse || comments.length > 0) && (
          <button
            className={`media-save ${comments.length ? 'rv-send' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={sendReview}
            title={agentKey ? 'Send the comments to the agent as one message (⌘↵)' : 'Copy the comments as one message (⌘↵)'}
          >
            {agentKey ? 'Send review' : 'Copy review'}
            {comments.length ? ` (${comments.length})` : ''}
          </button>
        )}
      </header>
      <div className="media-body">
        <aside className="rv-side">
          {!browse && (
            <nav className="rv-tabs">
              {tabs.map((t) => (
                <button key={t} className={t === tab ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => pickTab(t)} title={`${tabTitle[t]} (⌘${TABS.indexOf(t) + 1})`}>
                  {tabName[t]}
                  {counts[t] !== null && <span className="rv-count">{counts[t]}</span>}
                </button>
              ))}
            </nav>
          )}
          <input
            ref={filterRef}
            className="rv-filter"
            value={filter}
            placeholder={tab === 'commits' ? 'Filter commits (⌘P)' : 'Go to file (⌘P)'}
            spellCheck={false}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="rv-list" ref={listRef} tabIndex={0}>
            {error && tab !== 'folder' && <div className="rv-empty">{error}</div>}
            {!error && tab === 'changes' && compareError && <div className="rv-empty">{compareError}</div>}
            {(!error || tab === 'folder') && !rows.length && !(tab === 'changes' && compareError) && (
              <div className="rv-empty">
                {(tab === 'changes' && !compare) || (tab === 'local' && !status) || (tab === 'files' && !files) || (tab === 'commits' && !compare)
                  ? 'Reading…'
                  : q
                    ? 'Nothing matches.'
                    : tab === 'changes'
                      ? `No changes: ${headLabel} has nothing that ${base} doesn't.`
                      : tab === 'local'
                        ? 'Nothing uncommitted.'
                        : tab === 'commits'
                          ? `No commits on ${headLabel} that ${base} doesn't have.`
                          : 'No files.'}
              </div>
            )}
            {rows.map((r) => {
              const on = r.id === current?.id
              if (r.type === 'note')
                return (
                  <div key={r.id} className="rv-note" style={{ paddingLeft: 26 + r.depth * 12 }}>
                    {r.text}
                  </div>
                )
              if (r.type === 'group')
                return (
                  <div key={r.id} className="rv-group">
                    {r.label} <span className="rv-count">{r.count}</span>
                  </div>
                )
              if (r.type === 'commit')
                return (
                  <button
                    key={r.id}
                    className={`rv-row rv-commit ${on ? 'on' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setCursor((c) => ({ ...c, commits: r.id }))
                      viewCommit(r.commit)
                    }}
                    title={`${r.commit.sha}\n${r.commit.author}`}
                  >
                    <span className="rv-sha">{r.commit.short}</span>
                    <span className="rv-name">{r.commit.subject}</span>
                    <span className="rv-age">{ago(r.commit.time)}</span>
                  </button>
                )
              if (r.type === 'up')
                return (
                  <button
                    key={r.id}
                    className={`rv-row rv-dir ${on ? 'on' : ''}`}
                    style={{ paddingLeft: 8 }}
                    title={r.path}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => activate(r)}
                  >
                    <span className="rv-twist" />
                    <FileIcon look={look} path=".." folder />
                    <span className="rv-name">../</span>
                  </button>
                )
              const pad = { paddingLeft: 8 + r.depth * 12 }
              if (r.type === 'dir')
                return (
                  <button
                    key={r.id}
                    className={`rv-row rv-dir ${on ? 'on' : ''}`}
                    style={pad}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setCursor((c) => ({ ...c, [tab]: r.id }))
                      toggleDir(r.path)
                      listRef.current?.focus()
                    }}
                  >
                    <span className="rv-twist">{r.open ? '▾' : '▸'}</span>
                    <FileIcon look={look} path={r.path} folder open={r.open} />
                    <span className="rv-name">{r.name}</span>
                  </button>
                )
              const e = r.entry
              const kind = e.kind === 'file' ? (e.abs ? undefined : changedKind.get(e.path)) : e.kind
              const n = commentCount(e)
              return (
                <button
                  key={r.id}
                  className={`rv-row rv-file ${on ? 'on' : ''} ${kind ? `k-${kind === '?' ? 'u' : kind}` : ''}`}
                  style={pad}
                  title={e.oldPath ? `${e.oldPath} → ${e.path}` : e.path}
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={() => {
                    setCursor((c) => ({ ...c, [tab]: r.id }))
                    listRef.current?.focus()
                  }}
                  onDoubleClick={() => pane.current?.focus()}
                >
                  {r.depth > 0 || tab !== 'local' ? <span className="rv-twist" /> : null}
                  <FileIcon look={look} path={e.path} />
                  <span className={`rv-name ${e.kind === 'D' ? 'gone' : ''}`}>{r.name}</span>
                  {r.dir ? <span className="rv-dir-name">{r.dir}</span> : <span className="ph-spacer" />}
                  {n > 0 && <span className="rv-ccount" title={`${n} comment${n === 1 ? '' : 's'}`}>💬{n}</span>}
                  {e.added !== undefined && (e.added || e.removed) ? (
                    <span className="rv-stat">
                      <span className="rv-add">+{e.added}</span> <span className="rv-del">−{e.removed}</span>
                    </span>
                  ) : null}
                  {kind && (
                    <span className="rv-kind" title={KIND_LABEL[kind]}>
                      {kind === '?' ? 'U' : kind}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          {comments.length > 0 && (
            <div className="rv-review">
              <div className="rv-review-head">
                Review · {comments.length} comment{comments.length === 1 ? '' : 's'}
                <span className="ph-spacer" />
                <button onMouseDown={(e) => e.preventDefault()} onClick={sendReview}>
                  {agentKey ? 'Send ⌘↵' : 'Copy ⌘↵'}
                </button>
              </div>
              {comments.map((c) => (
                <button
                  key={c.id}
                  className="rv-review-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => toComment(c)}
                >
                  <span className="rv-review-where">
                    {c.path.split('/').pop()}:{c.start === c.end ? c.start : `${c.start}–${c.end}`}
                  </span>
                  <span className="rv-review-text">{c.text}</span>
                </button>
              ))}
            </div>
          )}
        </aside>
        <div
          className="media-split"
          onPointerDown={(e) => drag(e, (x) => updateSettings({ reviewListWidth: Math.round(Math.max(MIN_LIST, Math.min(x, window.innerWidth * 0.4))) }))}
          onDoubleClick={() => updateSettings({ reviewListWidth: undefined })}
          title="Drag to resize · double-click to reset"
        />
        <section className={`rv-main ${mdHtml != null ? 'md-rendered' : ''}`}>
          {shown && (
            <div className="rv-file-head">
              <FileIcon look={look} path={shown.path} />
              <span className="rv-file-path">
                {shown.oldPath && shown.oldPath !== shown.path ? (
                  <>
                    <span className="dim">{shown.oldPath} → </span>
                    {shown.path}
                  </>
                ) : (
                  shown.path
                )}
              </span>
              {currentEntry && currentEntry.kind !== 'file' && <span className={`rv-kind-word k-${currentEntry.kind === '?' ? 'u' : currentEntry.kind}`}>{KIND_LABEL[currentEntry.kind]}</span>}
              {currentEntry?.mode === 'diff' && (
                <span className="dim rv-sides">
                  {sideLabel(currentEntry.left, compare)} → {sideLabel(currentEntry.right, compare)}
                </span>
              )}
              <span className="ph-spacer" />
              {shown.loading && <span className="dim">loading…</span>}
              {diskPath && (
                <button className={`media-save ${downloading ? 'busy' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={download} title="Save a copy in your Downloads folder, any size (⌘S)">
                  {downloading ? 'Downloading…' : 'Download'}
                </button>
              )}
              {mdPath && (
                <button className="media-save" onMouseDown={(e) => e.preventDefault()} onClick={() => setMdRendered((r) => !r)} title="Switch between the Markdown source and the rendered page (⌘U)">
                  {mdRendered ? 'Source' : 'Rendered'}
                </button>
              )}
            </div>
          )}
          {env && look ? (
            <DiffPane
              env={env}
              look={look}
              shown={shown}
              sideBySide={sideBySide}
              comments={comments}
              draft={draft}
              setDraft={setDraft}
              onSave={saveDraft}
              onRemove={(id) => setComments(comments.filter((c) => c.id !== id))}
              api={pane}
              scope={store}
            />
          ) : (
            <div className="rv-msg">{envError ?? 'Loading the editor…'}</div>
          )}
          {mdHtml != null && (
            <div className="rv-md">
              <article className="md media-md" ref={mdRoot} tabIndex={-1} dangerouslySetInnerHTML={{ __html: mdHtml }} />
            </div>
          )}
        </section>
        {agentKey && (
          <>
            <div
              className="media-split"
              onPointerDown={(e) => drag(e, (x) => updateSettings({ reviewChatWidth: Math.round(Math.max(MIN_CHAT, Math.min(window.innerWidth - x, window.innerWidth * 0.55))) }))}
              onDoubleClick={() => updateSettings({ reviewChatWidth: undefined })}
              title="Drag to resize · double-click to reset"
            />
            <aside className="media-side rv-chat">
              <AgentChat
                agentKey={agentKey}
                live={live}
                autoFocus={false}
                onTyped={setTyped}
                wake="⌘J"
                hint={escHint ? 'Esc again takes it back' : typed ? 'Enter sends · Esc Esc takes it back' : 'typing to the agent · Enter sends · Esc back to the files'}
              />
            </aside>
          </>
        )}
      </div>
    </div>
  )
}

/** "main", "index", "disk", "abc1234" */
function sideLabel(s: GitSide, c: GitCompare | null): string {
  if (s.kind === 'empty') return '∅'
  if (s.kind === 'index') return 'staged'
  if (s.kind === 'worktree') return 'on disk'
  const short = (name: string): string => name.replace(/\b[0-9a-f]{40}\b/g, (sha) => sha.slice(0, 7))
  const sha = s.rev.slice(0, 7)
  if (c && s.rev === c.mergeBase) return /^[0-9a-f]{40}/.test(c.base) ? short(c.base) : `${c.base} (${sha})`
  if (c && s.rev === c.tip) return c.head && /^[0-9a-f]{40}$/.test(c.head) ? sha : `${c.head ?? 'HEAD'} (${sha})`
  return short(s.rev)
}
