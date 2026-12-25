# Org Workbench

Org-mode for VS Code with Doom Emacs keys: capture and refile, clocking, clock tables, TODO states, timestamps, scheduling,
folding, outline editing and code blocks you can run, as plain text or as rendered notes, with an agenda. There is no server, and Emacs isn't needed.

## Install

1. Install the **Vim** extension (VSCodeVim, `vscodevim.vim`).
2. In the Extensions view, open the `…` menu, choose **Install from VSIX…** and pick `org-workbench.vsix`.
3. Run **Org: Open Org Settings File** from the Command Palette. It creates `~/.config/orgmode/orgmode.jsonc`
   with settings carried over from the Doom config. Move the file into your dotfiles and link it, or point `org.settingsFile` at it.
4. Accept the offer to turn on `vim.foldfix`. Without it, `j` opens folded headings instead of stepping over them.

## Rendered notes

`SPC m v`, or the button at the top right, switches a file between its text and a rendered page that you edit in place.
Both work on the same file, and the file stays plain org text. **Org: Open Org Files Rendered by Default** makes the page the normal view.

Headings have bullets in place of their stars; the stars show while you type at them. Headings, emphasis, links, dates, checkboxes, tags and TODO states are drawn in place. Put the cursor on one to see and edit its text.
Drawers and tables are drawn whole, and the cursor stands on them as if they were one line. `RET` or `Tab` opens
the text, and it closes again when the cursor leaves. Clock tables are drawn whole too, but like dates and links they show their text as soon as
the cursor moves onto any of their lines. `SPC m c R` adds a clock table and `C-c C-c` updates it, as in the text view;
what you see is what the file holds, so a table never changes by itself.

At the foot of the page is a status line in the manner of vim-airline: the mode, coloured by mode (normal, insert, visual, replace), the file name with `[+]` for
unsaved changes, the keys of an unfinished command, and the line, column and how far down the file you are. Its colours are your theme's terminal
colours (`--mode-normal`, `--mode-insert`, `--mode-visual` and `--mode-replace` in the stylesheet), so it changes with the theme;
`--status-font`, `--status-size` and `--status-height` set its type and height.

On the left is a gutter, as in the text view: line numbers, git's changes, and the fold arrows. The numbers are the file's own, so
they jump over a folded heading or a closed drawer, as in Vim. `SPC t l` goes from line numbers to relative ones to none
(`org.rendered.lineNumbers`; set it to `editor` to follow `editor.lineNumbers`). Relative numbers count lines on screen, so a
fold or a drawer is one; a long line that wraps is one too, as in Vim, so they count `j` rather than `gj`. The page's numbers are its
own: the text view keeps `editor.lineNumbers`, and `SPC t l` pressed there changes the page's setting, not the text view's. Lines added, changed or deleted since the file was last staged or committed
are marked in your theme's gutter colours, compared with git's index as VS Code's own gutter does; a folded heading shows what changed
under it. `SPC t g` shows or hides them (`org.rendered.gitGutter`). `--c-number`, `--c-number-here`, `--number-font`, `--number-size`,
`--git-added`, `--git-modified`, `--git-deleted` and `--git-width` in the stylesheet change how they look.

All the keys below work here too, and so do `za`, `zo`, `zc`, `zM`, `zR`, `gx` (open a link; or Cmd+click), `gt`, `gT`, `C-w` with `h` `j` `k` `l` `w` `p` `q` `o` (Ctrl can stay down),
`:w` and `:q`. The page has its own Vim emulator, because VSCodeVim can't work inside it. It uses your `vim.useSystemClipboard` and
the key changes in `vim.insertModeKeyBindings` and its siblings that have `before` and `after`. Others are left out, and so are
features of other editor extensions. `u` takes back what was done in the page, not what was done earlier in the text view.

### Looks

The page has the density of your editor: the same text size and line height, and no extra space around headings. Level 1 and 2 headings are
1.125 and 1.0675 times the text. Colours come from your theme, also inside code blocks. Headings take the colours that the theme
gives to Markdown headings, level by level. If it gives them none, they use its colours for code.

