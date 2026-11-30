import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { describeActivity, shortActivity } from '@shared/activity'
import { baseModelId, contextInfo, contextLength, contextLevel, contextWindowSize, modelFlag, shortModel, shortTokens } from '@shared/context'
import { ChatLog, foldTools, toolsSummary, type ChatItem } from '@shared/chat'
import { compactBlocker, enterWatch, hasInputBox, screenPanel, screenState, slashTyped } from '@shared/input'
import { Scrollback } from '@shared/scrollback'
import { slashFromFiles, slashMatches } from '@shared/slash'
import { parseJsonc } from '@shared/jsonc'
import { diffLines, foldUnchanged, splitLines, type DiffRow } from '@shared/linediff'
import { cleanTypedPath, parentDir, pastePath } from '@shared/paths'
import { emptyPhoneState, hostKeyVerdict, knownHostsName, makeExport, mergeImport, parseExport, parseJumpSpec, parseKnownHosts, parseSshG, type PhoneState } from '@shared/phone'
import { gridRows, neighbor } from '@shared/layout'
import { linkFiles, markdownBlocks } from '@shared/mdblocks'
import { extractMediaPaths, figureClass, fileGroups, linksIn, mediaGroup, mediaKind, mediaPlace, normalizePosix, pageFile, resolveAgainst, viewerOrder } from '@shared/media'
import { parseSshConfig } from '@shared/sshConfig'
import { applyPatch, diffShared, mergePatch } from '@shared/sync'
import { hasMath, splitMath, texToText } from '@shared/tex'
import { TranscriptParser } from '@shared/transcript'
import { isAgentId, isHostId, isTmuxKeys, splitAgentKey } from '@shared/validate'
import { deriveStatus, frameToAgents, onLocalClock, parseFrame, parseRateLimits, titleOf } from '@shared/watch'
import { cascade, placeOnScreen, stepWindow, windowOrder } from '@shared/windows'
import type { Project, SharedState } from '@shared/types'
import {
  buildTree,
  comparePaths,
  defaultBase,
  isSha,
  looksBinary,
  parseBlobs,
  parseCompare,
  parseDirListing,
  parseInfo,
  parseRepos,
  repoLabel,
  parseStatus,
  reviewMessage,
  specOf,
  touchCache,
  validRef,
  validRepoPath,
  type GitInfo,
  type GitRef
} from '@shared/git'
import { customize, editorPrefs, fileIcon, folderIcon, languageOf, type IconTheme, type LanguageInfo, type VscodeTheme } from '@shared/vscode'

describe('gridRows', () => {
  it('splits panes into balanced rows', () => {
    expect(gridRows(0)).toEqual([])
    expect(gridRows(1)).toEqual([1])
    expect(gridRows(2)).toEqual([2])
    // the third goes below the first two, the fourth splits the bottom row
    expect(gridRows(3)).toEqual([2, 1])
    expect(gridRows(4)).toEqual([2, 2])
    expect(gridRows(5)).toEqual([3, 2])
    expect(gridRows(6)).toEqual([3, 3])
    expect(gridRows(7)).toEqual([3, 3, 1])
    expect(gridRows(8)).toEqual([3, 3, 2])
    expect(gridRows(10)).toEqual([4, 4, 2])
  })
})

describe('neighbor', () => {
  const rows = [3, 2]
  it('moves horizontally and leaves to the sidebar', () => {
    expect(neighbor(rows, 0, 'left')).toBe('sidebar')
    expect(neighbor(rows, 0, 'right')).toBe(1)
    expect(neighbor(rows, 2, 'right')).toBeNull()
    expect(neighbor(rows, 3, 'left')).toBe('sidebar')
  })
  it('moves vertically to the pane underneath', () => {
    expect(neighbor(rows, 0, 'down')).toBe(3)
    expect(neighbor(rows, 2, 'down')).toBe(4)
    expect(neighbor(rows, 4, 'up')).toBe(2)
    expect(neighbor(rows, 3, 'up')).toBe(0)
    expect(neighbor(rows, 0, 'up')).toBeNull()
  })
})

describe('media paths', () => {
  it('finds plots and pdfs but not urls', () => {
    const text = 'Saved plots/mass.png and "/eos/user/s/out.pdf". See https://x.org/a.png, also ~/fig_1.jpeg.'
    expect(extractMediaPaths(text)).toEqual(['plots/mass.png', '/eos/user/s/out.pdf', '~/fig_1.jpeg'])
  })
  it('finds the web addresses in a line of a terminal, without what closes the sentence around them', () => {
    const line = '  Published: https://claude.ai/code/artifact/0b3d-11. (docs at http://localhost:8080/a?b=1#c), see [https://x.org/w_(a)].'
    expect(linksIn(line)).toEqual([
      { at: 13, url: 'https://claude.ai/code/artifact/0b3d-11' },
      { at: 63, url: 'http://localhost:8080/a?b=1#c' },
      { at: 100, url: 'https://x.org/w_(a)' }
    ])
    expect(linksIn('no address: ftp://x.org, file:///etc/passwd, plots/a.png')).toEqual([])
  })
  it('finds Markdown files, as the viewer renders them', () => {
    expect(extractMediaPaths('Notes are in docs/RESULTS.md and `summary.markdown`; see https://x.org/README.md.')).toEqual([
      'docs/RESULTS.md',
      'summary.markdown'
    ])
    expect(mediaKind('docs/RESULTS.md')).toBe('md')
    expect(mediaKind('a.MARKDOWN')).toBe('md')
    expect(mediaKind('notes.mdx')).toBeNull()
  })
  it('finds HTML pages (artifacts), shown live in the viewer', () => {
    expect(extractMediaPaths('The dashboard is at out/fit.html (and old.htm); https://x.org/index.html is not ours.')).toEqual([
      'out/fit.html',
      'old.htm'
    ])
    expect(mediaKind('a/B.HTML')).toBe('html')
    expect(viewerOrder([{ kind: 'image', path: 'a.png' }, { kind: 'html', path: 'p.html' }, { kind: 'pdf', path: 'f.pdf' }]).map((it) => it.path)).toEqual([
      'f.pdf',
      'a.png',
      'p.html'
    ])
  })
  it('tells slides, diagrams and plots apart', () => {
    expect(figureClass('talk/deck.pdf', { pages: 24, maker: 'LaTeX with Beamer class pdfTeX-1.40.25' })).toBe('slides')
    expect(figureClass('plots/fit.pdf', { pages: 1, maker: 'Matplotlib v3.9.0, https://matplotlib.org Matplotlib pdf backend v3.9.0' })).toBe('plot')
    expect(figureClass('plots/fit.pdf', { pages: 1, maker: 'ROOT Version 6.30/02' })).toBe('plot')
    // set by LaTeX, but a plot
    expect(figureClass('plots/fit.pdf', { pages: 1, maker: 'Matplotlib v3.9.0 Matplotlib pgf backend v3.9.0 LuaTeX-1.17' })).toBe('plot')
    expect(figureClass('figs/setup.pdf', { pages: 1, maker: 'TeX pdfTeX-1.40.25' })).toBe('diagram')
    expect(figureClass('figs/setup.pdf', { pages: 1, maker: 'graphviz version 9.0.0 cairo 1.18.0' })).toBe('diagram')
    expect(figureClass('figs/setup.pdf', { pages: 1, maker: '' })).toBe('plot')
    // the name says so, whoever drew it; images have only their name
    expect(figureClass('plots/tagger_diagram.pdf', { pages: 1, maker: 'Matplotlib pdf backend' })).toBe('diagram')
    expect(figureClass('diagrams/setup.png')).toBe('diagram')
    expect(figureClass('/w/pipeline_study/plots/mass.png')).toBe('plot')
    expect(mediaGroup('url')).toBe('url')
    expect(mediaGroup('pdf')).toBe('pdf')
    expect(mediaGroup('pdf', 'slides')).toBe('slides')
    expect(mediaGroup('svg')).toBe('plot')
    expect(mediaGroup('image', 'diagram')).toBe('diagram')
    // the list's groups: a PDF by what reading it said, an image by the PDF of the same name beside it
    const listed = [
      { path: '/w/talk.pdf', kind: 'pdf' },
      { path: '/w/figs/setup.pdf', kind: 'pdf' },
      { path: '/w/figs/setup.png', kind: 'image' },
      { path: '/w/talk.png', kind: 'image' },
      { path: '/w/unread.pdf', kind: 'pdf' },
      { path: '/w/notes.md', kind: 'md' }
    ]
    const read: Record<string, 'slides' | 'diagram'> = { '/w/talk.pdf': 'slides', '/w/figs/setup.pdf': 'diagram' }
    const groupOf = fileGroups(listed, (it) => read[it.path])
    expect(listed.map(groupOf)).toEqual(['slides', 'diagram', 'diagram', 'plot', 'pdf', 'md'])
    expect(mediaGroup('md', 'plot')).toBe('md')
    const files = [{ kind: 'pdf', path: 'fit.pdf' }, { kind: 'image', path: 'a.png' }, { kind: 'pdf', path: 'deck.pdf' }]
    expect(viewerOrder(files, (it) => mediaGroup(it.kind, it.path === 'deck.pdf' ? 'slides' : 'plot')).map((it) => it.path)).toEqual(['deck.pdf', 'fit.pdf', 'a.png'])
  })
  it('tells where a file lives', () => {
    expect(mediaPlace('/w/ana/', '/w/ana/plots/a.png')).toBe('folder')
    expect(mediaPlace('/w/ana', '/w/ana/.claude/plans/p.md')).toBe('claude')
    expect(mediaPlace('/w/ana', '/home/u/.claude/projects/x/memory/m.md')).toBe('claude')
    // a worktree below .claude is the agent's folder
    expect(mediaPlace('/w/ana/.claude/worktrees/t', '/w/ana/.claude/worktrees/t/fit.pdf')).toBe('folder')
    expect(mediaPlace('/w/ana', '/private/tmp/claude-501/s/a.png')).toBe('tmp')
    expect(mediaPlace('/w/ana', '/tmp/a.png')).toBe('tmp')
    expect(mediaPlace('/w/ana', '/w/analysis/a.png')).toBe('outside')
  })
  it('lets a page load only the web files below its folder', () => {
    expect(pageFile('/w/out', '/fit.html')).toEqual({ path: '/w/out/fit.html', mime: 'text/html; charset=utf-8' })
    expect(pageFile('~/r', '/plots/a%20b.png')).toEqual({ path: '~/r/plots/a b.png', mime: 'image/png' })
    expect(pageFile('', '/x.json')?.path).toBe('/x.json')
    for (const bad of ['/../secret.json', '/%2E%2E/a.css', '/a/..%2Fb.js', '/.env', '/.git/config.json', '/id_rsa', '/notes', '/', '/%E0%A4%A.js', '/a%00.js'])
      expect(pageFile('/w/out', bad), bad).toBeNull()
  })
  it('resolves relative paths', () => {
    expect(resolveAgainst('/work/ana/', './plots/../out/a.png')).toBe('/work/ana/out/a.png')
    expect(resolveAgainst('/work', '/abs/b.pdf')).toBe('/abs/b.pdf')
    expect(resolveAgainst('~/proj', 'c.svg')).toBe('~/proj/c.svg')
    expect(normalizePosix('a/../../b')).toBe('../b')
  })
})

describe('parseSshConfig', () => {
  it('collects concrete aliases and follows Include', () => {
    const files: Record<string, string> = {
      '/h/.ssh/config': [
        'Host *',
        '  ControlMaster auto',
        'Include conf.d/*',
        'Host cluster1 alias2',
        '  HostName login1.example.org',
        '  User alice # comment',
        '  ProxyJump bastion',
        'Host *.cern.ch',
        '  User x'
      ].join('\n'),
      '/h/.ssh/conf.d/extra': 'Host hpc\n  HostName=hpc.example.net'
    }
    const hosts = parseSshConfig({
      home: '/h',
      read: (p) => files[p] ?? null,
      glob: (p) => (p === '/h/.ssh/conf.d/*' ? ['/h/.ssh/conf.d/extra'] : [p])
    })
    expect(hosts.map((h) => h.alias)).toEqual(['hpc', 'cluster1', 'alias2'])
    expect(hosts[1]).toMatchObject({ hostName: 'login1.example.org', user: 'alice', proxyJump: 'bastion' })
    expect(hosts[0].hostName).toBe('hpc.example.net')
  })
})

