// Every command and key in one place. manifest.mjs turns this into package.json,
// and the "Show Keys" command and README are made from it too.
export const ORG = "editorTextFocus && editorLangId == 'org'";
// Space is a leader key in Vim's normal mode, with two exceptions, so that text is never lost:
// straight after a key that wants a character (f<Space>, r<Space>, ct<Space>), and straight
// after one that starts insert mode (A, i, o…), which VS Code hears about a moment late.
// vim.command holds the keys of the current or last command. The first set in the pattern
// rules out commands that are already finished, such as zt, gf and za.
const BUSY = 'vim.command =~ /(^|[^fFtTrgzmq@])[fFtTraAiIoOsScC]$/';
const IDLE = `vim.mode == 'Normal' && !(${BUSY})`;
export const NORMAL = `${ORG} && ${IDLE} && config.org.leaderKeys`;
const TYPING = "org.onHeading && vim.mode == 'Insert' && !suggestWidgetVisible && !inSnippetMode";
/** Alt+Space is the leader in insert mode, as in Doom. */
export const INSERT = `${ORG} && vim.mode == 'Insert' && config.org.leaderKeys`;
/** Not waiting for a character after f, t or r. A count may be pending. The rendered page reads this one by name. */
export const NO_CHAR = '!(vim.command =~ /(^|[^fFtTr])[fFtTr]$/)';
/** Vim's visual mode, by character or by line. */
const SELECTING = `(vim.mode == 'Visual' || vim.mode == 'VisualLine') && ${NO_CHAR} && !suggestWidgetVisible && !inSnippetMode`;

// Two-key Vim commands on a folded line. VS Code waits for the second key itself, so fast typing can't slip past.
// Whatever isn't a doubled key is handed on to VSCodeVim. Not after a count: 3yy stays three lines.
const PLAIN = { '`': '`', '-': '-', '=': '=', '[': '[', ']': ']', '\\': '\\', ';': ';', "'": "'", ',': ',', '.': '.', '/': '/' };
const SHIFTED = { 1: '!', 2: '@', 3: '#', 4: '$', 5: '%', 6: '^', 7: '&', 8: '*', 9: '(', 0: ')', '`': '~', '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?' };
const seconds = [...'abcdefghijklmnopqrstuvwxyz'].flatMap(c => [[c, c], [`shift+${c}`, c.toUpperCase()]]).concat([...'0123456789'].map(c => [c, c]), Object.entries(PLAIN), Object.entries(SHIFTED).map(([k, v]) => [`shift+${k}`, v]), [['escape', '<Esc>'], ['space', ' ']]);
const FREE = `vim.mode == 'Normal' && (!(${BUSY}) || vim.command =~ /^"[a-zA-Z]$/) && !(vim.command =~ /^("\\w)?\\d+$/)`;
export const folded = [
  ...['y', 'd'].flatMap(op => seconds.map(([key, next]) => ({ key: `${op} ${key}`, command: 'org.vimFold', args: { op, next }, when: `${ORG} && org.onClosed && ${FREE}` }))),
  { key: 'shift+y', command: 'org.vimFold', args: { op: 'y', next: 'y' }, when: `${ORG} && org.onClosed && ${FREE}` },
  ...['y', 'd', 'x'].map(op => ({ key: op, command: 'org.vimFoldVisual', args: { op }, when: `${ORG} && org.onClosed && vim.mode == 'VisualLine' && !(vim.command =~ /^"|[fFtTgiarz]$/)` })),
  { key: 'ctrl+c', mac: 'cmd+c', command: 'org.copy', when: `${ORG} && org.onClosed && isMac` },
];

