# Org Workbench: handoff note

Written 20 December 2026, at version 0.6.1; updated for 0.7.0, 0.8.0, 0.8.1, 0.8.2, 0.8.3, 0.9.0, 0.10.0, 0.11.0 and 0.12.0.

## What it is

A VS Code extension that replaces Doom Emacs for org-mode. Scott used Doom almost only for org and found it fragile. He no longer uses Emacs. The `.org` files stay plain org text; every view is drawn from them and every change is an edit of them.

| Version | What it added |
| --- | --- |
| 0.1 to 0.3 | Org in the text editor with Doom keys, beside VSCodeVim: clocking, clock tables, TODO states, dates, folding |
| 0.4 | Rendered notes: a page you edit in place, with its own Vim (`SPC m v`) |
| 0.5 | Stylesheet (`org.css`), editor density, theme colours, highlighted code blocks |
| 0.6 | Agenda with groups, draggable clock entries, month calendar, clock report (`SPC z`) |
| 0.6.1 | Colours follow themes while they are being tried out, `C-w C-w`, headline bullets |
| 0.7 | Code blocks: `C-c C-c` runs a source block into `#+RESULTS:`, with the program chosen per block, file, heading or language (`:python`, `:conda`, `:interpreter`) |
| 0.8 | Capture (`SPC X`) with his two templates from Doom, Todo and Work (interrupt), and refile (`SPC m s r`, `C-c C-w`) |
| 0.8.1 | `gj`/`gk` in the rendered page treat a folded heading's row as the heading, so Tab opens it after `j` (Scott maps `j`/`k` to `gj`/`gk`) |
| 0.8.2 | Vim motions step over folded text without opening it, in both views (search still opens a fold, as in Vim). S-Tab starts at overview unless pressed again straight after, as org-global-cycle does |
| 0.8.3 | In the rendered page, Tab and S-Tab while typing indent and outdent with spaces, as in the text view, instead of moving the focus out of the page |
| 0.9 | The rendered page writes dates as `Sun 12/20/26, 20:54`: month/day/two-digit year, always with the year |
| 0.10 | The rendered page has a vim-airline status line (`webview/status.ts`): mode in the theme's terminal green, blue, yellow or red, file name and `[+]`, pending keys, `line:col`; Vim's `:` and `/` line sits under it |
| 0.11 | Clock tables in the rendered page show their text as soon as the cursor is on any of their lines; `j`/`k` and `gj`/`gk` stop on them instead of stepping over. `gj`/`gk` also stop on drawers and tables, as `j`/`k` did. The status line's text is centred, and `--status-font`, `--status-size` and `--status-height` set it in `org.css`. Opening a task from the agenda (`RET`, `Tab`) puts the keys in the page it opens. A task finished late is backdated (`core/src/backdate.ts`, `"backdate"` setting): to its last clock entry, or a meeting's scheduled end (`ENDED`) or start (`SKIPPED`, `CANCELED`); a prompt shows the time first. The agenda is two pages, tasks (the default) and calendar (day grid and month), switched with `v v`; the month shows only deadlines and clocked time, and the day grid only clocked time and deadlines with a time. The day grid opens scrolled to an hour above its first entry, kept as a time of day so that it survives the stylesheet arriving late and the grid being hidden. On the calendar page `j`/`k` go through the grid's blocks and only `J`/`K` go down to the month (to the date last picked there, or the day shown) and back up, `h`/`j`/`k`/`l` move through the month, `RET` shows a date; a block takes `RET`, `Tab`, `I` and `O`; what has the focus is shaded |
| 0.12 | The agenda's three days are now the weekdays, Monday to Friday of the day's week (`v e`, `"span": "weekdays"`; `"3days"` still reads as the weekdays). Clock resolution (`c r`): red boxes on the day grid for time not clocked between a day's first entry and its last, counted in the day's heading; `j`/`k` stop on them. Snapping (`c s`, or right-click **Snap the End to the Next Entry**): an entry's end moves to the start of the next entry that day; on a gap, the entry before it. Where two entries meet on the day grid a handle over the seam moves both, now also when the second is the running clock (`moveClocks` can move a running clock's start); a running clock's own top edge can be dragged. When an entry's end moves, a state change in the log (matched against `logHeadings`), `CLOSED` and `LAST_REPEAT` of the same heading at that minute move with it (`followClockEnd` in `core/src/backdate.ts`). In the agenda, `h`/`l` go to the day before or after and `H`/`L` a week, on both pages and in any span: on the calendar the focus moves to the block that day nearest in time, or to the day's heading if it has none (`j` goes from a heading into its day); on the tasks page a toast names the day; past the days shown the span follows, and the weekdays skip the weekend. A task's date moves with `S-Left`/`S-Right` instead of `H`/`L`. Active ranges with a time at both ends (`<… 10:00>--<… 10:30>`, `<… 10:00-10:30>`), such as interruptions, are drawn striped on the day grid, past midnight and over days (`agendaRanges` in core); they aren't counted as clocked time, but clock resolution counts them as covered (`clockGaps` in core) and snapping stops at them. The day grid's blocks, deadlines and gaps have a tooltip in the theme's hover colours, on hover or for the block focused with `j`/`k`: full heading with state and tags, outline path, span (dated when off the column's day), length, and the time clocked to the heading that day, with its subheadings when that differs; time ranges get one too (full span with dates, marked as not clocked); for a block as wide as the day the keyboard tooltip sits over its right end; it hides during a drag. Refile keeps the blank line that the heading after a moved subtree had, and **Org: Add a Blank Line Before Every Heading** (`org.spaceHeadings`, palette only) adds one before every heading that lacks one, as one undoable edit (`core/src/spacing.ts`). Capture opens in an Org Capture view in VS Code's panel (the default `"capture": {"window": "panel"}`), the rendered page with its own Vim and every org key, so the entry can be scheduled, tagged and so on before `ZZ`/`C-c C-c` files it (`ZQ`/`C-c C-k` drops it, `C-c C-w` refiles), after which the panel closes and the keys go back to the editor; `SPC X` works over the text, rendered page and agenda. An unfiled capture is kept as a draft that the next `SPC X` offers to resume after a reload or restart, or drops without asking once it is a day old (`DRAFT_KEPT`). `"buffer"` still opens a capture buffer tab. In visual mode Tab demotes and S-Tab promotes every heading the selection touches, as org does with a region (`shiftHeadings` in `core/src/structure.ts`), in both views, keeping the selection; visual `>` and `<` do the same, as evil-org does in Doom (one level a press, counts ignored), and with no heading selected they indent as in Vim, counts included; in the rendered page `u` and `C-r` now end in normal mode. The rendered page has a gutter: line numbers that jump over folds (on by default; `SPC t l`, from either view, cycles on, relative and off in `org.rendered.lineNumbers`, the page's own setting, and never changes `editor.lineNumbers`) and git's added, modified and deleted lines against the index (`SPC t g`; `org.rendered.gitGutter`), worked out in the page by `core/src/diff.ts`. |
| Unreleased (branch `literate-python`) | Python blocks as a script with cells. `C-c C-c` sends one to Jupyter's Interactive Window (`S-RET` goes on to the next, `SPC m j` has above, subtree and all); `"run": { "python": "results" }` keeps the old way, and `C-c C-v e` always does it. Tangling (`SPC m j t`, `C-c C-v t`) writes `notes.py` with `# %%` cells and the text as comments, one way only. In Python blocks both views have suggestions, hover (`K`, `gh`), arguments and `gd` from Pylance, and the page indents Python. `editor.quickSuggestions` is on for org files, for these; the extension offers nothing outside Python blocks |

