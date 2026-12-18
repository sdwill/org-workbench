# Org Workbench

Org-mode for VS Code with Doom Emacs keys. Stage 1 covers clocking, clock tables, TODO states,
timestamps, scheduling, folding and outline editing. There is no server, and Emacs isn't needed.

## Install

1. Install the **Vim** extension (VSCodeVim, `vscodevim.vim`).
2. In the Extensions view, open the `…` menu, choose **Install from VSIX…** and pick `org-workbench.vsix`.
3. Run **Org: Open Org Settings File** from the Command Palette. It creates `~/.config/orgmode/orgmode.jsonc`
   with settings carried over from the Doom config. Move the file into your dotfiles and link it, or point `org.settingsFile` at it.
4. Accept the offer to turn on `vim.foldfix`. Without it, `j` opens folded headings instead of stepping over them.

## Keys

In normal mode, Space is the leader key in org files. Turn that off with `org.leaderKeys`.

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
| `SPC m t` then the state's key or `SPC m t RET` or `C-c C-t` | Set TODO State |
| `SPC m q` or `C-c C-q` | Set Tags |
| `SPC m d s` or `C-c C-s` | Schedule |
| `SPC m d d` or `C-c C-d` | Set Deadline |
| `SPC m d t` or `C-c .` | Insert Active Timestamp |
| `SPC m d T` | Insert Inactive Timestamp |
| `SPC m d i` | Insert Current Date and Time |
| `SPC m x` | Toggle Checkbox |
| `SPC m s h` or `M-S-h` | Promote Subtree |
| `SPC m s l` or `M-S-l` | Demote Subtree |
| `M-h` | Promote Heading Only |
| `M-l` | Demote Heading Only |
| `SPC m s j` or `M-j` | Move Subtree Down |
| `SPC m s k` or `M-k` | Move Subtree Up |
| `C-RET` or `Cmd-RET` | Insert Heading Below |
| `C-S-RET` or `Cmd-S-RET` | Insert Heading Above |
| `S-right` | Next State, or One Day Later |
| `S-left` | Previous State, or One Day Earlier |
| `S-up` | Increase the Date Part at the Cursor |
| `S-down` | Decrease the Date Part at the Cursor |
| `Tab` | Fold or Unfold Here |
| `S-Tab` | Fold or Unfold the Whole File |
| `SPC m ?` | Show Keys |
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
- **Files are saved after clocking** unless they already had unsaved changes (`clock.save`).
- **Clock table options:** `:scope` (file, subtree, tree, treeN, agenda, or a list of files), `:maxlevel`, `:block`, `:tstart`, `:tend`, `:wstart`, `:mstart`, `:step`, `:stepskip0`, `:fileskip0`, `:match` (tags and TODO state), `:link`, `:narrow`, `:indent`, `:emphasize`, `:level`, `:tags`, `:timestamp`, `:properties`, `:compact`, `:tcolumns`, `:hidefiles`, `:filetitle`, `:header`, `:formula %`. Anything else is refused by name rather than ignored.
- **Colors:** set `editor.semanticTokenColorCustomizations` rules for `orgTodo`, `orgDone`, `orgDoneTitle` and `orgPriority`.

## Not here yet

Agenda and agenda groups (stage 2), capture and refile (stage 3), PDF export, table editing beyond alignment, following links, archiving, and changing priorities.