/** [command, title, SPC keys, other keys (with an optional extra condition)] */
export const commands = [
  ['org.clockIn', 'Clock In', 'm c i', [['ctrl+c ctrl+x ctrl+i']]],
  ['org.clockOut', 'Clock Out', 'm c o', [['ctrl+c ctrl+x ctrl+o']]],
  ['org.clockCancel', 'Cancel Clock', 'm c c'],
  ['org.clockGoto', 'Go to Running Clock', 'm c g', [['ctrl+c ctrl+x ctrl+j']]],
  ['org.clockInLast', 'Clock Into Last Task', 'm c shift+i'],
  ['org.clockToggleLast', 'Clock Out, or Back Into Last Task', 'm c l'],
  ['org.clockTable', 'Insert Clock Table', 'm c shift+r'],
  ['org.ctrlCCtrlC', 'Update the Thing at the Cursor', null, [['ctrl+c ctrl+c']]],
  ['org.updateTables', 'Update All Clock Tables in File', null],
  ['org.capture', 'Capture…', 'shift+x'],
  // After C-c C-c, so that these win in a capture buffer.
  ['org.captureFinish', 'File the Capture', null, [['ctrl+c ctrl+c', 'org.capturing'], ['shift+z shift+z', `org.capturing && ${IDLE}`]]],
  ['org.captureAbort', 'Drop the Capture', null, [['ctrl+c ctrl+k', 'org.capturing'], ['shift+z shift+q', `org.capturing && ${IDLE}`]]],
  ['org.refile', 'Refile…', 'm s r', [['ctrl+c ctrl+w']]],
  ['org.refileInFile', 'Refile Within This File…', 'm r .'],
  ['org.refileToClock', 'Refile Under the Running Clock', 'm r c'],
  ['org.refileToLast', 'Refile to the Last Place Again', 'm r l'],
  // Python in Jupyter's Interactive Window. C-c C-c does the first of these on a Python block, unless "run": { "python": "results" }.
  ['org.runCell', 'Run Python Block in the Interactive Window', 'm j j'],
  ['org.runCellNext', 'Run Python Block and Go to the Next', 'm j n', [['shift+enter', 'org.onPython']]],
  ['org.runCellsAbove', 'Run All Python Blocks Above', 'm j a'],
  ['org.runCellsSubtree', 'Run Python Blocks Under This Heading', 'm j s'],
  ['org.runCells', 'Run All Python Blocks in File', 'm j b'],
  ['org.tangle', 'Tangle: Write the Code to Scripts', 'm j t', [['ctrl+c ctrl+v t'], ['ctrl+c ctrl+v ctrl+t']]],
  ['org.runBlock', 'Run Code Block, With Its Output in the Notes', null, [['ctrl+c ctrl+v e'], ['ctrl+c ctrl+v ctrl+e']]],
  ['org.runAllBlocks', 'Run All Code Blocks in File, With Their Output in the Notes', null, [['ctrl+c ctrl+v b'], ['ctrl+c ctrl+v ctrl+b']]],
  ['org.runSubtreeBlocks', 'Run Code Blocks Under This Heading, With Their Output in the Notes', null, [['ctrl+c ctrl+v s'], ['ctrl+c ctrl+v ctrl+s']]],
  ['org.clearResults', 'Remove Results of Code Block', null, [['ctrl+c ctrl+v k']]],
  ['org.pickInterpreter', 'Choose Program for Code Block…', null, [['ctrl+c ctrl+v i']]],
  ['org.stopBlocks', 'Stop Running Code', null],
  ['org.todo', 'Set TODO State…', 'm t enter', [['ctrl+c ctrl+t']]],
  ['org.tags', 'Set Tags…', 'm q', [['ctrl+c ctrl+q']]],
  ['org.schedule', 'Schedule…', 'm d s', [['ctrl+c ctrl+s']]],
  ['org.deadline', 'Set Deadline…', 'm d d', [['ctrl+c ctrl+d']]],
  ['org.timestamp', 'Insert Active Timestamp…', 'm d t', [['ctrl+c .']]],
  ['org.timestampInactive', 'Insert Inactive Timestamp…', 'm d shift+t'],
  ['org.timestampNow', 'Insert Current Date and Time', 'm d i'],
  ['org.toggleCheckbox', 'Toggle Checkbox', 'm x', [['enter', `org.onCheckbox && ${IDLE}`]]],
  ['org.promoteSubtree', 'Promote Subtree', 'm s h', [['alt+shift+h', 'org.onHeading']]],
  ['org.demoteSubtree', 'Demote Subtree', 'm s l', [['alt+shift+l', 'org.onHeading']]],
  ['org.promote', 'Promote Heading Only', null, [['alt+h', 'org.onHeading']]],
  ['org.demote', 'Demote Heading Only', null, [['alt+l', 'org.onHeading']]],
  ['org.shiftRight', 'Demote Heading, With Its Subtree if Folded', null, [['shift+. shift+.', `org.onHeading && ${IDLE}`], ['tab', TYPING]]],
  ['org.shiftLeft', 'Promote Heading, With Its Subtree if Folded', null, [['shift+, shift+,', `org.onHeading && ${IDLE}`], ['shift+tab', TYPING]]],
  ['org.moveSubtreeDown', 'Move Subtree Down', 'm s j', [['alt+j', 'org.onHeading']]],
  ['org.moveSubtreeUp', 'Move Subtree Up', 'm s k', [['alt+k', 'org.onHeading']]],
  ['org.spaceHeadings', 'Add a Blank Line Before Every Heading', null],
  ['org.insertHeadingBelow', 'Insert List Item or Heading Below', null, [['ctrl+enter'], ['cmd+enter', null, 'mac']]],
  ['org.insertHeadingAbove', 'Insert List Item or Heading Above', null, [['ctrl+shift+enter'], ['cmd+shift+enter', null, 'mac']]],
  ['org.enter', 'Remove an Empty Bullet', null, [['enter', "org.onEmptyItem && vim.mode == 'Insert' && !suggestWidgetVisible"]]],
  ['org.halfPageDown', 'Half a Page Down, Over Folds', null, [['ctrl+d', IDLE]]],
  ['org.halfPageUp', 'Half a Page Up, Over Folds', null, [['ctrl+u', IDLE]]],
  ['org.right', 'Next State, or One Day Later', null, [['shift+right', "(org.onHeading || org.onTimestamp) && vim.mode == 'Normal'"]]],
  ['org.left', 'Previous State, or One Day Earlier', null, [['shift+left', "(org.onHeading || org.onTimestamp) && vim.mode == 'Normal'"]]],
  ['org.up', 'Increase the Date Part at the Cursor', null, [['shift+up', "org.onTimestamp && vim.mode == 'Normal'"]]],
  ['org.down', 'Decrease the Date Part at the Cursor', null, [['shift+down', "org.onTimestamp && vim.mode == 'Normal'"]]],
  ['org.cycle', 'Fold or Unfold Here', null, [['tab', "org.onFold && vim.mode != 'Insert' && !suggestWidgetVisible && !inSnippetMode"]]],
  ['org.globalCycle', 'Fold or Unfold the Whole File', null, [['shift+tab', "vim.mode != 'Insert' && !suggestWidgetVisible && !inSnippetMode"]]],
  // After Tab and S-Tab above, so that these win in visual mode. With no heading selected, the key does what it did before.
  ['org.demoteHeadings', 'Demote Every Heading in the Selection', null, [['tab', SELECTING]]],
  ['org.promoteHeadings', 'Promote Every Heading in the Selection', null, [['shift+tab', SELECTING]]],
  // Visual > and <, as evil-org has them in Doom: with no heading selected, Vim indents as usual.
  ['org.demoteHeadingsOrIndent', 'Demote Every Heading in the Selection, or Indent', null, [['shift+.', SELECTING]]],
  ['org.promoteHeadingsOrOutdent', 'Promote Every Heading in the Selection, or Outdent', null, [['shift+,', SELECTING]]],
  ['org.agenda', 'Open the Agenda', 'z'],
  ['org.toggleRendered', 'Switch Between Rendered Notes and Text', 'm v'],
  ['org.toggleLineNumbers', 'Line Numbers in Rendered Notes: On, Relative or Off', 't l'],
  ['org.toggleGitGutter', 'Git Changes in the Gutter of Rendered Notes (On or Off)', 't g'],
  ['org.renderedByDefault', 'Open Org Files Rendered by Default (On or Off)', null],
  ['org.editStylesheet', 'Edit Stylesheet for Rendered Notes', null],
  ['org.showDefaultStylesheet', 'Show the Default Stylesheet for Rendered Notes', null],
  ['org.openSettings', 'Open Org Settings File', null],
  ['org.diagnostics', 'Copy Version and Settings for a Bug Report', null],
  ['org.showKeys', 'Show Keys', 'm shift+/'],
  ['org.setUpVim', 'Set Up VSCodeVim for Org', null],
];