The feature list, keys and settings are in `packages/vscode/README.md`. How to commit and release is in `CLAUDE.md`: since 0.10.0 a change is a plain commit, and versions are bumped and tagged only at a release.

## What Scott has asked for

- His VSCodeVim settings map `j`/`k` to `gj`/`gk`, and the rendered page takes them over, so screen-line motions must respect folds too. His org files open rendered by default.
- Doom/evil keys everywhere. All the keys from the text view must also work in the rendered page.
- Rendered notes as dense as plain text: the editor's size and line height. Heading sizes come from his `config.org` (1.125 and 1.0675).
- Colours from the current VS Code theme. Headings follow the theme's Markdown colours, level by level.
- Clock tables stay plain text in the file, with the same information as org's own, drawn like LaTeX booktabs.
- He doesn't want the weekly review view from his old config.
- The core kept free of VS Code, so that Neovim stays possible. He isn't planning to use that now.
- No lag in files of thousands of lines.
- Capture with only the two templates from his work laptop's Doom config: Todo (`t`) and Work (interrupt) (`W`, which clocks in, keeps the clock and jumps to the entry). Both go to `~/Documents/notes/inbox.org`, his `+org-capture-todo-file`.
- In the rendered page, clock tables show their raw text when the cursor is on them, as dates and links do. Drawers and plain tables still open with `RET` or `Tab`.
- The status line's font, size and height settable in `org.css`.
- Backdating a late state change: to the end of the last clock entry; else `ENDED` to the scheduled end and `SKIPPED`/`CANCELED` to the scheduled start; `DONE` only by clocked time. A prompt, filled in with the backdated time, so it can be kept, set to `now` or changed. An entry with a date but no time isn't backdated.
- The agenda's tasks and calendar on separate pages, tasks first, `v v` to switch. The month calendar shows only deadlines and clocked time, not meetings or plain active dates (he puts tasks on the agenda with `<… +1d>`). The day grid is only for checking clocked time: no untimed items at the top, but deadlines with a time stay. It should open at the start of the day's work, and be driven with `hjkl` as far as the month.
- Not a version bump for every change: commits go to `main`, and a release (bump and tag) is made when Scott asks for one. The old habit was a bump per commit.
- Code blocks like org-babel but simpler; org-babel was hard to configure. Above all, the Python program must be choosable per block: org-babel always used the system Python and never his conda environments.
- Literate Python: notes as "essentially a Python script with much better commenting and documentation capabilities". Blocks go to the Interactive Window like `# %%` cells, with Jupyter's own kernel (`:conda` is ignored there) and no results in the notes; tangling goes one way, never from the `.py` back. It has to work in the rendered page above all.
- Capture in a view in the bottom panel, with the rendered page's editor and every org key, as he works the entry over (`SPC m d d`, `SPC m d s`, ...) before filing. Filing closes the panel; the panel's height is left as it is; an unfiled capture is a draft offered again on the next `SPC X`, unless it is over a day old, when it is dropped without asking; one capture at a time. The popup in VS Code's input box was tried and dropped.
- In the day grid's tooltip, "clocked today" means the column's day, and the total with subheadings shows only when it differs. In day view the keyboard tooltip sits at the block's right end.
- Visual `>`/`<` shift headings as in Doom, like Tab/S-Tab. S-Tab over a selection with a level-1 heading refuses the whole thing.
- The rendered page's line numbers are their own setting, separate from the text view's: he wants to peek at them in the page and always have them in the text view. Line numbers and the git gutter are on by default, with a key each.
- Interruptions written as active ranges count as covered time for clock resolution; a range over several days covers the nights; repeating timed ranges stay off the grid.
- `h`/`l` by day and `H`/`L` by week in every agenda span, single day included, and on the tasks page too. Moving a task's date went to `S-Left`/`S-Right`.
- A blank line before every heading, also one straight under its parent. Refile already did this; in Emacs it never had.