describe('watch frames', () => {
  const lines = [
    'P\t1\tkuna_ab12\t0\t1700000100\t1700000000\t0\tnode\t1\t✳ Fix tests',
    'A\tab12\t1700000050\t2048\t\t/h/.claude/projects/x/s.jsonl\t1700000090\tPreToolUse\tBash\t\tauto\t',
    'M\tab12\t{"cwd":"/work","folderId":"f1","createdAt":1700000000,"prompt":"hi"}',
    'A\tzz99\t0\t0\t0\t\t\t\t\t\t\t',
    'P\t2\tkuna_q1\t0\t1700000100\t1700000000\t0\tclaude\t0\t',
    'M\tzz99\t{"cwd":"/gone","createdAt":1699990000}'
  ]
  it('builds runtime records', () => {
    const agents = frameToAgents('cluster1', parseFrame(lines, 1700000101))
    expect(agents).toHaveLength(3)
    const [gone, live, asking] = agents
    expect(asking.status).toBe('waiting')
    expect(gone.status).toBe('exited')
    expect(live).toMatchObject({
      key: 'cluster1::ab12',
      status: 'working',
      tool: 'Bash',
      cwd: '/work',
      folderId: 'f1',
      paneTitle: '✳ Fix tests',
      inCopyMode: true,
      transcriptSize: 2048,
      attnTs: 1700000050,
      permissionMode: 'auto'
    })
  })
  it('turns the host\'s times into ours, leaving "never" alone', () => {
    const [gone, live] = onLocalClock(frameToAgents('cluster1', parseFrame(lines, 1700000101)), 100)
    expect(live).toMatchObject({ attnTs: 1699999950, createdAt: 1699999900 })
    expect(gone.attnTs).toBe(0)
  })
  it('titles an agent: your name for it, the prompt\'s first line, a pane title that says something, its id', () => {
    const a = frameToAgents('cluster1', parseFrame(lines, 1700000101)).find((x) => x.id === 'ab12')!
    expect(titleOf(a, 'Mine')).toBe('Mine')
    expect(titleOf({ ...a, prompt: 'Fit it\nthen plot' })).toBe('Fit it')
    expect(titleOf({ ...a, prompt: '', paneTitle: '✳ Fix tests' })).toBe('Fix tests')
    expect(titleOf({ ...a, prompt: '', paneTitle: 'zsh' })).toBe('agent ab12')
    expect(titleOf({ ...a, prompt: '', paneTitle: 'cluster1', command: 'exec $SHELL' })).toBe('Terminal')
  })
})

describe('deriveStatus', () => {
  const base = { now: 100, alive: true, dead: false, busy: false, createdAt: 0, activityTs: 0 }
  it('maps hook events', () => {
    expect(deriveStatus({ ...base, event: 'PermissionRequest' })).toBe('waiting')
    expect(deriveStatus({ ...base, event: 'Notification', notificationType: 'permission_prompt' })).toBe('waiting')
    expect(deriveStatus({ ...base, event: 'Notification', notificationType: 'idle_prompt' })).toBe('idle')
    expect(deriveStatus({ ...base, event: 'Stop' })).toBe('idle')
    expect(deriveStatus({ ...base, event: 'PreToolUse', eventTs: 98 })).toBe('working')
    expect(deriveStatus({ ...base, event: 'PreToolUse', eventTs: 50 })).toBe('idle')
    expect(deriveStatus({ ...base, busy: true, event: 'Stop' })).toBe('working')
    expect(deriveStatus({ ...base, dead: true })).toBe('exited')
    expect(deriveStatus({ ...base, asking: true, event: 'Stop' })).toBe('waiting')
  })
  it('falls back to screen activity without hooks', () => {
    expect(deriveStatus({ ...base, createdAt: 97 })).toBe('starting')
    expect(deriveStatus({ ...base, activityTs: 99 })).toBe('working')
    expect(deriveStatus({ ...base, activityTs: 10 })).toBe('idle')
  })
})

describe('context fullness', () => {
  it('infers the window and the level', () => {
    expect(contextWindowSize(150_000)).toBe(200_000)
    expect(contextWindowSize(150_000, 'claude-sonnet-4-5-20250929')).toBe(200_000)
    expect(contextWindowSize(150_000, 'claude-opus-4-1-20250805')).toBe(200_000)
    expect(contextWindowSize(150_000, 'claude-3-7-sonnet-20250219')).toBe(200_000)
    expect(contextWindowSize(150_000, 'claude-sonnet-4-5[1m]')).toBe(1_000_000)
    expect(contextWindowSize(150_000, 'claude-opus-4-6')).toBe(1_000_000)
    expect(contextWindowSize(150_000, 'claude-opus-5-5')).toBe(1_000_000)
    // a session that has been past 200k has a 1M window, also after compacting
    expect(contextWindowSize(20_000, undefined, 420_000)).toBe(1_000_000)
    expect(contextLevel(90_000, 200_000)).toBe('ok')
    expect(contextLevel(100_000, 200_000)).toBe('long')
    expect(contextLevel(170_000, 200_000)).toBe('full')
    expect(contextLevel(250_000, 1_000_000)).toBe('ok')
    expect(contextLevel(300_000, 1_000_000)).toBe('long')
    expect(contextInfo(820_000)).toMatchObject({ window: 1_000_000, pct: 82, level: 'full' })
  })

  it('says how long the context is', () => {
    expect(contextLength(66_400, 200_000)).toBe('66k / 200k')
    expect(contextLength(420_000, 1_000_000)).toBe('420k / 1M')
    expect(shortTokens(800)).toBe('800')
    expect(shortTokens(6_500)).toBe('6.5k')
    expect(shortTokens(2_000)).toBe('2k')
    expect(shortTokens(999_700)).toBe('1M')
    expect(shortTokens(1_250_000)).toBe('1.25M')
    expect(contextInfo(66_400, 'claude-sonnet-4-5').length).toBe('66k / 200k')
  })

  it('knows provider model ids and the --model a session was started with', () => {
    expect(baseModelId('us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe('claude-sonnet-4-5-20250929')
    expect(baseModelId('claude-sonnet-4-5@20250929')).toBe('claude-sonnet-4-5-20250929')
    expect(contextWindowSize(170_000, 'us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe(200_000)
    expect(contextWindowSize(170_000, 'claude-haiku-4-5@20251001')).toBe(200_000)
    expect(contextWindowSize(170_000, 'global.anthropic.claude-opus-4-6-v1')).toBe(1_000_000)
    // transcripts name the API model; `[1m]` only shows in how it was started
    expect(modelFlag('claude --model sonnet[1m] --effort high')).toBe('sonnet[1m]')
    expect(modelFlag("claude --model='opus'")).toBe('opus')
    expect(modelFlag('claude')).toBeUndefined()
    expect(contextWindowSize(160_000, 'claude-sonnet-4-5-20250929', 0, 'sonnet[1m]')).toBe(1_000_000)
    expect(contextInfo(160_000, 'claude-sonnet-4-5-20250929', 0, 'sonnet[1m]').level).toBe('ok')
  })

  it('names models shortly', () => {
    expect(shortModel('claude-sonnet-4-20250514')).toBe('sonnet 4')
    expect(shortModel('claude-opus-4-5-20251101')).toBe('opus 4.5')
    expect(shortModel('claude-opus-4-1')).toBe('opus 4.1')
    expect(shortModel('claude-sonnet-4-5')).toBe('sonnet 4.5')
    expect(shortModel('claude-sonnet-4-5[1m]')).toBe('sonnet 4.5[1m]')
    expect(shortModel('us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe('sonnet 4.5')
    expect(shortModel('claude-opus-4-1@20250805')).toBe('opus 4.1')
    expect(shortModel('claude-3-5-haiku-20241022')).toBe('3-5-haiku')
    expect(shortModel(undefined)).toBeUndefined()
  })

  it('starts over after a compaction in a transcript', () => {
    const p = new TranscriptParser()
    const feed = (o: object): void => p.feed(JSON.stringify(o) + '\n')
    feed({ type: 'assistant', message: { usage: { input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 400_000 } } })
    feed({ type: 'system', subtype: 'compact_boundary', compactMetadata: { preTokens: 400_010, postTokens: 12_000 } })
    expect(p.details()).toMatchObject({ contextTokens: 12_000, contextPeak: 400_010 })
  })
})

describe('paths typed or pasted in the folder dialog', () => {
  it('goes one folder up, through the home folder when it is known', () => {
    expect(parentDir('/data/runs/')).toBe('/data')
    expect(parentDir('/data')).toBe('/')
    expect(parentDir('/')).toBeNull()
    expect(parentDir('~/work/fit')).toBe('~/work')
    expect(parentDir('~/work')).toBe('~')
    expect(parentDir('~')).toBeNull()
    expect(parentDir('~', '/home/me')).toBe('/home')
    expect(parentDir('~/work', '/home/me/')).toBe('/home/me')
  })
  it('collapses doubled slashes', () => {
    expect(cleanTypedPath('/project/exp//users///x/')).toBe('/project/exp/users/x/')
  })
  it('lets a pasted absolute or home path replace the field', () => {
    expect(pastePath('~/', '/project/exp/users/alice/analysis\n', 2, 2)).toEqual({
      value: '/project/exp/users/alice/analysis',
      caret: 33
    })
    expect(pastePath('~/', "'~/work/fit'", 2, 2).value).toBe('~/work/fit')
    expect(pastePath('/x/', 'file:///Users/me/plots', 3, 3).value).toBe('/Users/me/plots')
    // a relative piece is inserted where the caret is
    expect(pastePath('/project/', 'exp/users', 9, 9)).toEqual({ value: '/project/exp/users', caret: 18 })
  })
})

describe('what an agent is busy with', () => {
  it('says it in a few words', () => {
    expect(describeActivity({ kind: 'tool', tool: 'Bash', summary: 'python train.py' })).toBe('running python train.py')
    expect(describeActivity({ kind: 'tool', tool: 'Edit', summary: '/w/src/fit.py' })).toBe('editing fit.py')
    expect(describeActivity({ kind: 'tool', tool: 'Agent', summary: 'look around' })).toBe('running a subagent')
    expect(describeActivity({ kind: 'tool', tool: 'Grep' })).toBe('searching')
    expect(describeActivity({ kind: 'scheduled' })).toBe('waiting for its next check')
    expect(describeActivity({ kind: 'scheduled', at: 1000 + 600 }, 1000)).toMatch(/^next check \d\d:\d\d$/)
    expect(describeActivity({ kind: 'monitor', count: 1 })).toBe('watching a job')
    expect(describeActivity({ kind: 'jobs', count: 3 })).toBe('3 jobs running')
    // the sidebar's word or two
    expect(shortActivity({ kind: 'tool', tool: 'Bash', summary: 'python train.py' })).toBe('running')
    expect(shortActivity({ kind: 'tool', tool: 'WebSearch' })).toBe('searching')
    expect(shortActivity({ kind: 'scheduled', at: 1000 + 600 }, 1000)).toMatch(/^next \d\d:\d\d$/)
    expect(shortActivity({ kind: 'jobs', count: 2 })).toBe('2 jobs')
  })
})

describe('plot order', () => {
  it('shows PDFs first, then images, each in the order the reply mentions them', () => {
    const refs = extractMediaPaths('Done: plots/b.png, plots/a.pdf, plots/c.png and plots/z.pdf')
    const items = refs.map((path) => ({ path, kind: path.endsWith('.pdf') ? 'pdf' : 'image' }))
    expect(viewerOrder(items).map((it) => it.path)).toEqual(['plots/a.pdf', 'plots/z.pdf', 'plots/b.png', 'plots/c.png'])
  })
  it('puts Markdown after the plots', () => {
    const refs = extractMediaPaths('Wrote NOTES.md with plots/b.png and fit.pdf')
    const items = refs.map((path) => ({ path, kind: mediaKind(path)! }))
    expect(viewerOrder(items).map((it) => it.path)).toEqual(['fit.pdf', 'plots/b.png', 'NOTES.md'])
  })
})

describe('plots by reply', () => {
  it('takes a page made with the Artifact tool from its file path', () => {
    const p = new TranscriptParser()
    p.feed(JSON.stringify({ type: 'user', message: { content: 'make a dashboard' } }) + '\n')
    p.feed(
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 't1', name: 'Artifact', input: { file_path: '/home/alice/.claude/jobs/x/tmp/fit.html', icon: 'chart' } }] }
      }) + '\n'
    )
    expect(p.details().mediaRefs).toEqual([{ path: '/home/alice/.claude/jobs/x/tmp/fit.html', turn: 1 }])
  })
  it("takes pages from replies and the pages it wrote, not every HTML file it read, edited or listed", () => {
    const p = new TranscriptParser()
    const feed = (o: object): void => p.feed(JSON.stringify(o) + '\n')
    const tool = (id: string, name: string, input: object): void =>
      feed({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input } ] } })
    feed({ type: 'user', message: { content: 'fix the site and plot it' } })
    tool('t1', 'Read', { file_path: '/w/src/index.html' })
    tool('t2', 'Edit', { file_path: '/w/src/index.html', old_string: 'a', new_string: 'b' })
    tool('t3', 'Bash', { command: 'find . -name "*.html" > list.txt; python plot.py' })
    feed({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't3', content: './a/x.html\n./b/y.html\nsaved out/m.png' }] } })
    tool('t4', 'Write', { file_path: '/w/out/report.html', content: '<img src="m.png">' })
    feed({ type: 'assistant', message: { content: [{ type: 'text', text: 'The dashboard is out/dash.html.' }] } })
    expect(p.details().mediaRefs.map((r) => r.path)).toEqual(['out/m.png', 'm.png', '/w/out/report.html', 'out/dash.html'])
  })
  it('remembers which reply mentioned each file last', () => {
    const p = new TranscriptParser()
    const feed = (o: object): void => p.feed(JSON.stringify(o) + '\n')
    const say = (text: string): void => feed({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
    feed({ type: 'user', message: { content: 'plot it' } })
    say('Saved plots/a.png and plots/b.pdf')
    feed({ type: 'user', message: { content: 'again' } })
    say('Updated plots/a.png')
    expect(p.details().mediaRefs).toEqual([
      { path: 'plots/b.pdf', turn: 1 },
      { path: 'plots/a.png', turn: 2 }
    ])
  })
})