/** VS Code's own pickers, which list headlines in org files. */
export const pickers = [
  ['cmd+r', 'Jump to a headline in this file', 'workbench.action.gotoSymbol'],
  ['cmd+shift+r', 'Jump to a headline in the open folder', 'workbench.action.showAllSymbols'],
];

/** Doom basics, so SPC isn't dead in org files for everything that isn't org. */
export const general = [
  ['space', 'Find file', 'workbench.action.quickOpen'],
  ['f f', 'Open file', 'workbench.action.files.openFile'],
  ['f s', 'Save', 'workbench.action.files.save'],
  ['b b', 'Switch editor', 'workbench.action.showAllEditors'],
  ['b d', 'Close editor', 'workbench.action.closeActiveEditor'],
  ['w v', 'Split right and pick a file', 'runCommands', { commands: ['workbench.action.splitEditorRight', 'workbench.action.quickOpen'] }],
  ['w s', 'Split down and pick a file', 'runCommands', { commands: ['workbench.action.splitEditorDown', 'workbench.action.quickOpen'] }],
  ['w h', 'Window left', 'workbench.action.focusLeftGroup'],
  ['w j', 'Window below', 'workbench.action.focusBelowGroup'],
  ['w k', 'Window above', 'workbench.action.focusAboveGroup'],
  ['w l', 'Window right', 'workbench.action.focusRightGroup'],
  ['w d', 'Close window', 'workbench.action.closeGroup'],
  ['backspace', 'Clear search highlighting', 'vim.remap', { commands: [{ command: ':nohl' }] }],
];

