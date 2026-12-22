# Keyboard

![Every shortcut, as ⌘/ shows them](images/doc-help.png)

Kuna has two modes. The status bar's left corner always says which one you are in.

- **navigate** — arrows move between the sidebar and the panes. Nothing you press reaches an agent.
- **typing** — every key goes to the focused agent, exactly as in a terminal. The pane gets a violet border.

You enter typing mode by starting to type on a pane (or pressing Enter on it). You leave it by sending (**Enter**) or abandoning (**Esc Esc**).

Launching works the same way from the sidebar: start typing with a folder selected and the text goes into the launch box under the sidebar; **Enter** starts a new agent with it; if it can't start (the host is unreachable, `claude` fails), the text goes back into the box. While the box has text, **← →** move through it and **↑ ↓** between its lines (⌥ and ⌘ arrows jump by word and line, ⇧ arrows select); **↑ ↓** past the first or last line pick the folder: the text stays in the box and the agent starts in the folder that is selected when you press Enter. Backspace edits the box from the sidebar too.

## Moving around

| Keys | Where | Does |
| --- | --- | --- |
| ↑ ↓ | sidebar | move the selection |
| → | sidebar | jump into the panes |
| ← | sidebar | go to the parent row (arrows never roll projects or folders out or in: Enter, Space or a click does) |
| ← → ↑ ↓ | panes | move between panes; ← from the leftmost pane returns to the sidebar (a hidden sidebar slides in, and hides again when you go back → or open an agent with Enter; Esc too); → from the rightmost pane likewise slides in a hidden right panel with the agent's details, until ←, Esc or any other key |
| ⌘1 … ⌘9 | anywhere | focus pane n |
| ⌥← ⌥→ ⌥↑ ⌥↓ | panes | move the focused pane that way, swapping it with the pane there; keep ⌥ held and press again to carry it further (while typing, ⌥← ⌥→ still jump by words) |
| ⇧⌘← / ⇧⌘→ | panes | move the focused pane left / right |
| ⇧⌘Enter | pane or agent row | zen mode: the agent alone, its text a little (15%) larger, in a column of 160 characters in the middle of the window, to read; again, or a single Esc, to go back to the panes (while a question or panel is on the agent's screen, or while typing, Esc is the agent's as on a pane). The other panes stay open behind it. In zen ← ↑ / → ↓ (and ⌘1–9) show the previous / next agent, ⌘+ ⌘− change zen's text size and ⌘[ ⌘] its width, both kept for every agent in zen and apart from the panes', typing and Enter work as on a pane. Going to the sidebar shows the panes again; coming back is zen again |
| ⌘S | anywhere | hide or show the left sidebar (and launch box) |
| ⌘B | anywhere | hide or show the right inspector (⌘I works too) |

## Windows

Each window has its own panes; the sidebar is the same in all of them. An agent has one pane across all windows: Enter on an agent that is open in another window goes to that window and its pane.

| Keys | Where | Does |
| --- | --- | --- |
| ⇧⌘N | anywhere | new window, with no panes and the same row selected (also Window → New Window) |
| ⌘← / ⌘→ | navigate | the previous / next window, where you left it, in navigate. Windows go left to right on screen (then top to bottom, then the order they were opened) and the order wraps around. While typing, and in the launch box with text in it, ⌘← ⌘→ stay start / end of the line |
| ⌥⌘← / ⌥⌘→ | panes | carry the focused pane to the previous / next window; the focus goes with it |
| ⇧⌘W | anywhere | close the window: its panes close, the agents keep running. Closing the last one quits Kuna |

The status bar shows which window you are in ("2/3") when there are several, and a window's title (in the Window menu and Mission Control) is the agent of its focused pane. The windows open at quit come back at the next launch, in their places, with their panes; one you closed before quitting does not. A notification goes to the window that has the agent's pane, or opens it in the window you used last.

## Agents