describe('VS Code settings', () => {
  it('reads JSON with comments and trailing commas, leaving strings alone', () => {
    const text = `{
  // "editor.fontFamily": "Fira Code, Menlo for Powerline",
  "editor.fontFamily": "JetBrains Mono",
  /* block */ "editor.fontSize": 11,
  "http.proxy": "http://example.org//x", // not a comment inside a string
  "terminal.integrated.fontFamily": "'RobotoMono Nerd Font', 'PowerlineSymbols'",
}`
    expect(parseJsonc(text)).toEqual({
      'editor.fontFamily': 'JetBrains Mono',
      'editor.fontSize': 11,
      'http.proxy': 'http://example.org//x',
      'terminal.integrated.fontFamily': "'RobotoMono Nerd Font', 'PowerlineSymbols'"
    })
  })
})

describe('math in names', () => {
  it('splits $…$ from text', () => {
    expect(splitMath('$\\tau\\tau$ analysis')).toEqual([
      { text: '\\tau\\tau', math: true },
      { text: ' analysis', math: false }
    ])
    expect(splitMath('plain')).toEqual([{ text: 'plain', math: false }])
    // a lone dollar, an escaped one and an empty pair stay text
    expect(splitMath('costs $5')).toEqual([{ text: 'costs $5', math: false }])
    expect(splitMath('\\$HOME and $x$')).toEqual([
      { text: '$HOME and ', math: false },
      { text: 'x', math: true }
    ])
    expect(hasMath('a $$ b')).toBe(false)
    expect(hasMath('$H\\to\\gamma\\gamma$')).toBe(true)
  })

  it('reads as plain text where markup cannot go', () => {
    expect(texToText('$\\tau\\tau$ analysis')).toBe('ττ analysis')
    expect(texToText('$HH\\to b\\bar{b}\\tau^+\\tau^-$')).toBe('HH → bb̄τ⁺τ⁻')
    expect(texToText('$t\\bar{t}H$, $m_{\\gamma\\gamma}$')).toBe('tt̄H, m_γγ')
    expect(texToText('$\\mathrm{ZZ}^*$ at $\\sqrt{s}=13.6$ TeV')).toBe('ZZ* at √s=13.6 TeV')
    expect(texToText('$x_1^2$')).toBe('x₁²')
  })
})

describe('typing /compact', () => {
  const idle = { key: 'h::a', id: 'a', kind: 'tmux', host: 'h', cwd: '', createdAt: 0, status: 'idle', attnTs: 0, activityTs: 0, attached: false, alive: true, transcriptSize: 0 } as const
  it('waits for an idle agent', () => {
    expect(compactBlocker(idle)).toBeUndefined()
    expect(compactBlocker({ ...idle, status: 'unknown' })).toBeUndefined()
    expect(compactBlocker({ ...idle, status: 'working' })).toMatch(/middle of a turn/)
    expect(compactBlocker({ ...idle, status: 'waiting' })).toMatch(/waiting for you/)
    expect(compactBlocker({ ...idle, status: 'starting' })).toMatch(/starting/)
    expect(compactBlocker({ ...idle, alive: false, status: 'exited' })).toMatch(/exited/)
    // a background session that is not running comes back when its tab opens
    expect(compactBlocker({ ...idle, kind: 'claude', alive: false, status: 'exited' })).toBeUndefined()
  })

  it('finds the input box under a running turn', () => {
    const rule = '─'.repeat(40)
    expect(hasInputBox(['✳ Thinking… (3s)', rule, '❯ ', rule])).toBe(true)
    expect(hasInputBox(['Do you want to proceed?', '❯ 1. Yes'])).toBe(false)
  })

  it('reads the bottom of a Claude Code screen', () => {
    const rule = '─'.repeat(60)
    const box = (prompt: string, footer = '  ⏵⏵ auto mode on (shift+tab to cycle)'): string[] => ['● Done.', '', rule, prompt, rule, footer, '', '']
    expect(screenState(box('❯ Try "fix lint errors"'))).toBe('input')
    expect(screenState(box('❯ '))).toBe('input')
    expect(screenState(['╭' + rule + '╮', '│ > │', '╰' + rule + '╯'])).toBe('input')
    expect(screenState(['✳ Blanching… (7s · ↓ 1.2k tokens)', ...box('❯ ')])).toBe('busy')
    expect(screenState(['Do you want to make this edit?', '❯ 1. Yes', '  2. No', 'Esc to cancel'])).toBe('question')
    expect(screenState(['[kuna] connecting to cluster1…', 'Last login: Tue Oct 20'])).toBe('unknown')
  })

  it('tells a panel Esc closes from a running turn', () => {
    const rule = '─'.repeat(60)
    // /config as Claude Code 2.1 draws it: its search box and ❯ look like an input box
    const config = (footer: string): string[] => [
      '  Settings  Status   Config   Usage',
      '  ╭' + rule + '╮',
      '  │ ⌕ Search settings…  │',
      '  ╰' + rule + '╯',
      '  ❯ Auto-compact                                true',
      '    Verbose output                              false',
      '    ↓ 26 more',
      footer
    ]
    expect(screenState(config('  Type to filter · Enter/↓ to select · ↑ to tabs · Esc to clear'))).toBe('menu')
    expect(screenState(config('  Enter/Space to change · / to search · Esc to close'))).toBe('menu')
    expect(screenState(['  Current session', '  ██████ 12% used', 'Press Esc to go back'])).toBe('menu')
    // opened mid-turn, over the spinner
    expect(screenState(['✳ Blanching… (7s · ↓ 1.2k tokens · esc to interrupt)', ...config('  Esc to close')])).toBe('menu')
    // the spinner's own hint is a running turn, and a reply that names the key is not a panel
    expect(screenState(['✳ Blanching… (7s · esc to interrupt)', rule, '❯ ', rule])).toBe('busy')
    expect(screenState(['● Press the Esc key to close the viewer.', rule, '❯ ', rule, '  ? for shortcuts'])).toBe('input')
  })

  it('sees a slash command in the input box, whose Enter may open a panel', () => {
    const rule = '─'.repeat(60)
    // Claude Code 2.1: the command between the rules, the list of commands under it
    expect(slashTyped(['● Done.', rule + ' my session ─', '❯ /mod', rule, '  ❯ /model      Switch model', '    /effort     Set the effort level'])).toBe(true)
    expect(slashTyped(['● Done.', rule, '❯ /model fable', rule, '  ⏵⏵ auto mode on'])).toBe(true)
    expect(slashTyped(['╭' + rule + '╮', '│ > /config │', '╰' + rule + '╯'])).toBe(true)
    // a prompt, a path in a prompt, the empty box
    expect(slashTyped(['● Done.', rule, '❯ fix /usr/bin/thing', rule])).toBe(false)
    expect(slashTyped(['● Done.', rule, '❯ ', rule])).toBe(false)
    // a command that already ran, up in the conversation
    expect(slashTyped(['❯ /model', '  ⎿  Kept model as Opus 5.5', '', rule, '❯ make the plot', rule])).toBe(false)
  })

  it('keeps the keyboard with the agent while an Enter may still bring a panel', () => {
    // /model: the picker is in the screen's answer, stays for a while, and is then picked from
    let over = enterWatch(1000)
    expect(over(1100, false, 900)).toBe(false) // the screen hasn't answered yet
    expect(over(1200, true, 1150)).toBe(false)
    expect(over(9000, true, 1150)).toBe(false) // however long it is looked at
    expect(over(9100, false, 9050)).toBe(false) // closed: the next question may follow
    expect(over(9200, true, 9150)).toBe(false) // and did
    expect(over(9300, false, 9250)).toBe(false)
    expect(over(9600, false, 9250)).toBe(true)
    // /clear: the screen answers with no panel, and none comes
    over = enterWatch(1000)
    expect(over(1100, false, 1050)).toBe(false)
    expect(over(1300, false, 1250)).toBe(false)
    expect(over(1400, false, 1350)).toBe(true)
    // a far host: the panel comes late, and counts from the screen's answer, not from the Enter
    over = enterWatch(1000)
    expect(over(2500, false, 900)).toBe(false)
    expect(over(2600, true, 2550)).toBe(false)
    // no answer at all: given up after three seconds
    over = enterWatch(1000)
    expect(over(3900, false, 900)).toBe(false)
    expect(over(4000, false, 900)).toBe(false)
    expect(over(4300, false, 900)).toBe(true)
  })

  it('reads a question or a panel as rows to tap', () => {
    const rule = '─'.repeat(60)
    // a permission: numbered, picked by its number
    const ask = screenPanel(['● Bash(rm -rf build)', rule, ' Do you want to proceed?', ' ❯ 1. Yes', "   2. Yes, and don't ask again for rm", '      in this folder', '   3. No, and tell Claude what to do differently (esc)', '', ' Esc to cancel'])!
    expect(ask.state).toBe('question')
    expect(ask.text).toEqual(['Do you want to proceed?'])
    expect(ask.options.map((o) => [o.label, o.keys, o.current])).toEqual([
      ['Yes', '1', true],
      ["Yes, and don't ask again for rm", '2', false],
      ['No, and tell Claude what to do differently (esc)', '3', false]
    ])
    expect(ask.options[1].detail).toBe('in this folder')
    expect(ask.hint).toEqual(['Esc to cancel'])
    // a question of the agent's, its last choice under a rule of its own
    const q = screenPanel([rule, ' ☐ Library', '', ' Which library should format the dates?', '', '   1. date-fns', '      Modern and modular', ' ❯ 2. dayjs', '   3. Type something.', ' ──────────────', '   4. Chat about this', '', ' Enter to select · ↑/↓ to navigate · Esc to cancel'])!
    expect(q.text).toEqual(['Which library should format the dates?'])
    expect(q.tabs).toEqual([{ label: 'Library', done: false }])
    expect(q.options.map((o) => o.keys)).toEqual(['1', '2', '\x1b[B\x15', '4'])
    expect(q.options[0].detail).toBe('Modern and modular')
    expect(q.options[1].current).toBe(true)
    // /config: no numbers, so the ❯ is walked to the row; the "more" line is not a row
    const config = screenPanel(['  Settings  Status   Config   Usage', '  ╭' + rule + '╮', '  │ ⌕ Search settings…  │', '  ╰' + rule + '╯', '    Auto-compact                                true', '  ❯ Verbose output                              false', '    Theme                                       dark', '    ↓ 26 more', '  Enter/Space to change · / to search · Esc to close'])!
    expect(config.state).toBe('menu')
    expect(config.options.map((o) => [o.label, o.detail, o.keys])).toEqual([
      ['Auto-compact', 'true', '\x1b[A\r'],
      ['Verbose output', 'false', '\r'],
      ['Theme', 'dark', '\x1b[B\r'],
      // the rows the screen has no room for: the ❯ goes a screenful past the last one
      ['↓ 26 more', '', '\x1b[B'.repeat(4)]
    ])
    expect(config.hint).toEqual(['Enter/Space to change · / to search · Esc to close'])
    // a panel with nothing to pick is still read; the input box is no panel
    expect(screenPanel(['  Current session', '  ██████ 12% used', 'Press Esc to go back'])!.options).toEqual([])
    expect(screenPanel(['● Done.', rule, '❯ ', rule])).toBeNull()
  })

  // Claude Code 2.1.330's /model at a phone's width, as its screen had it
  const MODEL = [
    '❯ /model',
    '─'.repeat(60),
    '  Select model',
    '  Your pick is the default for new sessions. For other',
    '  models, use --model.',
    '',
    '    1.  Default (recommended)  Opus 5.5 · Best for',
    '                               everyday, complex tasks',
    '    2.  Opus 5.5               For complex work and',
    '                               everyday tasks',
    '  ❯ 3.  Fable 5.2 ✔            For your toughest',
    '                               challenges',
    '    4.  Sonnet 5.5             Most efficient for simpler',
    '                               tasks',
    '    5.  Haiku 5.5              Fastest for quick answers',
    '    ▸   More models',
    '',
    '  ● High effort ←/→ to adjust',
    '',
    '  Use /fast to turn on fast mode (Fable 5.2).',
    '',
    '  s to use this session only · Enter to save · Esc to',
    '  cancel'
  ]

  it("reads /model's list: the models by name, picked for this session", () => {
    // the hint is wrapped, and is still a question's
    expect(screenState(MODEL)).toBe('question')
    const p = screenPanel(MODEL)!
    expect(p.text[0]).toBe('Select model')
    expect(p.model).toEqual({ effort: 'High effort' })
    const D = '\x1b[B'
    const U = '\x1b[A'
    expect(p.options.map((o) => [o.label, o.detail, o.keys, o.checked])).toEqual([
      ['Default (recommended)', 'Opus 5.5 · Best for everyday, complex tasks', U + U + 's', false],
      ['Opus 5.5', 'For complex work and everyday tasks', U + 's', false],
      ['Fable 5.2', 'For your toughest challenges', 's', true],
      ['Sonnet 5.5', 'Most efficient for simpler tasks', D + 's', false],
      ['Haiku 5.5', 'Fastest for quick answers', D + D + 's', false],
      // Enter unfolds it
      ['More models', '', D + D + D + '\r', false]
    ])
    expect(p.options[2].current).toBe(true)
    // unfolded, with the ❯ on the fold and more rows than fit
    const open = screenPanel([
      '─'.repeat(60),
      '  Select model',
      '  Your pick is the default for new sessions. For other',
      '  models, use --model.',
      '',
      '    5.  Haiku 5.5              Fastest for quick answers',
      '  ❯ ▾   More models',
      '    6.  Fable 5.1              Most capable for your',
      '                               hardest and longest-running',
      '                               tasks',
      '    10. Fable 5                Most capable',
      '    ↓ 4 more',
      '',
      '  Enter to collapse · Esc to cancel'
    ])!
    expect(open.options.map((o) => [o.label, o.keys])).toEqual([
      ['Haiku 5.5', U + 's'],
      ['More models', '\r'],
      ['Fable 5.1', D + 's'],
      ['Fable 5', D + D + 's'],
      ['↓ 4 more', D.repeat(6)]
    ])
    expect(open.options[2].detail).toBe('Most capable for your hardest and longest-running tasks')
    expect(open.model).toEqual({ effort: null })
  })
})