## Open

1. **Agenda groups.** Those in his old `config.org` are out of date and he said he would update them. Until then the defaults are Overdue, Today and Coming up. They go under `"agenda": { "groups": [...] }` in `~/.config/orgmode/orgmode.jsonc`.
2. **Should DONE add a CLOSED date?** He was asked and hasn't answered. `logDone` is off.
3. **Not tested on a real Mac.** Tests fake one. Option-drag and the Cmd shortcuts are the most likely to differ.

4. **Code blocks weren't tried in VS Code itself.** At 0.7.0 the runner was tested against real programs (Python, conda environments, sh, C) with VS Code stubbed out, and the core has tests, but the keys, the rendered page and the interpreter picker weren't run in the UI test rig, which wasn't set up on this Mac.

5. **Capture and refile weren't tried in VS Code itself.** At 0.8.0 the core has tests, and the VS Code side was run against a stand-in for VS Code (capture buffer, filing, the clock moving to a `W` entry, refile across files, `C-c C-w` from a capture buffer). The real Vim keys (`ZZ`, `ZQ`, insert mode in the capture buffer) and the rendered page weren't.

Possible next steps, none of them started:

- **Typst export.** Scott named this as later work: through tinymist, with theme parameters.
- **More of capture.** Templates that prompt (`%^{…}`) or link back to where the capture started (`%a`), and capture from the agenda. Not asked for.
- **Images and LaTeX** in the rendered page. They aren't drawn yet. With them, code blocks could write `[[file:plot.png]]` results.
- **More of literate Python.** Error squiggles in blocks, suggestions that add an import, running a selection, noweb references (`<<name>>`), tangling on save, and `:var`. Not asked for.