To change any of it, run **Org: Edit Stylesheet for Rendered Notes**. It makes `org.css` beside `orgmode.jsonc`, with every size and colour
explained, and changes show when you save. `"stylesheet"` in `orgmode.jsonc` can point to another file. **Org: Show the Default Stylesheet
for Rendered Notes** shows what you are building on. `org.rendered.fontFamily`, `org.rendered.fontSize` and `org.rendered.width` in VS Code's
settings still work; the stylesheet has the last word.

## Agenda

`SPC z` in an org file, or **Org: Open the Agenda** from anywhere, shows what is in your `agendaFiles`, on two pages: the tasks (where it opens), and a calendar with the clocked time and
the month. `v v` or the Tasks/Calendar switch at the top goes from one to the other.

- **Clocked time** on a day grid, for one day, the weekdays (Monday to Friday) or a week. Drag an entry to move it, also to another day, or drag its edge to
  change when it starts or ends. Where one entry ends as the next starts, a handle over the seam (a bar on hover) moves both, also when the
  next is the running clock; with Alt, only the one whose half you grab. A running clock's top edge moves when it started. With the arrow keys, a
  focused entry moves in steps of `snap` minutes, and with Shift its end does. Double-click opens the note. Deadlines with a time are
  drawn with a dashed edge. Time written as an active range with a time at both ends, such as an interruption
  (`<2026-12-21 Mon 10:00>--<2026-12-21 Mon 10:30>` or `<2026-12-21 Mon 10:00-10:30>`, in the headline or the text), is drawn striped over its
  time, past midnight and over days if it runs on; it isn't clocked, so it isn't counted in the day's hours or the month. Nothing else that is
  planned is shown here: not dates without a time, a single time, repeating dates, or scheduled meetings. The grid opens with the first entry an hour below the top, or as near as a tall grid can scroll.