// Claude Code 2.1.330's own screens, captured with tmux capture-pane at 46 and 60 columns
describe("Claude Code's questions as its screens show them", () => {
  const screen = (name: string): string[] => readFileSync(join(__dirname, 'fixtures/screens', `${name}.txt`), 'utf8').split('\n')
  const panel = (name: string) => screenPanel(screen(name))!
  const D = '\x1b[B'
  const U = '\x1b[A'

  it('is no question once the input box is back, whatever a reply above it says', () => {
    // after /compact the last reply is drawn again above the box: its "Do you want to" is no question
    for (const name of ['compacting', 'compacting-60', 'compacted', 'compacted-60', 'reply-asks-60', 'compact-typed', 'idle', 'ask-answered', 'working']) {
      expect(screenPanel(screen(name)), name).toBeNull()
      expect(screenState(screen(name)), name).not.toBe('question')
    }
    expect(screenState(screen('compacting'))).toBe('busy')
    expect(screenState(screen('compacted-60'))).toBe('input')
    expect(screenState(screen('reply-asks-60'))).toBe('input')
    for (const name of ['ask', 'multi', 'set', 'set-review', 'set-review-unanswered', 'multi-review', 'permission', 'trust']) expect(screenState(screen(name)), name).toBe('question')
  })

  it('reads one question: its header, its rows, the row to type into', () => {
    const p = panel('ask')
    expect(p.tabs).toEqual([{ label: 'Colour', done: false }])
    expect(p.text).toEqual(['Which colour do you prefer?'])
    expect(p.options.map((o) => [o.label, o.detail, o.keys, o.current])).toEqual([
      ['Red', 'Warm', '1', true],
      ['Green', 'Calm', '2', false],
      ['Blue', 'Cool', '3', false],
      // "Type something.": the ❯ is walked there and the row emptied, then the text and Enter
      ['', '', D + D + D + '\x15', false],
      ['Chat about this', '', '5', false]
    ])
    expect(p.options[3].answer).toBe('\r')
    expect(p.options.filter((o) => o.answer !== undefined)).toHaveLength(1)
    // the labelled rule under it is no hint
    expect(p.hint).toEqual(['Enter to select · ↑/↓ to navigate · Esc to', 'cancel'])
    expect(panel('ask-down').options[1].current).toBe(true)
    // what is typed there stands in its place
    expect(panel('ask-type').options[3]).toMatchObject({ label: '', current: true, keys: '\x15' })
    expect(panel('ask-typed').options[3]).toMatchObject({ label: 'Purple please', current: true, answer: '\r' })
    expect(panel('ask-type-60').options.map((o) => o.label)).toEqual(['One', 'Two', '', 'Chat about this'])
  })

  it('reads checkboxes, the row that sends them, and what is ticked', () => {
    const p = panel('multi')
    expect(p.tabs).toEqual([
      { label: 'Fruits', done: false },
      { label: 'Submit', done: false }
    ])
    expect(p.options.map((o) => [o.label, o.keys, o.box ?? false, o.checked])).toEqual([
      ['Apple', '1', true, false],
      ['Banana', '2', true, false],
      ['Cherry', '3', true, false],
      // typing ticks it; Enter would untick it
      ['', D + D + D + '\x15', true, false],
      ['Submit', D + D + D + D + '\r', false, false],
      ['Chat about this', '5', false, false]
    ])
    expect(p.options[3].answer).toBe('')
    expect(p.options.map((o) => o.send ?? false)).toEqual([false, false, false, false, true, false])
    expect(p.options[0].detail).toBe('Apple')
    expect(panel('multi-checked').options.map((o) => o.checked)).toEqual([true, false, true, false, false, false])
    expect(panel('multi-checked').tabs![0].done).toBe(true)
    expect(panel('multi-typed').options[3]).toMatchObject({ label: 'Mango', checked: true, current: true })
    // the ❯ on Submit: still the same rows
    const s = panel('multi-submit')
    expect(s.options.map((o) => [o.label, o.keys, o.current])).toEqual([
      ['Apple', '1', false],
      ['Banana', '2', false],
      ['Cherry', '3', false],
      ['Mango', U + '\x15', false],
      ['Submit', '\r', true],
      ['Chat about this', '5', false]
    ])
  })

  it('reads a set of questions through to the review of its answers', () => {
    const first = panel('set')
    expect(first.tabs).toEqual([
      { label: 'Size', done: false },
      { label: 'Toppings', done: false },
      { label: 'Submit', done: false }
    ])
    expect(first.text).toEqual(['Which size?'])
    expect(first.options.map((o) => o.keys)).toEqual(['1', '2', D + D + '\x15', '4'])
    const second = panel('set-second')
    expect(second.tabs!.map((t) => t.done)).toEqual([true, false, false])
    expect(second.options.map((o) => o.label)).toEqual(['Cheese', 'Olives', '', 'Submit', 'Chat about this'])
    expect(panel('set-submit').options.filter((o) => o.checked).map((o) => o.label)).toEqual(['Cheese', 'Olives'])
    expect(panel('set-type').options[2]).toMatchObject({ label: '', current: true, answer: '\r' })
    const review = panel('set-review')
    expect(review.text).toEqual(['Review your answers'])
    expect(review.review).toEqual([
      { question: 'Which size?', answer: 'Large' },
      { question: 'Which toppings?', answer: 'Cheese, Olives' }
    ])
    expect(review.options.map((o) => [o.label, o.keys, o.send ?? false])).toEqual([
      ['Submit answers', '1', true],
      ['Cancel', '2', false]
    ])
    expect(panel('multi-review').review).toEqual([{ question: 'Which fruits do you want?', answer: 'Apple, Mango' }])
    const unanswered = panel('set-review-unanswered')
    expect(unanswered.text).toEqual(['Review your answers', '⚠ Some questions are unanswered'])
    expect(unanswered.review).toEqual([])
  })

  it('reads a permission without its dashed rules, and nothing to type into', () => {
    const p = panel('permission')
    expect(p.text[0]).toBe('Bash command')
    expect(p.text).toContain('touch kuna-qa-marker && ls')
    expect(p.text.at(-1)).toBe('Do you want to proceed?')
    expect(p.text.some((l) => l.includes('╌'))).toBe(false)
    expect(p.options.map((o) => o.keys)).toEqual(['1', '2', '3', '4'])
    expect(p.options.some((o) => o.answer !== undefined || o.box || o.send)).toBe(false)
    expect(p.tabs).toBeUndefined()
    expect(p.hint).toEqual(['Esc to cancel · Tab to amend'])
  })

  it('shows in the conversation what each question was answered', () => {
    const log = new ChatLog()
    const line = (o: object): string => `${JSON.stringify(o)}\n`
    const questions = [
      { question: 'Which size?', header: 'Size', options: [{ label: 'Small' }, { label: 'Large' }] },
      { question: 'Which "toppings"?', header: 'Toppings', multiSelect: true, options: [{ label: 'Cheese' }, { label: 'Olives' }] }
    ]
    log.feed(line({ type: 'assistant', uuid: 'a', message: { content: [{ type: 'tool_use', id: 't', name: 'AskUserQuestion', input: { questions } }] } }))
    log.feed(
      line({
        type: 'user',
        uuid: 'u',
        message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'Your questions have been answered: "Which size?"="Large", "Which "toppings"?"="Cheese, Olives". You can now continue with these answers in mind.' }] }
      })
    )
    expect(log.items().map((i) => [i.state, i.options])).toEqual([
      ['done', ['Large']],
      ['done', ['Cheese, Olives']]
    ])
  })
})

describe('slash commands for the phone', () => {
  it('offers what starts with what is typed, then what contains it', () => {
    expect(slashMatches('/com').map((c) => c.name)).toEqual(['/compact', '/pr-comments'])
    expect(slashMatches('/').length).toBe(8)
    // only while a single word is typed, and not once it is whole
    expect(slashMatches('/model fable')).toEqual([])
    expect(slashMatches('fix /usr')).toEqual([])
    expect(slashMatches('/usr/bin')).toEqual([])
    expect(slashMatches('/clear')).toEqual([])
  })

  it("names the host's commands and skills as they are typed", () => {
    const found = slashFromFiles(
      [
        'G\t/home/u/.claude/CLAUDE.md',
        'G\t/home/u/.claude/skills/grill/SKILL.md',
        'G\t/home/u/.claude/commands/git/sync.md',
        'L\t/work/.claude/commands/fit.md',
        'P\t/home/u/.claude/plugins/cache/market/pony/5.3.3/skills/groups/tail/SKILL.md',
        'P\t/home/u/.claude/plugins/cache/market/pony/5.3.3/.other/skills/tail/SKILL.md',
        'P\t/home/u/.claude/plugins/marketplaces/market/plugins/unused/skills/x/SKILL.md'
      ].join('\n')
    )
    expect(found.map((c) => c.name)).toEqual(['/grill', '/git:sync', '/fit', '/pony:tail'])
    expect(slashMatches('/tai', found).map((c) => c.name)).toEqual(['/pony:tail'])
    expect(slashMatches('/fi', found)[0]).toEqual({ name: '/fit', about: 'this project' })
  })
})