## Take care with

- **`guitar/monthly.org`:** seven older clock tables (2023 to 2025, and January to April 2026) count entries that have since moved to `pieces.org`. Updating them would empty them, so don't run "Update All Clock Tables" there.
- **His notes are private.** Tests used copies or made-up files, and nothing from them was published. Folder access was given to the old chat only, so a new one has to ask.
- **`org.css` is only made once.** The extension copies `media/org.css` to `~/.config/orgmode/org.css` the first time the stylesheet is edited and never touches it again, so settings added to the template later don't appear in Scott's file. He has to add them by hand.
- **`j`/`k` are `gj`/`gk` for Scott.** A change to line motions in the rendered page has to be made to the screen-row motion (`moveByDisplayLines` in `webview/keys.ts`) as well, or he won't see it.
- **The day grid's scroll is a time of day** (`topAt` in `webview/agenda.ts`), put back whenever the grid or an hour changes height. Setting `scrollTop` once in pixels went wrong: the theme and `org.css` arrive after the first draw and change the hour's height, and a grid drawn hidden or unconstrained stayed at midnight. Scroll anchoring is off on it, and a scroll that comes with a change of height isn't taken for the user's. In a tall window the grid can't scroll far enough to put a 7:45 start an hour down: 6:00 at the top is then as far as it goes, not a bug.
- **The agenda can be tried in a real VS Code without the test rig:** start VS Code with `--user-data-dir` and `--extensions-dir` in `/tmp`, `--extensionDevelopmentPath`, `--remote-debugging-port`, and `org.settingsFile` pointing at made-up notes. Keys go in with `Input.dispatchKeyEvent` on the page target; the agenda's document is the inner iframe of the `iframe` target, reached with `Target.attachToTarget` (`flatten`).
- **`test-ui/agenda.mjs` drags across days in the week view** (it was three days, with yesterday always shown), so on a Monday yesterday isn't in view and those checks fail. It hasn't been run since the change.
- **The agenda page can be tried in a headless Chrome without VS Code:** build, then load `dist/agenda.js` in a page with the same body as `src/agenda.ts` writes and an `acquireVsCodeApi` that answers `get` with data from core (`spanDays`, `agendaClocks`) and `move` with `moveClocks`. Chrome's DevTools protocol drives it (`Input.dispatchKeyEvent`, `Input.dispatchMouseEvent`). Node's own `WebSocket` is enough; no Playwright needed.
- **Clock resolution's workday is the clocked time itself:** from the first entry that *starts* on a day to the end of the last. An entry from the night before that runs past midnight covers time but doesn't start the day, or the night would be one long gap. There is no setting for working hours.
- **The agenda's right-click menu** is VS Code's (`webview/context` in `manifest.mjs`, `data-vscode-context` on blocks and gaps), so it only appears in VS Code. The command, `org.agendaSnap`, sends the piece back to the page as `{ type: 'snap', piece: 'c:3' | 'g:<minute>' }`. It wasn't tried in VS Code itself, only the message.
- **A running clock's block** is `b.end === undefined`, with `b.z` as now. It can only have its start moved (its top edge, or as the entry after a seam); `save()` sends no end for it, and `moveClocks` refuses an end for an open clock or none for a closed one.
- **What follows a clock entry's end is matched by the minute**, not remembered: a state change, `CLOSED` or `LAST_REPEAT` in the heading's own text (not its children) showing exactly the old end. One written at another time, such as a task marked done a few minutes after clocking out, stays. Log lines must fit the `logHeadings` templates, so notes are left alone. A `.+` repeater that was advanced from the backdated time isn't moved.
- **GPU rendering is off for org files on purpose.** VS Code 1.151's GPU renderer drops the bullets and indentation of the text view.
- **In the agenda, `H`/`L` are week jumps on both pages;** moving a task's date is `S-Left`/`S-Right` (org agenda's keys), not evil-org's `H`/`L`. The time carried by `h`/`l` across an empty day lives in `headTime`, read only while a day heading has the focus.
- **The day grid shows exactly three things:** clock entries, deadlines with a time, and active timed non-repeating ranges outside planning lines (`agendaRanges`). A range is cover for `c r` but never starts or ends the day.
- **The tooltip's mode follows the last input:** a capture-phase `keydown` sets `byKeys`, `pointerdown` on the grid clears it (`:focus-visible` is wrong after a mouse drag). `draw()` calls `tipAgain()` at its end; a redraw that skips `draw()` leaves it stale.
- **`core/src/spacing.ts`'s gap helpers** are shared by refile's paste, `insertHeading` and `spaceHeadings`. `spaceHeadings` skips stars inside closed `#+begin_`/`#+end_` blocks, though the parser (like org) still reads them as headings.
- **No VS Code document behind the panel capture.** VS Code opens a tab for any document with unsaved changes after 800 ms (its TextFileEditorTracker), so the text lives in a `Scratch` in the extension (`src/scratch.ts`, `src/capturePanel.ts`), and what outlives the window is the draft in `globalState` (`org.captureDraft`). A `globalState` write made in `dispose` or `deactivate` didn't survive a reload, so the draft is saved while typing (300 ms after a change, and every 15 s).
- **The draft is shared by all windows.** It counts as this window's if its owner id is this window's or the one kept in `workspaceState` (`org.captureOwner`) across a reload; otherwise, if saved under 45 s ago, the prompt says it may still be open in another window. `W` writes no clock until filing, so a resumed `W` files one CLOCK line from the original start.
- **Filing runs `workbench.action.closePanel`** wherever the view is, so a terminal open in the panel is hidden too. In the capture view, clocking in, clock tables, running code and `SPC m v` are refused. `"popup"` is read as `"panel"` in `readConfig`, as `"3days"` is read as the weekdays. Pages sit on a `Surface` (a tab or the panel view); the capture view's `active` is always false.
- **`org.demoteHeadings`/`org.promoteHeadings` must stay after `org.cycle`/`org.globalCycle` in `keys.mjs`**: the later binding wins. In the text view the selection is kept by sending `<Esc> <Esc> g v` to VSCodeVim, and visual `>`/`<` with no heading go back to VSCodeVim through `vim.remap`; untried with the real VSCodeVim. The rendered page reads `NO_CHAR` from `keys.mjs` by its exact text, and in its CodeMirror Vim a pending count sits in `inputState.keyBuffer` until the command runs.
- **The git gutter is diffed in the page**, against the index text the host sends (`src/git.ts`, `webview/gutter.ts`). A gutter marker on a hidden line is dropped by CodeMirror, hence `lineMarker`/`widgetMarker`. Relative numbers count logical lines, so with `j` as `gj` a wrapped line makes `5j` differ from the number. `test-ui/page-host.ts` runs with the gutter off.