| Keys | Where | Does |
| --- | --- | --- |
| *type* | folder or agent selected | start writing a task for a **new** agent in that folder |
| Enter | sidebar, something typed | start the agent in the selected folder (the box clears) |
| Enter | project or folder, nothing typed | roll it out or in |
| Enter | agent in the sidebar | open it in a pane (or focus its pane) |
| ⌫ | sidebar or launch box | delete from the launch box (⌥⌫ a word, ⌘⌫ the line) |
| *type* | pane | typing mode: the keys go to the agent; arrows edit the text |
| Enter | pane, navigate | typing mode without typing anything (e.g. to use the agent's menus) |
| Enter | typing | send, and return to navigate. When Enter is not the whole story, typing mode stays: a slash command that opens a panel (`/model`, `/config`, `/resume`) keeps it while the panel is open, so ↑ ↓ and Enter pick in it, and so do several questions in a row, until none is left on screen. Picking or closing the panel (Esc) returns to navigate |
| ⇧Enter | typing / launch box | new line |
| Esc | panes, typing | Esc for the agent: closes Claude Code's menus and panels such as `/usage` (kept while it is working, where it would interrupt) |
| Esc Esc | typing | leave typing mode and erase what you typed this time |
| ⌘← ⌘→ | typing | jump to the start / end of the line (sent as Ctrl+A / Ctrl+E); ⌥← ⌥→ jump by words |
| Esc Esc | launch box | discard the draft |
| 1 … 9 | pane that needs you | answer a numbered permission prompt without entering typing mode |
| PageUp PageDown | pane, navigate or typing | scroll the agent's conversation a page up or down, as the mouse wheel does; back at the bottom it is live again, and typing, Enter or Esc return there first |
| ⇧Tab | pane, navigate | cycle Claude Code's permission mode (ask → accept edits → plan …) |
| ⌘V | sidebar · pane | paste: in the sidebar into the launch box (to start an agent with it), on a pane into the agent |
| ⌘. | anywhere | interrupt the agent (sends Esc to it) |
| ⌘R | anywhere | rename the selected project, folder or agent (the agent in the focused pane); ⌘E too |
| ⇧⌘R | Kuna agent that exited | resume its conversation (`claude --resume`) in a fresh agent |
| ⇧⌘R | Claude background session | `claude respawn` (restart on the current Claude version); on a stopped one, reopen it |
| ⌘W | pane | close the pane; the agent keeps running. Focus goes back to where you opened it from (the sidebar row or the pane) if you went nowhere else in between |
| Ctrl+X Ctrl+X | pane or sidebar agent, navigate | Kuna agent: kill it. Background session: `claude stop` and `claude rm`, no question: it is gone from `claude agents` too and its worktree is deleted when that is safe (`claude rm` refuses one with unpushed work, and the session stays). The conversation is kept: `claude --resume` lists it. Its pane closes in whichever window has it. While typing (and in the launch box) Ctrl+X is the agent's, as in a terminal |

A single **Esc** goes to the agent, on a pane or while typing, as in a terminal: it closes Claude Code's menus and panels (`/config`, `/usage`, the slash-command list) and answers "no" to a permission prompt. While the agent is working Kuna keeps it, since in Claude Code it would interrupt the turn (use **⌘.** when you do want to interrupt), unless a panel or question is on its screen, which takes the Esc instead. In tmux scroll mode Esc leaves scroll mode. A second Esc right after the first leaves typing mode; while a panel is open every Esc goes to it (`/config` takes two: one clears its search, the next closes it).

## Looking at things

| Keys | Does |
| --- | --- |
| Space | preview the plots, PDFs, HTML pages and Markdown files of the agent's latest reply, fitted to the window: slides first, then diagrams, plots and Markdown, rendered as a page with its pictures, LaTeX math (`$…$`, `$$…$$`) and Mermaid diagrams (newest reply first, in the order the reply names them). An HTML page (an artifact, a dashboard, an interactive plot) runs live, so you can click, hover and play with it. A pane's header counts them ("1 html 2 pdf 3 img 1 md"); clicking the count opens them too. The files fill the left, up to six side by side; on the right are the list of files by kind, each kind with its own mark and colour: Slides (a PDF of more than one page), Diagrams and Plots (a single-page PDF or an image), Markdown, Pages. The kinds are rolled in until you click one. A figure is a diagram when its name or its folder's says so (`diagram`, `flowchart`, `schematic`, `sketch`, `workflow`, `pipeline`, `architecture`, `feynman`, `tikz`) or when a drawing program made the PDF (LaTeX and TikZ, Graphviz, draw.io, Inkscape, Typst, a browser) and no plotting program did (Matplotlib, ROOT, gnuplot, R); an image goes with the PDF of the same name beside it; anything else is a plot. A PDF sits under PDFs for the moment it takes to read its pages and, under it, the agent itself, its own terminal as on its pane. Every file says where it lives: `folder` (among the files of the agent's folder), `.claude` (plans, memory, skills), `tmp` or `outside` |
| → / ← | the file after / before in the list, in the file that has the keys; also through kinds that are rolled in (the kind of the file in view is marked); past the last one, → loads an earlier reply's files, and the folder scan comes last (the button under the list does that at once). A click in the list shows that file |
| ⌘Enter | another file beside this one: the next in the list that is not shown yet. ⌘click in the list, or a file dragged from the list onto the files, opens that one beside |
| ⌥← ⌥→ ⌥↑ ⌥↓ | the file beside, above or below takes the keys (a click on it does too) |
| ⌘W | close the file that has the keys (its **×**); the last one closes the viewer |
| ↑ ↓, PgUp PgDn | scroll the file (PDF pages, zoomed plots); the wheel over the agent scrolls its conversation |
| Tab, *a click on the list* | ↑ ↓ are the list's: the file above / below. Tab again, or a click on a file, and they scroll the file. The blue edge is around whichever has them |
| Enter | give the keyboard to the agent (a click on it does too): what you type goes into its own input box. On a stopped background session Enter brings it back first |
| Enter, *writing to the agent* | send it (Claude Code queues it if the agent is mid-turn) and the keyboard is the files' again (after a slash command that opens a panel, such as `/model`, once the panel is closed, as on a pane); ⇧Enter new line |
| Esc Esc, *writing to the agent* | back to the files, and what you typed is taken out. A single Esc goes to the agent, as on a pane; while it shows a question, a permission prompt or a panel (`/config`, `/usage`, `/model`) every Esc goes to it |
| ⌘P | the path of the file that has the keys, into what you are writing (so does dragging a file onto the agent) |
| ⇧⌘C | copy the file's full path (also: a click on the path in the file's header, a right-click in the list) |
| *right-click the file* | copy the file itself, to paste into slides, a document or a message: a PNG or JPEG as a picture, a PDF as a PDF (still vector). Of a PDF of several pages (slides, a paper) only the page under the pointer is copied, as a PDF of its own. Other pictures (SVG, GIF, WebP) are not copied: ⌥-drag takes any file out |
| ⌘V · ⌘. | paste into your message · interrupt the agent (sends it Esc) |
| ⌘+ ⌘− | zoom in, out (pinch on the trackpad, or ⌘ + wheel, zooms around the pointer) |
| ⌘0 · ⌘1 | fit to its place · actual pixels (100% for a PDF) |
| ⌘O | open the file in its app: Preview for plots and PDFs, your Markdown app for `.md` (an SVG or an HTML page is shown in Finder instead, since its default app is a browser, which would run its scripts unsandboxed) |
| ⌘U | a Markdown file: switch between the rendered page and its source (also the **Source** / **Rendered** button in its header); the **Copy** button copies the whole file as Markdown |
| ⌘A, ⌘C | a Markdown file: select all of it (rendered or source), copy what is selected |
| ⌘S | save a copy in your Downloads folder (also the **Save** button; a taken name becomes `fit (1).pdf`) |
| *click the page* | an HTML page takes the keyboard (its own keys, Space included); **Esc** gives it back to Kuna |
| *⌘click a web address* | opens it in your default browser: in an agent's terminal (on its pane, or beside the files), and in Kuna's own text (a rendered Markdown file, the review). A plain click stays the terminal's. An address broken over two rows is only read up to the end of its row |
| *⇧⌘click a web address* | in an agent's terminal: the page itself opens in the viewer instead, under **Web** in the list, where the keyboard is. An artifact's `claude.ai` link shows the published artifact; you sign in to the site once, in the page, and it stays signed in. **⌘O** there opens the page in your browser. The pages stay in the agent's list until Kuna quits |
| *⌘click a file it names* | in an agent's terminal: a plot, PDF, Markdown file or page the agent names (`plots/mass.png`, read from its folder or worktree) opens in the viewer on that file, among its other files. On the phone a tap on it in the conversation does the same |
| ⌘R | read the list and the files again (reloads a page) |
| Space or Esc | close; the agent's terminal goes back to its pane. The files side by side come back the next time, until Kuna quits |
| ⌘G | review the agent's changes, as a pull request would show them (below) |
| ⇧⌘E | browse the files of the agent's folder, or of the folder selected in the sidebar (no agent needed; the **files** button on a folder's row does the same): the review view with only its Folder list, so the same tree, editor, colours and keys as below, and no git is asked of the host. **../** atop the Folder list browses the folder above in its place. A Markdown file shows as text in the editor; **⌘U** (or the **Rendered** button in its header) shows it as a page, with its pictures, math and diagrams, and back. **⌘S** (or **Download**) saves a copy of the selected file, of any size, in your Downloads folder. Text files are coloured by VS Code's own grammars in your VS Code theme, images are shown, and C comments on lines for the agent |
| ⌘K | browse `.claude`: skills, agents, commands, `CLAUDE.md`, settings (Tab switches host) |
| ⌘, | settings: colour scheme, fonts, the project strip, the details panel, text sizes, how diffs are shown, notifications. ↑ ↓ pick a setting, ← → change it (on the colour scheme: the previous or next one, applied at once); Enter or Esc closes |
| ⌘+ / ⌘− | agent font size (starts from your iTerm2 profile's) |
| ⌘/ | this list, in the app |

## Reviewing changes (⌘G)

⌘G on an agent (its pane, or its row in the sidebar) opens its repository in the review view: the agent's worktree if it has one, else its folder. On a folder it opens that folder's repository, without an agent. An agent started a level above its repositories (beside configs, builds and run folders) gets every repository up to three levels below its folder: the one you reviewed there last opens, else the one worked in most recently, with the list open to pick from; **⌘O** (or the repository's name in the header) switches. Files are on the left, the diff in the middle, in VS Code's own editor with your VS Code colour theme, editor font and file icons, and the agent's terminal on the right. Nothing is changed in the repository: Kuna only reads it.

It opens as you left it, also after a restart: per repository the base, what was compared (a branch you picked stays; the checked-out branch follows whatever is checked out), the file picked in each list and the folders rolled in or out; per agent folder the repository, the list you were on and the Folder tab's open folders. Each file also keeps where it was scrolled to while Kuna runs.

The left side has five lists:

- **Changes** — what the branch changed since it left the base branch (`base...head`, as a pull request shows it), as a folder tree with +/− counts. The base starts as origin's default branch (`origin/main`), else `main` or `master`; on that branch itself, its upstream, so unpushed commits show. Head starts as the checked-out branch. **⌘B** picks the base, **⇧⌘B** the head (any branch, remote branch, tag or commit; branches checked out in other worktrees say where), and **Working tree** as head includes uncommitted changes and new files. Kuna remembers the base per repository.
- **Uncommitted** — as VS Code's Source Control lists them: staged changes (HEAD → index), changes (index → disk), untracked files, conflicts.
- **Files** — every file, to browse: what is on disk when head is checked out here, else the files at head. Changed files are marked.
- **Commits** — the commits in the comparison; Enter shows one commit on its own, Esc goes back to the whole branch.
- **Folder** — the agent's folder itself, git or not: configs, builds, run folders and the repositories, as a tree read one folder at a time as you open it (a folder with thousands of files shows the first 3000). Files open in the same editor, and C comments on them too (the agent gets their paths relative to its folder). A folder with no repository opens straight on this list. ⌘P finds among the folders opened so far.

| Keys | Where | Does |
| --- | --- | --- |
| ↑ ↓ · PgUp PgDn | file list | move; the file shows right away |
| → ← | file list | open / close a folder, up to its folder; → on a file goes into the diff |
| Enter · Space | file list | into the diff (a folder: open or close it; a commit: show it) |
| Tab · ⇧Tab · ⌘1–⌘5 | anywhere | the next / previous list, or a list by number (⌘5 the Folder) |
| ⌘P | anywhere | find a file by letters in its path, or a commit by the words of its subject, id or author |
| *type* | file list | write to the agent, as in the plot viewer; Enter sends |
| C | diff | comment on the selected lines (or the cursor's); a click on the **+** in the gutter does it too |
| ⌘Enter | comment box | add the comment (Esc Esc discards it) |
| N · P (F7 · ⇧F7) | diff | next / previous change |
| ⌘F | diff | find in the file |
| ⌘Enter | anywhere else | send the review: every comment, with its file, lines and the code it is about, to the agent as one message (no agent: copied to the clipboard). ⇧⌘C copies it |
| ⌘O | anywhere | another repository in the agent's folder (when there are several) |
| ⌘S | anywhere | download the selected file, of any size, into your Downloads folder (also the **Download** button in its header; a taken name becomes `fit (1).root`): the file as it is on disk, so in the Folder list and the changes not committed yet, not a file at a commit |
| ⌘J | anywhere | to the agent's terminal and back to the files; a stopped session comes back here first |
| ⌘U | anywhere | side by side or inline; on a Markdown file shown on its own, its text or the rendered page |
| ⌘R | anywhere | read everything again, as the **↻ Refresh** button does. The view also does by itself: whenever the agent does something (a tool call, a reply, its status changes; at most every 6 s while it works, right away when a turn ends) and when Kuna comes back to the front. What is on screen stays while it reads, the open file keeps its place, a comment being written stays |
| Esc | diff · agent | back to the file list |
| Esc · ⌘W | file list | close (comments not sent yet are kept for next time). A comment half written, on this file or another, is brought back first; Esc Esc closes anyway |

## Projects and folders

| Keys | Does |
| --- | --- |
| ⌘N | new project |
| ⌘O | add a folder to the selected project (on an agent under "Other agents": its directory is suggested). Paste a whole path into it, or type with Tab completion; ↑ ↓ walk the listed folders and Enter fills the picked one in (its folders are listed next); Enter with none picked adds the path |
| ⌘T | a terminal. On an agent (the focused pane, or its row in the sidebar) it starts in that agent's directory: its worktree if it has one, else where it was started. In the sidebar on a folder it starts in the folder (on a project: its first folder). It is your login shell on the project's host, in Kuna's tmux like an agent, so it is a row in the sidebar, keeps running when Kuna quits and can be renamed (⌘R). Typing works as in an agent's pane, except that Enter keeps typing mode (↑ is the shell's history) and Esc Esc leaves it without erasing anything. `exit` closes it; so does Ctrl+X Ctrl+X |
| ⌥↑ / ⌥↓ | move the selected project, folder or agent up or down; keep ⌥ held to carry it further (⇧↑ / ⇧↓ work too) |
| ⌘R | rename the selected project, folder (colour too; `$…$` math allowed) or agent. A project also gets its icon there: one of the drawings (particle physics first), or any letter you type (μ, H, an emoji); with none, the first letter of its name |
| ⌘⌫ | remove the selected folder or project when nothing is typed (agents keep running) |

## Mouse

Click selects; a click on a project or folder rolls it out or in, its ⋯ button renames it. Double-click opens an agent. The mouse wheel (or PageUp / PageDown) scrolls the agent's history (tmux scrollback); typing returns to the bottom first, so the keys reach the agent; dragging selects text there and copies it to the clipboard. Hold **Option** while dragging to select in the terminal itself: the selection is copied when you let go (as in iTerm), and ⌘C copies it again.

- The buttons above the sidebar's list, left to right: a new project (⌘N), roll every project and folder in, or all of them out once all are in, the details panel (⌘B), keys and help (⌘/), settings (⌘,).
- Drag rows in the sidebar to rearrange it: projects above or below each other, folders within a project or into another project on the same host, agents within a folder or into another folder (also out of "Other agents"). A line shows where a row lands; a lit-up row means into it. Kuna remembers where you put agents.
- Drag a pane's header onto another pane to swap the two (⌥ arrows do the same from the keyboard).
- Drag the inner edge of the sidebar or the inspector to resize it; double-click the edge for the default width. Widths are remembered.
- In the plot viewer, pinch to zoom, drag to pan, and double-click to zoom in on a spot (double-click again to fit). Drag the edge between the file and the agent to make the agent's column wider or narrower (remembered; double-click the edge for the default).
- In the plot viewer, drag the edge between the list of files and the agent to give either more room (remembered; double-click for the list's own height).
- Files side by side in the plot viewer: drag the edge between two (or between two rows) to give one more room, double-click it to even them out; drag a file's header onto another file to swap them, or onto the agent to put its path into your message. ⌥-drag a file (its header, or its row in the list) out of Kuna, into Finder, Keynote or Mail: it takes a copy. A file on another host has to be shown once first.

## Reading the screen

<img src="images/doc-sidebar.png" width="340" alt="The sidebar in every state">

| In the sidebar | Means |
| --- | --- |
| a block of one colour | a project: its icon and header in its colour, an edge of that colour down its folders and agents, which sit on a faint tint of it. The header stays at the top while you scroll inside the project |
| numbers on a project's row | its agents, rolled in or not: amber waiting for you, blue working, red failed; the number in the project's colour is how many run in all |
| host after a project's name | where it runs. This Mac is named only while something is wrong with it |
| blue dot | working: mid-turn, with a beat while a Kuna window is in front (it rests behind other apps, so nothing is redrawn for it). The right column says what on ("running", "editing", "subagent") |
| hollow blue dot | between turns with work of its own: a scheduled check ("next 12:05") or jobs running ("2 jobs") |
| amber dot | needs you: a permission prompt or a question, shown in amber under the row. Open it and press the number of your answer |
| grey dot | idle, waiting for the next instruction |
| red dot | failed |
| hollow grey dot | exited or stopped. Enter brings a stopped background session back; ⇧⌘R resumes a Kuna agent's conversation |
| bright name | an agent that is running. Folder names, and agents that exited or were stopped, are dimmer |
| diamond, bold name | finished or asked something since you last looked |
| small square | open in a pane: filled in this window, hollow in another window |
| amber or red gauge, `420k` | its context is getting long (half the window, or 300k tokens; the bar shows how much of the window, hover for both numbers) or almost full (80%; Claude Code will compact it soon) |

A pane's header shows the folder, the agent's name, how many PDFs and images Space would show, its context, model with its thinking effort ("opus 5.5 · xhigh") and status in a word ("running", "editing", "2 jobs"). What it is doing in full is in the status's tooltip and in the inspector.

A tab whose agent finished or asked something since you last looked has a lit cyan header marked **new**. Landing on it (arrows, ⌘1–9, a click) clears it. A reply that arrives on the tab you are on stays marked until you leave it and come back.

With **Project strip** on in the settings (⌘,), the projects' icons stand in a column beside the list: click one to jump to its project. The one holding the selection is filled, and an amber number counts its agents waiting for you.

The inspector on the right (⌘B) shows the focused agent's context use, model, permission mode, token counts, task list, running subagents, recent tool calls, files it changed, and the exact command to attach from any terminal. Its **Compact** button runs `/compact` in the agent (it waits while the agent is mid-turn or asking you; anything half-typed is cleared first, and Ctrl+Y in the agent brings it back).
