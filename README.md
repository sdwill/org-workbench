# Org Workbench

Org-mode for VS Code with Doom Emacs keys. It covers capture and refile, clocking, clock tables, TODO states, timestamps, scheduling, folding and outline editing,
in plain text or as rendered notes, with an agenda. Your `.org` files stay plain org text: every view is drawn from them, and every change is an edit of them.
There is no server, and Emacs isn't needed.

![The same org file as text, with Vim keys, and as rendered notes](docs/media/split.png)

## Doom keys in the text editor

It works beside VSCodeVim, with Space as the leader. `SPC m c i` clocks in, `SPC m t` sets a TODO state, `RET` ticks a checkbox and `Tab` folds.
Headings get bullets and an indent on screen, and the file doesn't change.

![Folding, clocking in, ticking checkboxes and finishing a task with Doom keys](docs/media/text-keys.gif)

## Rendered notes

`SPC m v` turns a file into a page that you edit in place. The cursor opens the source of whatever it stands on.
The page has its own Vim, and every key from the text view works there too. It takes its size and line height from your editor
and its colours from your theme.

![Editing the rendered page with Vim keys](docs/media/rendered.gif)

The same file in a light theme:

![The text view and the rendered page in a light theme](docs/media/split-light.png)

## Agenda

`SPC z` shows clocked time on a day grid, tasks in groups, a clock report and a month calendar.
Drag a clock entry to move it, or drag its edge to change when it ends. Each change is an edit of your notes, and `u` takes it back.

![The agenda: a week of clocked time, grouped tasks, a clock report and the month](docs/media/agenda.png)

![Dragging clock entries, undoing, and finishing a task in the agenda](docs/media/agenda.gif)

## Capture and refile

`SPC X` picks a capture template and opens the entry in a buffer of its own; `C-c C-c` files it and `C-c C-k` drops it.
Templates are written as in `org-capture-templates`, clocking in included. `SPC m s r` refiles the subtree at the cursor under a heading
in this file or an agenda file, picked by its outline path.

## Clock tables

Clock tables stay plain text in the file and hold the same information as org's own. `C-c C-c` updates them, and the rendered page draws them as booktabs-style tables.

![A clock table as text and rendered](docs/media/clocktable.png)

## Install

See [packages/vscode/README.md](packages/vscode/README.md) for installing it, every key and the settings in `orgmode.jsonc`.

## Source

- `packages/core`: org logic. Text in, edits out. Its TypeScript settings include no VS Code or Node types, so using either fails the build.
- `packages/vscode`: keys, folding, colors, prompts, status bar. `keys.mjs` is the one list of commands and keys; `package.json`, the grammar and the key table are generated.
- `test-ui`: types real keys into a real VS Code (code-server) with VSCodeVim. Paths in `lib.mjs` are for the machine it was written on.

```
npm install
npm test           # type check, then compare the core with answers recorded from Emacs
npm run package    # dist/org-workbench.vsix
```

To make more test cases, Emacs and faketime are needed:

```
cd packages/core/test
node generate.mjs in.json SEED COUNT
TZ=America/New_York faketime -f '2026-12-18 10:37:00' emacs --batch -l emacs.el in.json out.json
node compare.mjs /path/to/dist/core.mjs in.json out.json [operation to show]
```

Deliberate differences from Emacs are listed in `known()` in `compare.mjs`.

`docs/handoff.md` summarises the project so far: what each version added, what is still open, and how the UI tests are set up.
The screenshots were taken from version 0.6.1 in code-server, with made-up notes.
