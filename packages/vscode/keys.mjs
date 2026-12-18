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
/** Alt+Space is the leader in insert mode, as in Doom. */
export const INSERT = `${ORG} && vim.mode == 'Insert' && config.org.leaderKeys`;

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
  ['org.shiftRight', 'Demote Heading, With Its Subtree if Folded', null, [['shift+. shift+.', `org.onHeading && ${IDLE}`]]],
  ['org.shiftLeft', 'Promote Heading, With Its Subtree if Folded', null, [['shift+, shift+,', `org.onHeading && ${IDLE}`]]],
  ['org.moveSubtreeDown', 'Move Subtree Down', 'm s j', [['alt+j', 'org.onHeading']]],
  ['org.moveSubtreeUp', 'Move Subtree Up', 'm s k', [['alt+k', 'org.onHeading']]],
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
  ['org.openSettings', 'Open Org Settings File', null],
  ['org.showKeys', 'Show Keys', 'm shift+/'],
  ['org.setUpVim', 'Set Up VSCodeVim for Org', null],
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