describe('TranscriptParser', () => {
  const lines = [
    { type: 'permission-mode', permissionMode: 'plan' },
    { type: 'user', message: { role: 'user', content: 'make the mass plot' }, timestamp: 't1' },
    {
      type: 'assistant',
      effort: 'xhigh',
      message: {
        id: 'm1',
        model: 'claude-opus-5-5',
        usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 5000, output_tokens: 50 },
        content: [
          { type: 'text', text: 'Plotting now.' },
          { type: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Plot', status: 'in_progress' }] } },
          { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'python plot.py', description: 'Make plot' } },
          { type: 'tool_use', id: 't3', name: 'Agent', input: { description: 'Review code', subagent_type: 'reviewer' } }
        ]
      }
    },
    {
      type: 'assistant',
      message: { id: 'm1', usage: { input_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 5000, output_tokens: 80 }, content: [] }
    },
    {
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't2', content: 'Saved figure to out/mass.pdf' },
          { type: 'tool_result', tool_use_id: 't3', content: [{ type: 'text', text: 'done' }] }
        ]
      }
    },
    { type: 'ai-title', aiTitle: 'Mass plot' },
    { type: 'assistant', isSidechain: true, message: { id: 'x', usage: { input_tokens: 999999 }, content: [] } }
  ]

  it('summarises a session incrementally, across chunk boundaries', () => {
    const p = new TranscriptParser()
    const text = lines.map((l) => JSON.stringify(l)).join('\n') + '\n'
    p.feed(text.slice(0, 333))
    p.feed(text.slice(333))
    const d = p.details()
    expect(d.title).toBe('Mass plot')
    expect(d.model).toBe('claude-opus-5-5')
    expect(d.effort).toBe('xhigh')
    expect(d.permissionMode).toBe('plan')
    expect(d.contextTokens).toBe(6010)
    expect(d.outputTokens).toBe(80)
    expect(d.todos).toEqual([{ id: '0', content: 'Plot', status: 'in_progress', activeForm: undefined }])
    expect(d.recentTools.map((t) => [t.name, t.done])).toEqual([
      ['TodoWrite', false],
      ['Bash', true],
      ['Agent', true]
    ])
    expect(d.subagents[0]).toMatchObject({ description: 'Review code', type: 'reviewer', done: true })
    expect(d.mediaRefs).toEqual([{ path: 'out/mass.pdf', turn: 1 }])
    expect(d.lastPrompt).toBe('make the mass plot')
  })

  it('tracks TaskCreate / TaskUpdate tasks', () => {
    const p = new TranscriptParser()
    const feed = (o: object): void => p.feed(JSON.stringify(o) + '\n')
    feed({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'u1', name: 'TaskCreate', input: { subject: 'Write docs' } }] } })
    feed({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Task #4 created successfully' }] } })
    feed({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'u2', name: 'TaskUpdate', input: { taskId: '4', status: 'completed' } }] } })
    expect(p.details().todos).toMatchObject([{ id: '4', content: 'Write docs', status: 'completed' }])
  })

  it('drops the partial first line when starting mid-file', () => {
    const p = new TranscriptParser()
    p.feed('tle":"cut"}\n{"type":"ai-title","aiTitle":"Whole"}\n', true)
    expect(p.details().title).toBe('Whole')
  })
})

describe('plan usage', () => {
  it('reads the status line rate_limits shape', () => {
    expect(parseRateLimits('{"five_hour":{"used_percentage":23.5,"resets_at":1738425600},"seven_day":{"used_percentage":41.2,"resets_at":1738857600}}')).toEqual({
      fiveHour: { usedPct: 23.5, resetsAt: 1738425600 },
      sevenDay: { usedPct: 41.2, resetsAt: 1738857600 }
    })
  })
  it('accepts utilization + ISO reset times and missing windows', () => {
    expect(parseRateLimits('{"seven_day":{"utilization":10,"resets_at":"2025-02-06T16:00:00Z"}}')).toEqual({
      fiveHour: undefined,
      sevenDay: { usedPct: 10, resetsAt: 1738857600 }
    })
    expect(parseRateLimits('{}')).toBeUndefined()
    expect(parseRateLimits('nope')).toBeUndefined()
  })
  it('comes through the watch frame', () => {
    const f = parseFrame(['U\t1700000000\t{"five_hour":{"used_percentage":5,"resets_at":1700001000}}'], 1700000001)
    expect(f.usage).toEqual({ ts: 1700000000, fiveHour: { usedPct: 5, resetsAt: 1700001000 }, sevenDay: undefined })
  })
})

describe('validate', () => {
  it('accepts hosts that ssh reads as hosts', () => {
    expect(isHostId('local')).toBe(true)
    expect(isHostId('cluster1')).toBe(true)
    expect(isHostId('alice@login1.example.org')).toBe(true)
    expect(isHostId('-oProxyCommand=touch /tmp/x')).toBe(false)
    expect(isHostId('host name')).toBe(false)
    expect(isHostId('host\nx')).toBe(false)
    expect(isHostId('')).toBe(false)
    expect(isHostId(7)).toBe(false)
  })
  it('accepts agent ids and nothing that walks paths', () => {
    expect(isAgentId('1e3b4c75')).toBe(true)
    expect(isAgentId('cc-a0000002')).toBe(true)
    expect(isAgentId('../../Documents')).toBe(false)
    expect(isAgentId('')).toBe(false)
    expect(isAgentId('a b')).toBe(false)
  })
  it('splits agent keys only when both parts are sound', () => {
    expect(splitAgentKey('cluster1::1e3b4c75')).toEqual({ host: 'cluster1', id: '1e3b4c75' })
    expect(splitAgentKey('local::cc-a0000002')).toEqual({ host: 'local', id: 'cc-a0000002' })
    expect(splitAgentKey('local::../../Documents')).toBeNull()
    expect(splitAgentKey('host::')).toBeNull()
    expect(splitAgentKey('-oProxyCommand=x::1e3b4c75')).toBeNull()
    expect(splitAgentKey('no-separator')).toBeNull()
  })
  it('allows only plain tmux keys and leaving scroll mode', () => {
    expect(isTmuxKeys(['Escape'])).toBe(true)
    expect(isTmuxKeys(['-X', 'cancel'])).toBe(true)
    expect(isTmuxKeys(['C-u', 'Enter'])).toBe(true)
    expect(isTmuxKeys(['-t', 'kuna_other', 'Enter'])).toBe(false)
    expect(isTmuxKeys(['-l', 'rm -rf ~'])).toBe(false)
    expect(isTmuxKeys(['-X', 'copy-pipe', 'sh'])).toBe(false)
    expect(isTmuxKeys([])).toBe(false)
  })
})

describe('windows', () => {
  const at = (id: number, x: number, y: number, opened = id) => ({ id, bounds: { x, y, width: 800, height: 600 }, opened })

  it('orders windows left to right, then top to bottom, then by when they opened', () => {
    expect(windowOrder([at(1, 900, 0), at(2, 0, 0)])).toEqual([2, 1])
    expect(windowOrder([at(1, 0, 500), at(2, 0, 0)])).toEqual([2, 1])
    // two full-screen windows, each on its own Space
    expect(windowOrder([at(2, 0, 0, 5), at(1, 0, 0, 3)])).toEqual([1, 2])
  })

  it('steps to the next or previous window, wrapping around', () => {
    expect(stepWindow([2, 1, 3], 1, 1)).toBe(3)
    expect(stepWindow([2, 1, 3], 3, 1)).toBe(2)
    expect(stepWindow([2, 1, 3], 2, -1)).toBe(3)
    // with two windows either way is the other one
    expect(stepWindow([1, 2], 1, -1)).toBe(2)
    expect(stepWindow([1], 1, 1)).toBeNull()
    expect(stepWindow([1, 2], 7, 1)).toBeNull()
  })

  it('cascades a new window, back to the top left when it would run off the screen', () => {
    const area = { x: 0, y: 25, width: 1920, height: 1055 }
    expect(cascade({ x: 100, y: 100, width: 1200, height: 800 }, area)).toEqual({ x: 128, y: 128, width: 1200, height: 800 })
    expect(cascade({ x: 600, y: 200, width: 1300, height: 800 }, area)).toEqual({ x: 0, y: 25, width: 1300, height: 800 })
    expect(cascade({ x: 0, y: 25, width: 3000, height: 800 }, area).width).toBe(1920)
  })

  it('puts a saved window back unless its screen is gone', () => {
    const main = { x: 0, y: 25, width: 1920, height: 1055 }
    const right = { x: 1920, y: 0, width: 2560, height: 1415 }
    const saved = { x: 2100, y: 100, width: 1600, height: 1000 }
    expect(placeOnScreen(saved, [main, right], main)).toEqual(saved)
    // the second display was unplugged: centred on the main one
    expect(placeOnScreen(saved, [main], main)).toEqual({ x: 160, y: 53, width: 1600, height: 1000 })
    // its top edge above the screen can't be dragged
    expect(placeOnScreen({ ...saved, x: 100, y: -400 }, [main], main).y).toBe(53)
  })
})

describe('shared state between windows', () => {
  const base: SharedState = {
    projects: [],
    settings: { theme: 'cherenkov', inspector: true, sidebarWidth: 280, notify: true },
    lastSeen: { 'local::a': 10, 'local::b': 20 },
    hostnames: {},
    hidden: {},
    names: { 'local::a': 'fit' }
  }

  it('sends records key by key and the projects whole', () => {
    expect(diffShared(base, { ...base })).toBeNull()
    const projects = [{ id: 'p', name: 'P', host: 'local', color: '#fff', agentCommand: 'claude', folders: [] }]
    const next = { ...base, projects, lastSeen: { 'local::a': 10, 'local::c': 30 }, settings: { ...base.settings, termFontSize: 14 } }
    expect(diffShared(base, next)).toEqual({
      projects,
      lastSeen: { set: { 'local::c': 30 }, del: ['local::b'] },
      settings: { set: { termFontSize: 14 } }
    })
  })

  it('keeps what another window changed meanwhile', () => {
    // this window marked a seen; the other one, meanwhile, b
    const here = diffShared(base, { ...base, lastSeen: { ...base.lastSeen, 'local::a': 50 } })!
    const there = { ...base, lastSeen: { ...base.lastSeen, 'local::b': 60 } }
    expect(applyPatch(there, here).lastSeen).toEqual({ 'local::a': 50, 'local::b': 60 })
    // fields the patch leaves alone stay the same objects
    expect(applyPatch(there, here).names).toBe(there.names)
  })

  it('merges patches in order', () => {
    const a = { names: { set: { 'local::x': 'one' }, del: ['local::a'] } }
    const b = { names: { set: { 'local::a': 'back' }, del: ['local::x'] } }
    expect(mergePatch(a, b)).toEqual({ names: { set: { 'local::a': 'back' }, del: ['local::x'] } })
    const merged = mergePatch(a, b)
    expect(applyPatch(base, merged).names).toEqual(applyPatch(applyPatch(base, a), b).names)
  })
})

