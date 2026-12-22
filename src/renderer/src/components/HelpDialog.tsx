import { closeOverlay, useOverlayKeys } from './Overlays'

const SECTIONS: { title: string; keys: [string, string][] }[] = [
  {
    title: 'Moving around',
    keys: [
      ['↑ ↓', 'move in the sidebar'],
      ['→ / ←', 'from the sidebar into the tabs and back'],
      ['← → ↑ ↓', 'move between tabs'],
      ['⌘1 … ⌘9', 'jump to tab'],
      ['⇧⌘Enter', 'zen: the agent alone, larger, to read; again or Esc to leave (← → the others, ⌘+ ⌘− text size, ⌘[ ⌘] width)'],
      ['⌥ arrows', 'move the pane that way, swapping it with the one there'],
      ['⇧⌘← / ⇧⌘→', 'move the tab left / right'],
      ['⌘S', 'hide or show the left sidebar (← from the first pane peeks)'],
      ['⌘B', 'hide or show the right inspector (→ from the last pane peeks)'],
      ['⇧⌘N · ⇧⌘W', 'new window · close it (its agents keep running)'],
      ['⌘← / ⌘→', 'the previous / next window'],
      ['⌥⌘← / ⌥⌘→', 'carry the pane to the previous / next window']
    ]
  },
  {
    title: 'Agents',
    keys: [
      ['type', 'on a folder: write a task for a new agent'],
      ['type, Enter', 'in the sidebar: start an agent in the selected folder (↑ ↓ pick it, ← → move in the text)'],
      ['Enter', 'nothing typed: roll a project/folder out or in · on an agent: open it'],
      ['type', 'on a tab: write to the agent (arrows edit the text)'],
      ['Enter', 'send and return to navigation (after /model, /config…: once its panel is closed)'],
      ['⇧Enter', 'new line in the message'],
      ['Esc', "for the agent: closes Claude Code's menus, /usage (not while it works)"],
      ['Esc Esc', 'stop typing and clear what you typed'],
      ['⌘← ⌘→', 'while typing: start / end of the line'],
      ['1 … 9', 'answer a permission prompt'],
      ['⇧Tab', "cycle the agent's permission mode"],
      ['⌘V', 'paste: into the launch box (sidebar) or the agent (pane)'],
      ['⌘.', 'interrupt the agent (sends Esc)'],
      ['⌘R', 'rename the selected project (its colour and icon too), folder or agent'],
      ['⇧⌘R', 'resume an exited agent’s conversation'],
      ['⌘W', 'close the tab — the agent keeps running; back to where you opened it'],
      ['Ctrl+X Ctrl+X', 'in navigation: kill the agent · a background session: stop it and `claude rm` it'],
    ]
  },
  {
    title: 'Looking at things',
    keys: [
      ['Space', "plots, PDFs, HTML pages and Markdown files of the agent's latest reply"],
      ['click · Esc', 'in the preview: a page takes the keys, Esc gives them back'],
      ['⌘click', 'a web address: your browser (⇧⌘click in a terminal: the page in the preview); a file a terminal names: that file there'],
      ['→ / ←', 'the file after / before (→ keeps going into earlier replies)'],
      ['⌘Enter · ⌘W', 'in the preview: another file beside this one · close it'],
      ['⌥ arrows', 'in the preview: the file beside, above, below'],
      ['Tab', 'in the preview: ↑ ↓ walk the list of files, or scroll the file'],
      ['⌘+ ⌘− ⌘0', 'zoom in, out, fit (or pinch; drag to pan)'],
      ['Enter', 'in the preview: write to the agent · Enter sends, Esc Esc back to the files'],
      ['⇧⌘C', 'in the preview: copy the file’s path'],
      ['right-click', 'in the preview: copy the PNG or PDF itself (of several pages: the one under the pointer)'],
      ['⌘P', 'in the preview: the file’s path, into your message'],
      ['PgUp PgDn', 'scroll the agent’s conversation a page, as the wheel does'],
      ['⌘O · ⌘S', 'in the preview: open in Preview · save to Downloads'],
      ['⌘U', 'in the preview and the files: a Markdown file as source or rendered'],
      ['⌥ drag', 'select text in an agent; copied when you let go, ⌘C too'],
      ['⇧⌘E', "browse the files of the agent's folder (or of the selected folder), coloured as in VS Code; ⌘S downloads the file"],
      ['⌘K', 'browse skills, agents, commands and CLAUDE.md'],
      ['⌘,', 'settings: colour scheme, fonts, project strip, sizes']
    ]
  },
  {
    title: 'Reviewing changes',
    keys: [
      ['⌘G', "review the agent's (or folder's) changes against a base branch, as a PR"],
      ['⌘B · ⇧⌘B', 'in the review: pick the base · the head (or the working tree)'],
      ['⌘O', 'in the review: another repository in the agent’s folder'],
      ['Tab · ⌘1–5', 'in the review: Changes, Uncommitted, Files, Commits, the agent’s Folder'],
      ['→ · Esc', 'in the review: into the diff · back to the files'],
      ['C · ⌘Enter', 'in the diff: comment on the selected lines · add it'],
      ['⌘Enter', 'in the review: send all comments to the agent'],
      ['N · P', 'in the diff: next / previous change'],
      ['⌘P · ⌘J · ⌘U', 'in the review: find a file · the agent · inline or side by side']
    ]
  },
  {
    title: 'Projects',
    keys: [
      ['⌘N', 'new project (this Mac or an SSH host)'],
      ['⌘O', 'add a folder to the selected project'],
      ['⌘T', 'a terminal: on an agent in its directory, on a folder in the folder (exit closes it)'],
      ['⌥↑ / ⌥↓', 'move a project, folder or agent up or down (⇧ too, or drag it)'],
      ['⌘⌫', 'remove the selected folder or project'],
      ['drag', 'a pane header onto another pane swaps them; panel edges resize']
    ]
  }
]

export function HelpDialog(): React.JSX.Element {
  useOverlayKeys((ev) => {
    if (ev.key === 'Enter' || ev.key === '?' || (ev.metaKey && ev.key === '/')) {
      closeOverlay()
      return true
    }
    return false
  })
  return (
    <div className="scrim" onMouseDown={closeOverlay}>
      <div className="dialog wide help" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Keyboard</h2>
        <div className="help-grid">
          {SECTIONS.map((s) => (
            <section key={s.title}>
              <h3>{s.title}</h3>
              <dl>
                {s.keys.map(([k, v], i) => (
                  <div key={i}>
                    <dt>
                      <kbd>{k}</kbd>
                    </dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