/** SPC m t followed by a state's own key. Bound letter by letter so fast typing never gets ahead of a menu. */
export const letters = [...'abcdefghijklmnopqrstuvwxyz0123456789'].flatMap(c => [[c, c], ...(/[a-z]/.test(c) ? [[`shift+${c}`, c.toUpperCase()]] : [])]).concat([['space', ' ']]);

/** Vim's window keys after C-w, for the pages; in text VSCodeVim has them. The second key works with Ctrl held down too. */
export const windowKeys = [
  ...general.filter(g => /^w [vshjkl]$/.test(g[0])).map(([k, ...rest]) => [k.slice(2), ...rest]),
  ['w', 'Next window', 'workbench.action.focusNextGroup'], ['p', 'Previous window', 'workbench.action.focusPreviousGroup'],
  ['q', 'Close window', 'workbench.action.closeGroup'], ['c', 'Close editor', 'workbench.action.closeActiveEditor'], ['o', 'Close the other windows', 'workbench.action.closeEditorsInOtherGroups'],
].flatMap(([k, ...rest]) => [[k, ...rest], [`ctrl+${k}`, ...rest]]).concat([['shift+w', 'Previous window', 'workbench.action.focusPreviousGroup']]);

/** Keys in the agenda, as evil-org has them where it has any: [keys, title, id] */
export const agendaKeys = [
  ['j', 'Next task, or next on the calendar', 'next'], ['k', 'Previous task, or back on the calendar', 'previous'], ['shift+j', 'Down to the month (calendar)', 'toMonth'], ['shift+k', 'Up to the day grid (calendar)', 'toDay'], ['g g', 'First task', 'first'], ['shift+g', 'Last task', 'last'],
  ['enter', 'Go to the task', 'open'], ['tab', 'Open the task beside the agenda', 'beside'],
  ['t', 'Set state…', 'todo'], ['shift+left', 'Move its date a day earlier', 'earlier'], ['shift+right', 'Move its date a day later', 'later'], ['ctrl+c ctrl+s', 'Schedule…', 'schedule'], ['ctrl+c ctrl+d', 'Set deadline…', 'deadline'],
  ['shift+i', 'Clock in', 'clockIn'], ['shift+o', 'Clock out', 'clockOut'], ['c g', 'Go to the running clock', 'clockGoto'], ['c c', 'Cancel the clock', 'clockCancel'], ['c l', 'Clock out, or back into the last task', 'clockToggle'], ['c r', 'Clock resolution: gaps in the clocked time, shown or hidden', 'resolve'], ['c s', 'Snap: the entry ends where the next one starts', 'snap'],
  ['u', 'Take back the last change made here', 'undo'],
  ['.', 'Today', 'today'], ['[ [', 'Earlier', 'back'], ['] ]', 'Later', 'forward'], ['h', 'The day before, or the date before in the month', 'left'], ['l', 'The day after, or the date after in the month', 'right'], ['shift+h', 'A week earlier', 'weekBack'], ['shift+l', 'A week later', 'weekOn'], ['g d', 'Go to a date…', 'date'],
  ['v v', 'Tasks or calendar', 'view'], ['v d', 'One day', 'day'], ['v e', 'Weekdays, Monday to Friday', 'weekdays'], ['v w', 'Week', 'week'], ['v m', 'Month calendar, shown or hidden', 'month'], ['v r', 'Clock report, shown or hidden', 'report'], ['v f', 'By group or by file', 'by'],
  ['g r', 'Read the files again', 'refresh'], ['q', 'Close the agenda', 'quit'], ['shift+/', 'Show keys', 'keys'],
];