describe('review: git output', () => {
  it('splits sections and parses name-status with renames and numstat', () => {
    const text = '\x1ebase\x1eabc\n\x1etip\x1edef\n\x1efiles\x1eD\0gone.txt\0R100\0move.txt\0moved.txt\0A\0sp ace.txt\0M\0src/a.txt\0\x1ecounts\x1e0\t1\tgone.txt\x000\t0\t\0move.txt\0moved.txt\x001\t0\tsp ace.txt\x00-\t-\tsrc/a.txt\0\x1ecommits\x1eabc123\tabc1\tAlice\t1700000000\tfix: a\ttab\0'
    const c = parseCompare(text, 'main', 'feat')
    expect(c.mergeBase).toBe('abc')
    expect(c.tip).toBe('def')
    expect(c.files.map((f) => [f.kind, f.path, f.oldPath])).toEqual([
      ['M', 'src/a.txt', undefined],
      ['D', 'gone.txt', undefined],
      ['R', 'moved.txt', 'move.txt'],
      ['A', 'sp ace.txt', undefined]
    ])
    expect(c.files.find((f) => f.path === 'moved.txt')).toMatchObject({ added: 0, removed: 0 })
    expect(c.files.find((f) => f.path === 'src/a.txt')).toMatchObject({ binary: true })
    expect(c.commits).toEqual([{ sha: 'abc123', short: 'abc1', author: 'Alice', time: 1700000000, subject: 'fix: a\ttab' }])
  })

  it('adds untracked files when comparing with the working tree', () => {
    const c = parseCompare('\x1ebase\x1ea\n\x1efiles\x1eM\0x.py\0\x1euntracked\x1enew.py\0x.py\0', 'main', null)
    expect(c.files.map((f) => `${f.kind} ${f.path}`)).toEqual(['? new.py', 'M x.py'])
  })

  it('reads status in VS Code groups', () => {
    const st = parseStatus({
      staged: 'M\0staged.ts\0M\0both.ts\0R100\0old.ts\0new.ts\0U\0clash.ts\0',
      stagedcounts: '3\t1\tstaged.ts\x001\t1\tboth.ts\x000\t0\t\0old.ts\0new.ts\0',
      unstaged: 'M\0work.ts\0M\0both.ts\0D\0gone.ts\0M\0touched.ts\0U\0clash.ts\0',
      unstagedcounts: '2\t0\twork.ts\x001\t0\tboth.ts\x000\t3\tgone.ts\x000\t0\ttouched.ts\0',
      untracked: 'un.txt\0vendor/lib/\0'
    })
    expect(st.staged.map((f) => `${f.kind} ${f.path}${f.oldPath ? ` <- ${f.oldPath}` : ''}`)).toEqual(['M both.ts', 'R new.ts <- old.ts', 'M staged.ts'])
    // a file only touched (its stat changed, not its content) is not a change; a nested repository is not a file
    expect(st.unstaged.map((f) => `${f.kind} ${f.path}`)).toEqual(['M both.ts', 'D gone.ts', 'M work.ts'])
    expect(st.untracked.map((f) => f.path)).toEqual(['un.txt'])
    expect(st.conflicts.map((f) => f.path)).toEqual(['clash.ts'])
    expect(st.staged.find((f) => f.path === 'staged.ts')).toMatchObject({ added: 3, removed: 1 })
    expect(st.unstaged.find((f) => f.path === 'work.ts')).toMatchObject({ added: 2, removed: 0 })
  })

  it('reads branches, the default branch and worktrees', () => {
    const info = parseInfo(
      '\x1einfo\x1eroot\t/r\nbranch\tfeat\nhead\tabc\ndefault\torigin/main\nupstream\t\n' +
        '\x1erefs\x1erefs/heads/feat\tabc\t1700000100 +0100\twork\nrefs/heads/main\tdef\t1700000000 +0100\tinit\nrefs/remotes/origin/HEAD\tdef\t1 +0000\tx\nrefs/remotes/origin/main\tdef\t1700000000 +0000\tinit\nrefs/tags/v1\tdef\t1 +0000\tt\n' +
        '\x1eworktrees\x1eworktree /r\nHEAD abc\nbranch refs/heads/feat\n\nworktree /r/.claude/worktrees/x\nHEAD 123\ndetached\n\n'
    )
    expect(info).toMatchObject({ root: '/r', branch: 'feat', head: 'abc', defaultBranch: 'origin/main', upstream: undefined })
    expect(info.refs.map((r) => `${r.kind}:${r.short}`)).toEqual(['branch:feat', 'branch:main', 'remote:origin/main', 'tag:v1'])
    expect(info.worktrees).toEqual([
      { path: '/r', head: 'abc', branch: 'feat' },
      { path: '/r/.claude/worktrees/x', head: '123' }
    ])
    expect(defaultBase(info)).toBe('origin/main')
  })

  it('lists repositories below a folder, the one worked in last first', () => {
    const r = parseRepos('/w/ana\tfeat\tabc1234\t1700000000\t1700000500\n/w/tools\tmain\tdef5678\t1700001000\t0\n/w/new\t\t\t\t0\nnoise\n')
    expect(r.map((x) => x.path)).toEqual(['/w/tools', '/w/ana', '/w/new'])
    expect(r[1]).toEqual({ path: '/w/ana', branch: 'feat', head: 'abc1234', active: 1700000500 })
    expect(r[2]).toEqual({ path: '/w/new', branch: undefined, head: undefined, active: 0 })
    expect(repoLabel('/w/ana/src/x', '/w/')).toBe('ana/src/x')
    expect(repoLabel('/w', '/w/ana')).toBe('w')
  })

  it('reads a folder listing from GNU or BSD stat, folders first', () => {
    const gnu = parseDirListing('directory\t4096\t1700000000\t./run\nregular file\t12\t1700000100\t./b.yaml\nregular empty file\t0\t1700000200\t./a.txt\n')
    expect(gnu.entries.map((e) => `${e.dir ? 'd' : 'f'} ${e.name}`)).toEqual(['d run', 'f a.txt', 'f b.yaml'])
    expect(gnu.entries[2]).toEqual({ name: 'b.yaml', dir: false, size: 12, mtime: 1700000100 })
    const bsd = parseDirListing('more 4000\nDirectory\t64\t1\t./out\nRegular File\t3\t2\t./x\ty.txt\n')
    expect(bsd.more).toBe(4000)
    expect(bsd.entries.map((e) => e.name)).toEqual(['out', 'x\ty.txt'])
  })

  it('picks a base as a pull request would', () => {
    const ref = (short: string): GitRef => ({ name: '', short, kind: short.includes('/') ? 'remote' : 'branch', sha: '', time: 0, subject: '' })
    const info = (branch: string | undefined, refs: string[], def?: string, upstream?: string): GitInfo => ({ root: '/r', branch, defaultBranch: def, upstream, refs: refs.map(ref), worktrees: [] })
    expect(defaultBase(info('feat', ['feat', 'main']))).toBe('main')
    expect(defaultBase(info('feat', ['feat', 'master']))).toBe('master')
    // on main itself: what is not pushed yet
    expect(defaultBase(info('main', ['main', 'origin/main'], 'origin/main'))).toBe('origin/main')
    expect(defaultBase(info('dev', ['dev', 'trunk', 'origin/trunk'], 'origin/trunk'))).toBe('origin/trunk')
    expect(defaultBase(info('main', ['main']))).toBe('main')
  })

  it('reads blobs by size, missing ones and ones too large', () => {
    const enc = new TextEncoder()
    const buf = new Uint8Array([...enc.encode('\x1e3\x1e'), 0x1e, 0, 0x41, ...enc.encode('\x1e-\x1e\x1e+999\x1e\x1e0\x1e\x1e2\x1eok')])
    const b = parseBlobs(buf, 100)
    expect(b).toHaveLength(5)
    expect([...b[0].data!]).toEqual([0x1e, 0, 0x41])
    expect(b[1]).toEqual({ size: 0, missing: true })
    expect(b[2]).toEqual({ size: 999, tooBig: true })
    expect(b[3].data).toHaveLength(0)
    expect(new TextDecoder().decode(b[4].data)).toBe('ok')
    expect(looksBinary(b[0].data!)).toBe(true)
  })

  it('keeps the file cache bounded, dropping what was looked at longest ago but never the file shown', () => {
    const blob = (n: number) => ({ size: n, data: new Uint8Array(n) })
    const cache = new Map([['a', blob(4)], ['b', blob(4)], ['c', blob(4)]])
    // a was cached long ago: shown again, it is the newest, and b goes first
    cache.set('d', blob(4))
    touchCache(cache, ['d', 'a'], 12, 400)
    expect([...cache.keys()]).toEqual(['c', 'd', 'a'])
    // too many files: down to the limit
    touchCache(cache, [], 1000, 1)
    expect([...cache.keys()]).toEqual(['a'])
    // one file larger than the whole cache still stays while it is shown
    cache.set('big', blob(50))
    touchCache(cache, ['big'], 10, 400)
    expect([...cache.keys()]).toEqual(['big'])
  })

  it('only lets names and repository paths through', () => {
    for (const ok of ['main', 'origin/feat-x', 'v1.2', 'abc123^', 'HEAD~2', 'a@b', 'issue#12', 'feature/überarbeitung', 'fix!', 'a,b']) expect(validRef(ok)).toBe(true)
    for (const bad of ['', '-x', '--output=/tmp/x', 'a..b', 'a b', 'a\tb', 'a\nb', 'HEAD:secret', 'a\\b']) expect(validRef(bad)).toBe(false)
    expect(isSha('0123456789abcdef0123456789abcdef01234567')).toBe(true)
    expect(isSha('HEAD')).toBe(false)
    expect(validRepoPath('src/a.ts')).toBe(true)
    expect(validRepoPath('a/../../etc')).toBe(false)
    expect(validRepoPath('/etc/passwd')).toBe(false)
    expect(specOf({ kind: 'rev', rev: 'abc', path: 'a b.ts' })).toBe('Gabc:a b.ts')
    expect(specOf({ kind: 'index', path: 'x' })).toBe('Ix')
    expect(specOf({ kind: 'worktree', path: 'x' })).toBe('Wx')
    expect(specOf({ kind: 'empty' })).toBeNull()
  })

  it('builds a tree with compact folders, folders first', () => {
    const t = buildTree(['src/main/remote/kuna.sh', 'src/main/git.ts', 'README.md', 'docs/a.md'], (p) => p)
    expect(t.dirs.map((d) => d.name)).toEqual(['docs', 'src/main'])
    expect(t.dirs[1].dirs.map((d) => d.name)).toEqual(['remote'])
    expect(t.dirs[1].files.map((f) => f.name)).toEqual(['git.ts'])
    expect(t.files.map((f) => f.name)).toEqual(['README.md'])
    expect(comparePaths('src/z/a.ts', 'src/b.ts')).toBeLessThan(0)
  })

  it('writes the review for the agent', () => {
    const on = { anchor: 'cmp:main...feat', context: '`feat` compared with `main`' }
    const msg = reviewMessage([
      { id: '2', path: 'src/b.ts', side: 'new', start: 7, end: 7, text: 'Name this better', code: ['const x = 1'], ...on },
      { id: '1', path: 'src/a.ts', side: 'old', start: 3, end: 5, text: 'Why remove this?\nIt was needed', code: ['a', 'b', 'c'], ...on }
    ])
    expect(msg).toBe(
      [
        'Review comments on `feat` compared with `main`. Please address each one:',
        '',
        '1. src/a.ts:3-5 (removed lines, as they were before the change)',
        '   ```',
        '   a',
        '   b',
        '   c',
        '   ```',
        '   Why remove this?',
        '   It was needed',
        '',
        '2. src/b.ts:7',
        '   ```',
        '   const x = 1',
        '   ```',
        '   Name this better'
      ].join('\n')
    )
  })

  it('says which diff each comment is on when they differ', () => {
    const msg = reviewMessage([
      { id: '1', path: 'a.ts', side: 'new', start: 1, end: 1, text: 'x', code: [], anchor: 'cmp:main...feat', context: '`feat` compared with `main`' },
      { id: '2', path: 'b.ts', side: 'new', start: 2, end: 2, text: 'y', code: [], anchor: 'l:s', context: 'the staged changes' }
    ])
    expect(msg.split('\n').slice(0, 5)).toEqual([
      'Review comments. Please address each one:',
      '',
      '1. a.ts:1 (in `feat` compared with `main`)',
      '   x',
      ''
    ])
    expect(msg).toContain('2. b.ts:2 (in the staged changes)')
  })
})