- **Pylance only answers for URI schemes on a list of its own.** The hidden Python copies (`MEMORY` in `src/python.ts`) use `vscode-chat-code-block`, the one scheme there for text in memory. `org-python:` or the like gets no answers at all. A real file would work too, but updates arrive late or never outside the workspace, and an edited one opens a tab after 800 ms. If blocks stop getting answers after a Pylance update, look here first (`documentSelector` in its bundle).
- **Pylance 2026.4.1 hangs on numpy 2.5.5** when asked for the arguments of `x.sum(`, in a plain `.py` too, and then answers nothing until it is restarted (**Python: Restart Language Server**). numpy 2.2.6 and 1.26.4 are fine. `"editor.parameterHints.enabled": false` avoids it.
- **Jupyter's own run commands need an active text editor**, which a page isn't. So `jupyter.runFileInteractive` is run on an empty document (`org-python:`), which only opens the window with Jupyter's choice of kernel, and the cells are added with a `NotebookEdit` and run with `notebook.cell.execute`. The cells' `interactive` metadata is Jupyter's private format. `visibleNotebookEditors` lists an Interactive Window even when another tab covers it, and `interactive.open` numbers groups from 0.
- **In the page, keys for the suggestion list are handled in `keydown`** (`suggestKey` in `webview/python.ts`), before Vim and the org keys; CodeMirror's own completion keymap is off.
- **Python in a real VS Code** can be tested with `--extensionTestsPath` (a script in the extension host, which sees the notebook cells) together with `--remote-debugging-port` (for real keys in the page), in a profile of its own with links to the installed Python and Jupyter extensions and a virtualenv with ipykernel. Set `"chat.disableAIFeatures": true`, or the chat box takes the keys.