- **A tooltip** on each block, when the mouse rests on it or when `j` and `k` focus it: the whole heading with its state, priority and tags,
  the file and the headings above it, when the entry starts and ends (with the date, if that isn't the day of the column) and how long it
  is, and the time clocked to that heading on that day, also with the headings under it when they have time too. A gap shows its span and
  length, and the entries on either side; a time range its heading and whole span. It hides while you drag.
- **Clock resolution**, `c r`: each stretch of a day that nothing is clocked to, between the first entry that starts that day and the end of
  the last one (now, for a running clock), gets a red box, however short, and the day's heading counts them. `j` and `k` stop on them too. A range covers its time,
  so an interruption between two entries isn't a gap, but only clock entries start and end the day.
- **Snapping**, `c s` on an entry, or **Snap the End to the Next Entry** when you right-click it: the entry ends where the next one that day
  starts (or a range, if one comes first), so a minute or two spent picking the next task is clocked to the one before. On a gap, the entry before it is snapped, which closes it.
- **Tasks** in groups: scheduled tasks, deadlines and dates in the text, by org's own rules. Late and coming tasks are listed under today.
- **A clock report** for the days shown, under the tasks, and **a month** under the day grid, with the hours clocked per day and the
  deadlines. Click a day to go there.

When an entry's end moves (dragging, the arrow keys, snapping), what was backdated to that end moves with it: a state change in the
log, `CLOSED` and `LAST_REPEAT` in the same heading that show the same minute. Each change is an edit of the notes, saved at once if the file had no other unsaved changes. `u` takes it back.

| Keys | In the agenda |
| --- | --- |
| `j` `k` `g g` `G` | Pick a task |
| `j` `k`, on the calendar | Go through the blocks of the day grid; from a day's heading, into that day |
| `h` `l` | The day before or after; past the days shown, they follow, and the weekdays skip the weekend. On the calendar the focus goes to the block that day nearest in time, or to the day's heading if it has none; on the tasks, the day is named at the foot |
| `H` `L` | The same, a week earlier or later |
| `J` `K`, on the calendar | Down to the month (the date last picked there, or the day shown), back up to the day grid |
| `h` `j` `k` `l`, in the month | Move by day and week, into the next or last month at the edge; `RET` shows that day, `Esc` leaves |
| `RET` `Tab` `I` `O`, on a block | Open its heading, or open it beside; clock in to it, clock out |
| `RET`, `Tab` | Open it, or open it beside the agenda |
| `t`, `SPC m t` + key | Set its state |
| `S-Left` `S-Right` | Move its date a day earlier or later (`H` and `L` in evil-org) |
| `C-c C-s`, `C-c C-d` | Schedule, set a deadline |
| `I` `O`, `c g` `c c` `c l` | Clock in, clock out; go to the clock, cancel it, back into the last task |
| `c r` | Clock resolution: the gaps in the clocked time, shown or hidden |
| `c s`, on a block or a gap | Snap: the entry ends where the next one starts |
| `[[` `]]`, `.`, `g d` | Earlier, later (a day or a week, as shown), today, another date |
| `v v` | Tasks or calendar |
| `v d` `v e` `v w` | One day, the weekdays, a week |
| `v m` `v r` `v f` | Month and report shown or hidden, by group or by file |
| `u`, `g r`, `q`, `?` | Take back, read again, close, show keys |

Groups are set in `orgmode.jsonc`. All conditions in a group have to be met, a list means any one of the list, and a task goes in the
first group that it fits:

```jsonc
"agenda": {
  "groups": [
    { "name": "Guitar", "file": "guitar/" },
    { "name": "Waiting", "todo": ["AWAIT", "BLOCKED"] },
    { "name": "Today", "date": "today" },
    { "name": "Coming up", "deadline": "future" }
  ]
}
```

Conditions: `date`, `deadline` and `scheduled` (`past`, `today`, `future`, `any`, `none`), `kind`, `timed`, `todo`, `tag`, `priority`, `category`,
`file`, `heading` (a regular expression), `any` (a list of alternatives), `not`, and `hide` to leave tasks out.

## Capture and refile

`SPC X` lists the capture templates; press a template's key. The entry opens in the **Org Capture** view in VS Code's panel (where the
terminal is, at whatever height the panel has), with the cursor where the template has `%?`, in insert mode. The view is a rendered page with
its own Vim and all the org keys, so the entry can be worked over before it is filed: `SPC m d d` for a deadline, `SPC m d s` to schedule,
`SPC m q` for tags, `SPC m t` for the state. `C-c C-c` (or `ZZ`, `:wq`, `:x`) files it, closes the panel and puts the keys back in the editor;
`C-c C-k` (or `ZQ`, `:q`) drops it, and nothing is written. `C-c C-w` files it under a heading you pick instead. `SPC X` works in the text view,
the rendered page and the agenda. There is one capture at a time: while one is open, `SPC X` shows it again rather than starting another.
Clocking in, clock tables, running code and `SPC m v` don't work in the capture view: file the entry first.

Until it is filed, the entry is kept as a draft (its text, cursor, template and the time it began), not in a file or an editor tab, so `Cmd+S`
and `:w` don't save it. If the window is reloaded or closed in the middle of a capture, the next `SPC X` offers the draft first: `r` resumes it
where it was left, `d` drops it and goes on to the templates. A resumed Work (interrupt) capture still clocks from when it began, and isn't
clocked twice: its clock is only written when the entry is filed. The draft is shared by all VS Code windows; one that another
window may still have open says so. A draft not touched for a day is dropped without asking.

The view can be dragged to another place, like any view. Wherever it is, it is focused for a capture, but filing or dropping a capture
closes the panel at the bottom of the window, wherever the view has been moved to.

With `"window": "buffer"` under `"capture"`, the entry opens in a capture buffer instead, an editor tab, as in Emacs, with the cursor where the
template has `%?`, in insert mode. `C-c C-c` (or `ZZ`) files it and closes the buffer; `C-c C-k` (or `ZQ`) drops it; `C-c C-w` files it under a
heading you pick. A buffer isn't kept as a draft.

Either way, the target file is saved unless it already had unsaved changes.

```jsonc
"capture": {
  "file": "~/Documents/notes/inbox.org",
  "window": "panel",
  "templates": [
    { "key": "t", "name": "Todo", "template": "* TODO %?\n%<<%Y-%m-%d %a +1d>>\n%U", "emptyLines": 1 },
    { "key": "W", "name": "Work (interrupt)", "template": "* %<%m%d> %?\n%U", "emptyLines": 1,
      "clockIn": true, "clockKeep": true, "jumpToCaptured": true }
  ]
}
```

These two are the defaults. A template takes `file` (otherwise `capture.file`), `headline` (file+headline), `emptyLines`, `clockIn`, `clockKeep`
and `jumpToCaptured`, as org's `:empty-lines`, `:clock-in`, `:clock-keep` and `:jump-to-captured`. In the template, `%?` is the cursor,
`%U`/`%u` an inactive timestamp with/without the time, `%T`/`%t` active ones, `%<…>` a date in `format-time-string` codes and `%%` a percent sign.
With `clockIn`, the entry's clock starts when the capture began (when the template was picked), and the clock that was running stops at that moment. That happens when the
entry is filed, so dropping a capture leaves the old clock running.

`SPC m s r` (`C-c C-w`) moves the subtree at the cursor under a heading you pick, by its path (`todo.org/Projects/Site`), from this file
and the agenda files, down to `refile.maxLevel` (3). A file's name alone puts it at the top level. The subtree's levels follow its new parent.
`SPC m r .` picks from this file only, `SPC m r c` refiles under the running clock, and `SPC m r l` to the last place again.
In another file, `u` puts the subtree back here, but the copy there stays.
With `blankLineBeforeHeading` on (the default), a refiled subtree gets a blank line above it and before the heading after it,
unless one is there already, and the heading that followed it where it was taken from keeps the blank line it had.

**Org: Add a Blank Line Before Every Heading** (from the command palette) does the same for a whole file, in one change that `u` takes back:
every heading that comes straight after text, a drawer or its parent heading gets a blank line above it. The first line of the file
and lines starting with `*` inside `#+begin_…`/`#+end_…` blocks are left alone, and blank lines already there stay as they are.

## Python: a kernel, a script and an editor's help

With the **Jupyter** and **Python** extensions installed (`ms-toolsai.jupyter`, `ms-python.python`), notes with Python blocks work like a script with `# %%` cells,
in the rendered page and the text view alike.

**Running.** `C-c C-c` on a Python block sends it to Jupyter's Interactive Window, where its output appears; nothing is written to the notes. Every block of a file
runs in the same kernel, so later blocks see what earlier ones made. Jupyter picks the kernel and the working folder as it does for a Python file in the
workspace; `:conda`, `:python` and `:dir` have no say here. Only `:eval no` and `COMMENT` headings are heeded. When a block fails, those still waiting are dropped.

| Keys | Python blocks |
| --- | --- |
| `C-c C-c` or `SPC m j j` | Run the block |
| `S-RET` or `SPC m j n` | Run it and go to the next one |
| `SPC m j a` | Run every block above this one |
| `SPC m j s` | Run the blocks under this heading |
| `SPC m j b` | Run every block in the file |
| `SPC m j t` or `C-c C-v t` | Tangle |

`C-c C-v e` still runs a block as a program of its own, with the output under `#+RESULTS:` (see **Code blocks** below). `"run": { "python": "results" }` in `orgmode.jsonc`
makes `C-c C-c` do that too, as does not having Jupyter. **Go to Code** in the Interactive Window opens the notes as text, not the rendered page.

**Tangling** writes `notes.py` beside `notes.org`: each Python block is a `# %%` cell named after its heading, and the text above it goes along as comments. Drawers, dates,
clocks, results and `#+` lines are left out, and lines such as `%matplotlib inline` and `!pip` are commented out. It goes one way: change the notes, not the script. A file that
tangling didn't write is only replaced if you say so.

| Argument | Does |
| --- | --- |
| `:tangle no` | Leave the block out |
| `:tangle src/other.py` | Write it to this file instead (from the notes' folder; folders are made). Also for other languages, which are left out otherwise |
| `:comments no` | Leave out the text above it |

**Writing.** In a Python block, suggestions come up as you type (`C-SPC` asks for them; `Tab` or `RET` takes one, `C-n`/`C-p` or the arrows move, `C-e` closes the list), and a call's arguments
show as you type it. In normal mode `K` or `gh` says what a name is, as resting the mouse on it does, and `gd` goes to where it is defined, in the notes or in another file. All the blocks
of a file are taken together, as one script. New lines are indented as Python wants them, and Tab is four spaces. The answers are Pylance's, so its settings apply; modules are found from the workspace folder.
Not there: error squiggles, renaming, suggestions that add an import, and the debugger; for those, tangle and open the script. A capture has none of this until it is filed. The page follows `editor.acceptSuggestionOnEnter` and `editor.parameterHints.enabled`.

## Code blocks

`C-c C-c` in a source block, or on its results, runs it (Python: `C-c C-v e`, as `C-c C-c` sends it to Jupyter) and writes what it prints under `#+RESULTS:`, replacing what was there.
Each run is a fresh program (there are no sessions). It works in the text view and the rendered page. The status bar shows
what is running; click it, or run **Org: Stop Running Code**, to stop it. Code runs only in a trusted workspace.

```org
#+begin_src python :conda data
import pandas as pd
print(pd.__version__)
#+end_src

#+RESULTS:
: 2.3.1
```

**Which program.** The first of these that is set wins:

1. On the block, or for the file or a heading (see below): `:python PATH`, `:conda NAME`, or `:interpreter COMMAND` for any language.
   A path can be the program itself or an environment's folder, whose `bin/python` is used. `:conda` takes an environment's name
   or folder; environments are found in `~/.conda/environments.txt` and the usual install folders, without running conda.
2. `"run": { "interpreters": { "python": "~/miniconda3/envs/data" } }` in `orgmode.jsonc`. Use `"machines"` for paths that differ between computers.
3. `python3`, `sh`, `bash`, `zsh`, `node`, `ruby`, `perl`, `Rscript`, `julia`, `lua`… from the PATH.

A command can say where the code goes with `{file}`, as in `"c": "sh -c 'cc -x c {file} -o /tmp/a && /tmp/a'"`; otherwise the file goes last.
`C-c C-v i` lists your conda environments and nearby virtualenvs, and writes the choice into the block or into a `#+PROPERTY` line for the whole file.

**Header arguments** come from `#+PROPERTY: header-args :dir ~/data` and `#+PROPERTY: header-args:python …` lines,
then `:header-args:` and `:header-args:python:` properties of the headings above the block, then `#+header:` lines, then the `#+begin_src` line.

| Argument | Does |
| --- | --- |
| `:results output` | What the program prints, errors included. The default |
| `:results value` | Python only: the value of the last line, as Jupyter shows it, instead of what is printed |
| `:results table` | Tab- or comma-separated output (or a list of rows, or a DataFrame, with `value`) as an org table |
| `:results raw`, `drawer` | The output as org text, bare or in a `:RESULTS:` drawer |
| `:results silent` | Shown in the status bar and the **Org Code Blocks** output, not written to the file |
| `:dir PATH` | Where it runs. The file's own folder by default. Python can import modules from there |
| `:cmdline ARGS` | Arguments after the file |
| `:timeout SECONDS` | Stop it after this long. `"run": { "timeout": … }` sets it for all blocks |
| `:eval no` | Never run it |

Short output is written as `: ` lines, longer output as an example block. `#+name: x` above a block gives `#+RESULTS: x`.
For Python, plots use the Agg backend, so `plt.show()` doesn't keep a block running; save them with `plt.savefig`.

| Keys | Code blocks |
| --- | --- |
| `C-c C-c` or `C-c C-v e` | Run the block (Python: the second) |
| `C-c C-v s` | Run every block under this heading |
| `C-c C-v b` | Run every block in the file |
| `C-c C-v k` | Remove the block's results |
| `C-c C-v i` | Choose the program for the block or the file |

## Keys

In normal mode, Space is the leader key in org files. In insert mode it is Alt+Space (Option+Space on a Mac),
and you stay in insert mode afterwards: `M-SPC m d i` inserts the time while you type. Turn both off with `org.leaderKeys`.

In a list, `C-RET` adds an item. `RET` on an empty bullet takes it away again. `RET` in normal mode ticks a checkbox.

Text is indented on screen to match its heading, and wrapped rows line up with the text after a bullet. The file doesn't
change. Turn that off with `org.indent`. To leave room for the indent at the right edge, org files get a wide scroll bar area
(`editor.scrollbar.verticalScrollbarSize`) and no minimap. Below about the fourth level, long lines can still run under the edge.

VS Code's experimental GPU renderer can't draw bullets or the indent, so org files use the normal renderer even when
`editor.experimentalGpuAcceleration` is on. Other files keep it.

A folded line stands for everything hidden under it: `yy`, `dd`, `V … y`, `V … d` and Cmd+C take it all, and so do `>>` and `<<`.
After a count or a register typed before `y` in visual mode, VSCodeVim's own rules apply.

In visual mode (`v` or `V`), `Tab` or `>` demotes and `S-Tab` or `<` promotes every heading the selection touches, as
org does with a region and evil-org with `>` and `<` in Doom: each heading by one level, whatever its level, and the text
between them left alone. The selection stays, so the key can be pressed again, and `u` takes back one press. A count is
ignored on headings (`3>` is one level, as in evil-org). A folded heading on the last line takes what it hides along. When a
top-level heading is selected, `S-Tab` and `<` change nothing and say so. With no heading in the selection, the keys do
what they do without org: `>` and `<` indent and outdent the lines as in Vim, counts included, `Tab` folds or indents and
`S-Tab` folds the whole file. Both views work the same way.

`Cmd-r` lists the headlines in the file and `Cmd-S-R` those in every `.org` file in the open folder.

If something looks wrong, run **Org: Copy Version and Settings for a Bug Report**.

Turn off the VSCode Neovim extension if you have it. It and VSCodeVim compete for the cursor.

<!-- keys -->
| Keys | Action |
| --- | --- |
| `SPC m c i` or `C-c C-x C-i` | Clock In |
| `SPC m c o` or `C-c C-x C-o` | Clock Out |
| `SPC m c c` | Cancel Clock |
| `SPC m c g` or `C-c C-x C-j` | Go to Running Clock |
| `SPC m c I` | Clock Into Last Task |
| `SPC m c l` | Clock Out, or Back Into Last Task |
| `SPC m c R` | Insert Clock Table |
| `C-c C-c` | Update the Thing at the Cursor |
| `SPC X` | Capture |
| `C-c C-c` or `Z Z` | File the Capture |
| `C-c C-k` or `Z Q` | Drop the Capture |
| `SPC m s r` or `C-c C-w` | Refile |
| `SPC m r .` | Refile Within This File |
| `SPC m r c` | Refile Under the Running Clock |
| `SPC m r l` | Refile to the Last Place Again |
| `SPC m j j` | Run Python Block in the Interactive Window |
| `SPC m j n` or `S-RET` | Run Python Block and Go to the Next |
| `SPC m j a` | Run All Python Blocks Above |
| `SPC m j s` | Run Python Blocks Under This Heading |
| `SPC m j b` | Run All Python Blocks in File |
| `SPC m j t` or `C-c C-v t` or `C-c C-v C-t` | Tangle: Write the Code to Scripts |
| `C-c C-v e` or `C-c C-v C-e` | Run Code Block, With Its Output in the Notes |
| `C-c C-v b` or `C-c C-v C-b` | Run All Code Blocks in File, With Their Output in the Notes |
| `C-c C-v s` or `C-c C-v C-s` | Run Code Blocks Under This Heading, With Their Output in the Notes |
| `C-c C-v k` | Remove Results of Code Block |
| `C-c C-v i` | Choose Program for Code Block |
| `SPC m t` then the state's key or `SPC m t RET` or `C-c C-t` | Set TODO State |
| `SPC m q` or `C-c C-q` | Set Tags |
| `SPC m d s` or `C-c C-s` | Schedule |
| `SPC m d d` or `C-c C-d` | Set Deadline |
| `SPC m d t` or `C-c .` | Insert Active Timestamp |
| `SPC m d T` | Insert Inactive Timestamp |
| `SPC m d i` | Insert Current Date and Time |
| `SPC m x` or `RET` | Toggle Checkbox |
| `SPC m s h` or `M-S-h` | Promote Subtree |
| `SPC m s l` or `M-S-l` | Demote Subtree |
| `M-h` | Promote Heading Only |
| `M-l` | Demote Heading Only |
| `> >` or `Tab` | Demote Heading, With Its Subtree if Folded |
| `< <` or `S-Tab` | Promote Heading, With Its Subtree if Folded |
| `SPC m s j` or `M-j` | Move Subtree Down |
| `SPC m s k` or `M-k` | Move Subtree Up |
| `C-RET` or `Cmd-RET` | Insert List Item or Heading Below |
| `C-S-RET` or `Cmd-S-RET` | Insert List Item or Heading Above |
| `RET` | Remove an Empty Bullet |
| `C-d` | Half a Page Down, Over Folds |
| `C-u` | Half a Page Up, Over Folds |
| `S-right` | Next State, or One Day Later |
| `S-left` | Previous State, or One Day Earlier |
| `S-up` | Increase the Date Part at the Cursor |
| `S-down` | Decrease the Date Part at the Cursor |
| `Tab` | Fold or Unfold Here |
| `S-Tab` | Fold or Unfold the Whole File |
| `Tab` | Demote Every Heading in the Selection |
| `S-Tab` | Promote Every Heading in the Selection |
| `>` | Demote Every Heading in the Selection, or Indent |
| `<` | Promote Every Heading in the Selection, or Outdent |
| `SPC z` | Open the Agenda |
| `SPC m v` | Switch Between Rendered Notes and Text |
| `SPC t l` | Line Numbers in Rendered Notes: On, Relative or Off |
| `SPC t g` | Git Changes in the Gutter of Rendered Notes (On or Off) |
| `SPC m ?` | Show Keys |
| `Cmd-r` (Mac) | Jump to a headline in this file |
| `Cmd-S-R` (Mac) | Jump to a headline in the open folder |
| `SPC SPC` | Find file |
| `SPC f f` | Open file |
| `SPC f s` | Save |
| `SPC b b` | Switch editor |
| `SPC b d` | Close editor |
| `SPC w v` | Split right and pick a file |
| `SPC w s` | Split down and pick a file |
| `SPC w h` | Window left |
| `SPC w j` | Window below |
| `SPC w k` | Window above |
| `SPC w l` | Window right |
| `SPC w d` | Close window |
| `SPC DEL` | Clear search highlighting |
<!-- /keys -->

At a date prompt, type dates as in Emacs: `fri`, `+3d`, `12-24`, `sep 15`, `tue 14:00`, `++1w` (from the current date), or `none` to remove the date.

## Good to know

- **The running clock is the open `CLOCK:` line.** A clock started in Emacs shows up here, and the reverse. It is looked for in the agenda files and in open org files.
- **A task finished late is backdated.** When you set a finished state, the time recorded (the state change, `CLOSED`, `LAST_REPEAT`,
  and the next date of a `.+` repeater) is when the task really ended, if that was earlier: the end of its last clock entry, or for a
  state named in `"backdate"` its scheduled time: `ENDED` goes back to the scheduled end (`<… 10:00-11:00>`), `SKIPPED` and
  `CANCELED` to the start. A prompt shows that time; `RET` keeps it, `now` uses the current time, or type another (`14:30`, `-1d 9:00`).
  Nothing goes back while the task's clock runs, for a day without a time, or with `"backdate": false`.
- **Files are saved after clocking** unless they already had unsaved changes (`clock.save`).
- **Clock table options:** `:scope` (file, subtree, tree, treeN, agenda, or a list of files), `:maxlevel`, `:block`, `:tstart`, `:tend`, `:wstart`, `:mstart`, `:step`, `:stepskip0`, `:fileskip0`, `:match` (tags and TODO state), `:link`, `:narrow`, `:indent`, `:emphasize`, `:level`, `:tags`, `:timestamp`, `:properties`, `:compact`, `:tcolumns`, `:hidefiles`, `:filetitle`, `:header`, `:formula %`. Anything else is refused by name rather than ignored.
- **Colors:** set `editor.semanticTokenColorCustomizations` rules for `orgTodo`, `orgDone`, `orgDoneTitle` and `orgPriority`.

## Not here yet

Capture templates that prompt (`%^{…}`) or link back (`%a`), PDF export, table editing beyond alignment, following links, archiving, and changing priorities.