describe('review: the VS Code look', () => {
  const langs: LanguageInfo[] = [
    { id: 'typescript', extensions: ['.ts'], filenames: [] },
    { id: 'typescriptreact', extensions: ['.tsx'], filenames: [] },
    { id: 'makefile', extensions: ['.mk'], filenames: ['Makefile'] },
    { id: 'dts', extensions: ['.d.ts'], filenames: [] }
  ]

  it('finds a file language as VS Code does', () => {
    expect(languageOf('src/a.ts', langs)).toBe('typescript')
    expect(languageOf('src/A.TSX', langs)).toBe('typescriptreact')
    expect(languageOf('x/Makefile', langs)).toBe('makefile')
    expect(languageOf('types/x.d.ts', langs)).toBe('dts')
    expect(languageOf('a.C', langs, { '*.C': 'cpp' })).toBe('cpp')
    expect(languageOf('a.unknown', langs)).toBeUndefined()
  })

  it('finds icons: name, then longest extension, then language', () => {
    const t: IconTheme = {
      id: 'm',
      file: 'file',
      folder: 'folder',
      folderExpanded: 'folder-open',
      fileNames: { 'package.json': 'npm' },
      fileExtensions: { ts: 'ts', 'test.ts': 'test' },
      folderNames: { src: 'folder-src' },
      folderNamesExpanded: { src: 'folder-src-open' },
      languageIds: { makefile: 'make' }
    }
    expect(fileIcon(t, 'a/package.json')).toBe('npm')
    expect(fileIcon(t, 'a/x.test.ts')).toBe('test')
    expect(fileIcon(t, 'a/x.ts')).toBe('ts')
    expect(fileIcon(t, 'Makefile', 'makefile')).toBe('make')
    expect(fileIcon(t, 'x.zzz')).toBe('file')
    expect(folderIcon(t, 'a/src', false)).toBe('folder-src')
    expect(folderIcon(t, 'a/src', true)).toBe('folder-src-open')
    expect(folderIcon(t, 'a/lib', true)).toBe('folder-open')
  })

  it('reads editor settings with VS Code defaults', () => {
    const e = editorPrefs({ 'editor.fontFamily': 'JetBrains Mono', 'editor.fontSize': 11, 'editor.fontLigatures': true, 'editor.lineHeight': 1.5, 'editor.minimap.enabled': false, 'editor.wordWrap': 'on' })
    expect(e).toMatchObject({ fontFamily: 'JetBrains Mono', fontSize: 11, fontLigatures: true, lineHeight: 17, minimap: false, wordWrap: 'on', renderSideBySide: true, ignoreTrimWhitespace: true })
    expect(editorPrefs({ 'editor.wordWrap': 'nonsense' }).wordWrap).toBe('off')
  })

  it('applies colour customizations, global and for the theme', () => {
    const theme: VscodeTheme = { name: 'GitHub Dark Default', type: 'dark', colors: { 'editor.background': '#000', a: '#1' }, tokenColors: [] }
    const t = customize(theme, { a: '#2', '[GitHub Dark Default]': { 'editor.background': '#111' }, '[Other]': { a: '#3' } }, { comments: '#888', textMateRules: [{ scope: 'x', settings: { foreground: '#f00' } }] })
    expect(t.colors).toEqual({ 'editor.background': '#111', a: '#2' })
    expect(t.tokenColors).toEqual([
      { scope: 'comment', settings: { foreground: '#888' } },
      { scope: 'x', settings: { foreground: '#f00' } }
    ])
  })
})

describe('the iPhone export', () => {
  const proj = (id: string, host: string, extra: object = {}): Project => ({
    id,
    name: id,
    host,
    color: '#4d8dff',
    agentCommand: 'claude',
    folders: [{ id: `${id}-f`, path: '~/work', name: 'work', color: '#ff9f1c', agents: [`${host}::ab12`, 'local::zz99'] }],
    ...extra
  })

  it('reads what ssh -G resolves an alias to', () => {
    const r = parseSshG('host node1\nuser ada\nhostname node1.example.org\nport 22\nproxyjump gate\nuserknownhostsfile ~/.ssh/known_hosts ~/.ssh/known_hosts2\nglobalknownhostsfile /etc/ssh/ssh_known_hosts\n')
    expect(r).toMatchObject({ hostName: 'node1.example.org', user: 'ada', port: 22, proxyJump: 'gate' })
    expect(r?.knownHostsFiles).toEqual(['~/.ssh/known_hosts', '~/.ssh/known_hosts2', '/etc/ssh/ssh_known_hosts'])
    expect(parseSshG('hostname a\nuser b\nport 2222\nproxyjump none\nhostkeyalias cluster\n')).toMatchObject({ port: 2222, proxyJump: undefined, hostKeyAlias: 'cluster' })
    expect(parseSshG('usage: ssh')).toBeNull()
  })

  it('reads one hop of a ProxyJump', () => {
    expect(parseJumpSpec('login')).toEqual({ host: 'login', user: undefined, port: undefined })
    expect(parseJumpSpec('ada@gate.example.org:2222')).toEqual({ host: 'gate.example.org', user: 'ada', port: 2222 })
    expect(parseJumpSpec('ssh://ada@gate:22/')).toEqual({ host: 'gate', user: 'ada', port: 22 })
    expect(parseJumpSpec('-oProxyCommand=x')).toBeNull()
  })

  it('takes the keys out of ssh-keygen -F, hashed names too', () => {
    const out = '# Host gate found: line 3\ngate ssh-ed25519 AAAAC3Nz\n|1|abc=|def= ecdsa-sha2-nistp256 AAAAE2Vj comment\n@revoked gate ssh-rsa AAAAB3\n'
    expect(parseKnownHosts(out)).toEqual(['ssh-ed25519 AAAAC3Nz', 'ecdsa-sha2-nistp256 AAAAE2Vj'])
  })

  const hosts = [{ alias: 'node1', hostName: 'node1.example.org', user: 'ada', port: 22, jump: 'gate' }, { alias: 'gate', hostName: 'gate.example.org', user: 'ada', port: 22 }]

  it('leaves this Mac and its agents out', () => {
    const e = makeExport(
      { projects: [proj('a', 'node1'), proj('b', 'local')], names: { 'node1::ab12': 'Fit', 'local::zz99': 'Here' }, hidden: { 'local::cc-1234abcd': 5 }, theme: 'muon' },
      hosts,
      { 'gate.example.org': ['ssh-ed25519 AAAA'] },
      1700000000.7
    )
    expect(e.projects.map((p) => p.id)).toEqual(['a'])
    expect(e.projects[0].folders[0].agents).toEqual(['node1::ab12'])
    expect(e.names).toEqual({ 'node1::ab12': 'Fit' })
    expect(e.hidden).toEqual({})
    expect(e.exportedAt).toBe(1700000000)
  })

  it('takes from a file only what an export holds', () => {
    expect(() => parseExport('nope')).toThrow(/not a Kuna export/)
    expect(() => parseExport('{"version":1}')).toThrow(/not a Kuna export/)
    expect(() => parseExport('{"kuna":"iphone","version":2}')).toThrow(/newer Kuna/)
    const e = parseExport(
      JSON.stringify({
        kuna: 'iphone',
        version: 1,
        exportedAt: 5,
        projects: [proj('a', 'node1', { color: 'red', evil: 1, icon: 'μ' }), proj('b', 'local'), proj('c', '-oProxyCommand=x')],
        names: { 'node1::ab12': 'Fit', 'not a key': 'x' },
        hidden: { 'node1::cc-1234abcd': 9, 'node1::ab12': 'soon' },
        theme: 'muon',
        hosts: [...hosts, { alias: 'bad host', hostName: 'x', user: 'y' }, { alias: 'lost', hostName: 'x', user: 'y', port: 99999, jump: 'nowhere' }],
        hostKeys: { 'gate.example.org': ['ssh-ed25519 AAAA', 'rm -rf /', 7] }
      })
    )
    expect(e.projects.map((p) => p.id)).toEqual(['a'])
    expect(e.projects[0]).not.toHaveProperty('evil')
    expect(e.projects[0].color).toBe('#4d8dff')
    expect(e.projects[0].icon).toBe('μ')
    expect(e.names).toEqual({ 'node1::ab12': 'Fit' })
    expect(e.hidden).toEqual({ 'node1::cc-1234abcd': 9 })
    expect(e.hosts.map((h) => h.alias)).toEqual(['node1', 'gate', 'lost'])
    expect(e.hosts[2].port).toBe(22)
    expect(e.hosts[2].jump).toBeUndefined()
    expect(e.hostKeys).toEqual({ 'gate.example.org': ['ssh-ed25519 AAAA'] })
  })

  it('updates what came from the Mac and keeps what was made on the phone', () => {
    const first = mergeImport(emptyPhoneState(), makeExport({ projects: [proj('a', 'node1'), proj('gone', 'node1')], theme: 'muon' }, hosts, { x: ['ssh-ed25519 A'] }, 10))
    expect(first.theme).toBe('muon')
    const phone: PhoneState = {
      ...first,
      theme: 'black',
      themeChosen: true,
      projects: [{ ...first.projects[0], collapsed: true }, first.projects[1], proj('mine', 'hpc')],
      hosts: [...first.hosts, { alias: 'hpc', hostName: 'hpc.example.org', user: 'ada', port: 22 }],
      names: { 'hpc::ab12': 'Mine' },
      hostKeys: { ...first.hostKeys, x: ['ssh-ed25519 A', 'ecdsa-sha2-nistp256 B'] },
      places: { hpc: ['~/plots'] }
    }
    const next = mergeImport(phone, makeExport({ projects: [proj('a', 'node1', { name: 'Renamed' })], names: { 'node1::ab12': 'Fit' }, theme: 'tracker' }, [hosts[1], hosts[0]], { x: ['ssh-ed25519 A'] }, 20))
    expect(next.projects.map((p) => [p.id, p.name, p.collapsed])).toEqual([['a', 'Renamed', true], ['mine', 'mine', undefined]])
    expect(next.hosts.map((h) => h.alias)).toEqual(['gate', 'node1', 'hpc'])
    expect(next.names).toEqual({ 'hpc::ab12': 'Mine', 'node1::ab12': 'Fit' })
    expect(next.theme).toBe('black')
    expect(next.hostKeys.x).toEqual(['ssh-ed25519 A', 'ecdsa-sha2-nistp256 B'])
    expect(next.fromMac).toEqual({ projects: ['a'], hosts: ['gate', 'node1'] })
    expect(next.importedAt).toBe(20)
    expect(next.places).toEqual({ hpc: ['~/plots'] })
  })

  it('trusts a known key, refuses a changed one, asks about a type it never saw', () => {
    expect(hostKeyVerdict(undefined, 'ssh-ed25519 A')).toBe('ask')
    expect(hostKeyVerdict(['ssh-ed25519 A'], 'ssh-ed25519 A')).toBe('trusted')
    expect(hostKeyVerdict(['ssh-ed25519 A'], 'ssh-ed25519 B')).toBe('changed')
    expect(hostKeyVerdict(['ssh-rsa A'], 'ssh-ed25519 B')).toBe('ask')
    expect(knownHostsName({ hostName: 'h', port: 22 })).toBe('h')
    expect(knownHostsName({ hostName: 'h', port: 2222 })).toBe('[h]:2222')
    expect(knownHostsName({ hostName: 'h', port: 2222, keyName: 'cluster' })).toBe('cluster')
  })
})

describe('the conversation the iPhone shows', () => {
  const line = (o: object): string => `${JSON.stringify(o)}\n`
  const said = (uuid: string, content: unknown[], extra: object = {}): string => line({ type: 'assistant', uuid, timestamp: '2026-01-02T03:04:05Z', message: { model: 'claude-x', content }, ...extra })

  it('turns a transcript into rows', () => {
    const log = new ChatLog()
    log.feed(
      line({ type: 'user', uuid: 'u1', message: { content: 'Fit the signal region' } }) +
        line({ type: 'user', uuid: 'u0', isMeta: true, message: { content: 'caveat' } }) +
        line({ type: 'user', uuid: 'u2', message: { content: '<system-reminder>x</system-reminder>' } }) +
        said('a1', [{ type: 'thinking', thinking: 'Which region?' }, { type: 'text', text: 'On it.' }]) +
        said('a2', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'python fit.py', description: 'Run the fit' } }]) +
        said('a3', [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/w/fit.py' } }], { isSidechain: true }) +
        line({ type: 'user', uuid: 'u3', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'boom', is_error: true }] } }) +
        said('a4', [{ type: 'tool_use', id: 't3', name: 'AskUserQuestion', input: { questions: [{ question: 'Which binning?', options: [{ label: 'Coarse' }, { label: 'Fine' }] }] } }]) +
        line({ type: 'user', uuid: 'u4', message: { content: '<command-name>/compact</command-name><command-args>keep the plots</command-args>' } }) +
        line({ type: 'system', uuid: 's1', subtype: 'compact_boundary', compactMetadata: { preTokens: 9, postTokens: 3 } }) +
        line({ type: 'user', uuid: 'u5', isCompactSummary: true, message: { content: 'This session is being continued' } })
    )
    expect(log.items().map((i) => [i.kind, i.text])).toEqual([
      ['user', 'Fit the signal region'],
      ['thinking', 'Which region?'],
      ['assistant', 'On it.'],
      ['tool', 'Run the fit'],
      ['question', 'Which binning?'],
      ['user', '/compact keep the plots'],
      ['note', 'The conversation was compacted here.']
    ])
    expect(log.items()[3]).toMatchObject({ tool: 'Bash', state: 'error', at: 1767323045 })
    expect(log.items()[4]).toMatchObject({ options: ['Coarse', 'Fine'], state: 'running' })
    // the same pass keeps the details
    expect(log.details()).toMatchObject({ model: 'claude-x', lastPrompt: 'This session is being continued' })
    expect(log.items(2).map((i) => i.kind)).toEqual(['user', 'note'])
  })

  it('tells a usage limit and a failed request from what the agent said', () => {
    const log = new ChatLog()
    log.feed(
      said('a', [{ type: 'text', text: "You've hit your 5-hour limit · resets 5:40pm" }], { isApiErrorMessage: true, error: 'rate_limit' }) +
        said('b', [{ type: 'text', text: 'API Error: 529' }], { isApiErrorMessage: true, error: 'server_error' }) +
        said('c', [{ type: 'text', text: 'Back.' }])
    )
    expect(log.items().map((i) => i.kind)).toEqual(['limit', 'error', 'assistant'])
  })

  it('closes a question when its answer arrives', () => {
    const log = new ChatLog()
    log.feed(said('a', [{ type: 'tool_use', id: 't', name: 'AskUserQuestion', input: { questions: [{ question: 'Go?', options: ['Yes', 'No'] }] } }]))
    log.feed(line({ type: 'user', uuid: 'u', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'Yes' }] } }))
    expect(log.items()[0]).toMatchObject({ kind: 'question', state: 'done' })
  })
})