## How the code is laid out

- `packages/core`: org logic. Text in, line edits out. No VS Code or Node APIs; the type check enforces it.
- `packages/core/src/capture.ts` and `refile.ts`: templates, where an entry or subtree goes, refile targets. `packages/vscode/src/capture.ts` runs capture (the panel view, or a buffer with `"window": "buffer"`; `org.capturing` is its key context), drafts and the refile picker; `capturePanel.ts` is the panel's view, `scratch.ts` the text it edits.
- `packages/core/src/run.ts`: source blocks: header arguments, which program, where results go. `packages/vscode/src/run.ts` runs the programs and finds conda environments (from `~/.conda/environments.txt` and the usual install folders, without running conda).
- `packages/core/src/python.ts`: tangling, and `shadow`, the file as Python with the same line numbers. `packages/vscode/src/python.ts` sends blocks to Jupyter, writes tangled files and asks Pylance; `webview/python.ts` is the page's side (suggestions, cards, indentation).
- `packages/vscode/src`: the extension. `rendered.ts` and `agenda.ts` run the two pages, `theme.ts` reads theme colours, `styles.ts` handles `org.css`.
- `packages/vscode/webview`: the pages. `notes.ts` draws the notes, `keys.ts` holds keys and commands, `sync.ts` keeps the page and the file the same.
- `packages/core/src/spacing.ts`: blank lines before headings. `diff.ts`: line changes for the git gutter. `packages/vscode/src/git.ts` reads a file's index version through VS Code's git extension; `webview/gutter.ts` draws line numbers and git markers.
- `packages/vscode/keys.mjs`: the one list of commands and keys. `package.json`, the grammar and the README's key table are generated, so edit `keys.mjs`, `manifest.mjs` and `grammar.mjs` instead.

## Build and test

```
npm install
npm test           # type check and 70 core tests, partly against answers recorded from Emacs
npm run package    # writes dist/org-workbench.vsix
```

`npm install` warns about two moderate `minimatch` advisories, which come through `@vscode/vsce` (only used to package, never bundled), and about install scripts for `esbuild` and `@vscode/vsce-sign` that aren't approved. The build works without them; don't run `npm audit fix --force`, which would move `vsce` back a major version.

To try a build without installing it: `npm run build`, then `code --extensionDevelopmentPath="$PWD/packages/vscode" ~/Documents/notes`, and **Developer: Reload Window** after each rebuild.

The core test has a speed limit that a slow machine can miss. `CI=1 npm test` relaxes it.

`test-ui` types real keys into a running VS Code. At 0.6.1 all of these passed on 1.151, Scott's version:

| Script | Covers | Checks |
| --- | --- | --- |
| `keys.mjs` | Rendered page alone, every key | 196 |
| `all.mjs` | Text view | 88 |
| `rendered.mjs` | Rendered page in VS Code | 44 |
| `agenda.mjs` | Agenda | 42 |
| `splits.mjs` | Window keys, trying out themes | 35 |
| `themes.mjs` | Colours, density, stylesheet | 25 |

`stutter.mjs` and `big.mjs` check typing smoothness and speed.

The setup for these isn't in the zip and has to be rebuilt:

- code-server 4.151.0 (and 4.117.0 for an older VS Code), with VSCodeVim 1.33.1, Playwright and Chrome. Paths are at the top of `lib.mjs` and `page.mjs`.
- `CODE=151` picks the newer one, and `GPU=1` turns on GPU rendering.
- Theme tests need the Everforest and Ayu themes, plus two made-up extensions that both have a theme called "Twin", with different colours.
- Run the scripts one at a time. Each stops the others' server.

`packages/core/test/agenda-compare.mjs` compares the agenda with real org-mode and needs Emacs.

## Scott's setup

MacBook Air (M3), VS Code 1.151.0, VSCodeVim with the system clipboard, RobotoMono Nerd Font at 14 px. He often tries other themes; Ayu Mirage and Everforest have come up. Notes are in `~/Documents/notes`. New versions go to his Downloads folder as a `.vsix` and a source zip.