describe('tool calls in a row, as one row', () => {
  const tool = (id: string, name: string, state: ChatItem['state'] = 'done'): ChatItem => ({ id, kind: 'tool', tool: name, text: id, state })
  const row = (id: string, kind: ChatItem['kind']): ChatItem => ({ id, kind, text: id })

  it('folds a run of calls, with the thinking between them', () => {
    const folded = foldTools([row('u', 'user'), tool('a', 'Bash'), row('t', 'thinking'), tool('b', 'Bash'), tool('c', 'Bash', 'error'), row('t2', 'thinking'), row('r', 'assistant')])
    expect(folded.map((i) => i.kind)).toEqual(['user', 'tools', 'thinking', 'assistant'])
    expect(folded[1]).toMatchObject({ id: 'a:tools', text: 'Ran 3 shell commands · 1 failed', state: 'error' })
    expect(folded[1].items?.map((i) => i.id)).toEqual(['a', 't', 'b', 'c'])
  })

  it('leaves a single call, and calls apart, as they are', () => {
    const items = [tool('a', 'Bash'), row('r', 'assistant'), tool('b', 'Read'), row('t', 'thinking')]
    expect(foldTools(items)).toEqual(items)
  })

  it("uses Claude Code's words, running while one runs", () => {
    expect(toolsSummary([tool('a', 'Read'), tool('b', 'Read'), tool('c', 'Grep'), tool('d', 'Glob')])).toBe('Read 2 files, searched for 2 patterns')
    expect(toolsSummary([tool('a', 'Bash'), tool('b', 'Bash', 'running')])).toBe('Running 2 shell commands…')
    expect(toolsSummary([tool('a', 'Edit'), tool('b', 'Write'), tool('c', 'WebFetch'), tool('d', 'WebFetch'), tool('e', 'Task')])).toBe('Edited 2 files, called WebFetch 2 times, ran 1 agent')
    expect(foldTools([tool('a', 'Bash'), tool('b', 'Bash', 'running')])[0].state).toBe('running')
  })
})

describe('markdown as blocks, for the phone', () => {
  it('reads lists, tables, quotes, code and math as flat blocks', () => {
    const b = markdownBlocks(
      ['# Title', '', 'A **bold** and `code` line', 'goes on &amp; on, see [docs](https://x.org) and [no](javascript:1). $m_{\\gamma\\gamma}$ costs $5.', '', '1. one', '   - [x] done', '   - [ ] todo', '2. two', '', '   more', '', '> quoted', '', '| a | b |', '|:--|--:|', '| ~~c~~ | *d* |', '', '```py', 'x = 1', '```', '', '$$', 'a\\to b', '$$', '', '---'].join('\n')
    )
    expect(b.map((x) => `${x.kind}${x.depth}${x.quote}${x.mark ?? ''}`)).toEqual(['h00', 'p00', 'p101.', 'p20☑', 'p20☐', 'p102.', 'p10', 'p01', 'table00', 'code00', 'math00', 'rule00'])
    expect(b[0]).toMatchObject({ level: 1, spans: [{ t: 'Title' }] })
    expect(b[1].spans).toEqual([
      { t: 'A ' },
      { t: 'bold', b: true },
      { t: ' and ' },
      { t: 'code', c: true },
      { t: ' line goes on & on, see ' },
      { t: 'docs', href: 'https://x.org' },
      { t: ' and no. ' },
      { t: 'm_γγ', m: true },
      { t: ' costs $5.' }
    ])
    expect(b[8]).toMatchObject({ align: ['left', 'right'], head: [[{ t: 'a' }], [{ t: 'b' }]], rows: [[[{ t: 'c', s: true }], [{ t: 'd', i: true }]]] })
    expect(b[9]).toMatchObject({ text: 'x = 1', lang: 'py' })
    expect(b[10].text).toBe('a → b')
  })

  it('makes the files a reply names links, in text, code and tables', () => {
    const b = linkFiles(markdownBlocks('The plot is in `plots/mass.png`, the pulls in plots/pulls.pdf.\n\n| f |\n|--|\n| ~/talk.pdf |\n\nsee [x.pdf](https://x.org/x.pdf)'))
    expect(b[0].spans).toEqual([
      { t: 'The plot is in ' },
      { t: 'plots/mass.png', c: true, href: 'kuna-file:plots%2Fmass.png' },
      { t: ', the pulls in ' },
      { t: 'plots/pulls.pdf', href: 'kuna-file:plots%2Fpulls.pdf' },
      { t: '.' }
    ])
    expect(b[1].rows?.[0][0]).toEqual([{ t: '~/talk.pdf', href: 'kuna-file:~%2Ftalk.pdf' }])
    expect(b[2].spans).toEqual([{ t: 'see ' }, { t: 'x.pdf', href: 'https://x.org/x.pdf' }])
    expect(linkFiles([{ kind: 'p', depth: 0, quote: 0, spans: [{ t: 'nothing here' }] }])[0].spans).toEqual([{ t: 'nothing here' }])
  })

  it('keeps what it does not know as text', () => {
    expect(markdownBlocks('<details>x</details>')[0].spans?.map((s) => s.t).join('')).toContain('details')
    expect(markdownBlocks('')).toEqual([])
  })
})

describe('line diff', () => {
  const show = (rows: DiffRow[]): string => rows.map((r) => `${r.kind === 'same' ? ' ' : r.kind === 'add' ? '+' : '-'}${r.old ?? ''}:${r.new ?? ''} ${r.text}`).join('\n')
  const apply = (rows: DiffRow[]): [string[], string[]] => [rows.filter((r) => r.kind !== 'add').map((r) => r.text), rows.filter((r) => r.kind !== 'del').map((r) => r.text)]

  it('numbers what stayed, went and came', () => {
    expect(show(diffLines(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd', 'e']))).toBe(' 1:1 a\n-2: b\n+:2 x\n 3:3 c\n 4:4 d\n+:5 e')
    expect(show(diffLines([], ['a']))).toBe('+:1 a')
    expect(show(diffLines(['a'], []))).toBe('-1: a')
    expect(diffLines(['a'], ['a']).every((r) => r.kind === 'same')).toBe(true)
  })

  it('gives back both texts, whatever they are', () => {
    let seed = 7
    const rnd = (n: number): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n
    for (let round = 0; round < 200; round++) {
      const a = Array.from({ length: rnd(30) }, () => 'l' + rnd(6))
      const b = Array.from({ length: rnd(30) }, () => 'l' + rnd(6))
      const rows = diffLines(a, b)
      expect(apply(rows)).toEqual([a, b])
      expect(rows.filter((r) => r.kind !== 'add').map((r) => r.old)).toEqual(a.map((_, i) => i + 1))
      expect(rows.filter((r) => r.kind !== 'del').map((r) => r.new)).toEqual(b.map((_, i) => i + 1))
    }
  })

  it('does not hang on two long unrelated files', () => {
    const a = Array.from({ length: 5000 }, (_, i) => `a${i}`)
    const b = Array.from({ length: 5000 }, (_, i) => `b${i}`)
    expect(apply(diffLines(a, b))).toEqual([a, b])
  })

  it('folds what did not change, away from the changes', () => {
    const a = Array.from({ length: 30 }, (_, i) => `l${i}`)
    const b = a.map((l, i) => (i === 15 ? 'changed' : l))
    const parts = foldUnchanged(diffLines(a, b), 2)
    expect(parts.map((p) => ('rows' in p ? `rows ${p.rows.length}` : `folded ${p.folded.length}`))).toEqual(['folded 13', 'rows 6', 'folded 12'])
    expect(splitLines('a\r\nb\n')).toEqual(['a', 'b'])
    expect(splitLines('')).toEqual([])
  })
})

describe("a pane's history for the phone", () => {
  const E = '\x1b'
  const reply = (size: number, rows: number, cols: number, lines: string[]): string => `${size} ${rows} ${cols} 100000\n${lines.join('\n')}\n`
  const palette = { foreground: '#eeeeee', background: '#000000', red: '#ff0000', brightGreen: '#00ff00' }

  it('reads colours, and a pen that carries over lines', () => {
    const back = new Scrollback()
    const u = back.feed(reply(2, 2, 40, [`${E}[1;31mbold red`, `still${E}[0m plain ${E}[38;5;196mcube${E}[38;2;1;2;3mrgb${E}[7minv`, `${E}[0;92mscreen${E}[m`, '']), palette)
    expect(u.refetch).toBe(false)
    expect(u.keep).toBe(0)
    expect(u.add.text).toBe('bold red\nstill plain cubergbinv')
    const runs: [string, object][] = []
    for (let i = 0, at = 0; i < u.add.runs.length; i += 2) {
      runs.push([u.add.text.slice(at, at + u.add.runs[i]), u.styles[u.add.runs[i + 1]]])
      at += u.add.runs[i]
    }
    expect(runs).toEqual([
      ['bold red', { fg: '#ff0000', bold: true }],
      ['\n', {}],
      ['still', { fg: '#ff0000', bold: true }],
      [' plain ', {}],
      ['cube', { fg: '#ff0000' }],
      ['rgb', { fg: '#010203' }],
      ['inv', { fg: '#000000', bg: '#010203' }]
    ])
    expect(u.screen.text).toBe('screen\n')
    expect(u.styles[u.screen.runs[1]]).toEqual({ fg: '#00ff00' })
    expect([u.size, u.cols]).toEqual([2, 40])
  })

  it('goes on from where the lines that came are found, and says when they are not', () => {
    const back = new Scrollback()
    const lines = (from: number, to: number): string[] => Array.from({ length: to - from }, (_, i) => `line ${from + i}`)
    back.feed(reply(50, 1, 40, [...lines(0, 50), 'screen']), palette)
    const held = lines(0, 50).join('\n').length
    // nothing new
    expect(back.feed(reply(50, 1, 40, [...lines(30, 50), 'screen']), palette)).toMatchObject({ refetch: false, keep: held, add: { text: '' } })
    // ten more lines: only they are added
    const more = back.feed(reply(60, 1, 40, [...lines(30, 60), 'screen']), palette)
    expect(more.keep).toBe(held)
    expect(more.add.text).toBe(lines(50, 60).join('\n'))
    // the pane got taller and took five lines back
    const back5 = back.feed(reply(55, 6, 40, [...lines(30, 55), ...lines(55, 60), 'screen']), palette)
    expect(back5).toMatchObject({ refetch: false, keep: lines(0, 55).join('\n').length, add: { text: '' } })
    expect(back5.screen.text.split('\n').length).toBe(6)
    // too much happened since: what came starts after what is held
    expect(back.feed(reply(500, 1, 40, [...lines(400, 500), 'screen']), palette).refetch).toBe(true)
    // another width: tmux wrapped every line anew
    expect(back.feed(reply(55, 1, 30, [...lines(30, 55), 'screen']), palette).refetch).toBe(true)
    const anew = back.feed(reply(55, 1, 30, [...lines(0, 55), 'screen']), palette)
    expect(anew).toMatchObject({ refetch: false, keep: 0 })
    expect(anew.add.text.split('\n').length).toBe(55)
  })
})
