import fs from 'node:fs';
import { CAPTURE_POPUP, commands, folded, general, INSERT, letters, NORMAL, ORG, pickers, popupKeys } from './keys.mjs';

const spaces = [
  ...commands.filter(c => c[2]).map(([command, , keys]) => ({ key: `space ${keys}`, command, when: NORMAL })),
  ...letters.map(([key, args]) => ({ key: `space m t ${key}`, command: 'org.todoKey', args, when: NORMAL })),
  // The same org commands from insert mode, which they leave on.
  ...commands.filter(c => c[2]).map(([command, , keys]) => ({ key: `alt+space ${keys}`, command, args: { insert: true }, when: INSERT })),
  ...letters.map(([key, arg]) => ({ key: `alt+space m t ${key}`, command: 'org.todoKey', args: { key: arg, insert: true }, when: INSERT })),
  ...general.map(([keys, , command, args]) => ({ key: `space ${keys}`, command, ...(args ? { args } : {}), when: NORMAL })),
];
// These come last on purpose: where two extensions bind a key, VS Code prefers the
// one further down its own list, and Tab and Ctrl+C have to win over VSCodeVim's.
const direct = commands.flatMap(([command, , , keys]) => (keys ?? []).flatMap(([key, extra, os]) => {
  const b = { ...(os === 'mac' ? { key, mac: key } : { key }), command, when: [ORG, '!editorReadonly', extra].filter(Boolean).join(' && ') };
  // Say so when the key comes from insert mode, so the command can stay in it.
  if (/vim\.mode == 'Normal'|vim\.mode != 'Insert'|vim\.mode == 'Visual/.test(extra ?? '')) return [b];
  return [...(/vim\.mode == 'Insert'/.test(extra ?? '') ? [] : [b]), { ...b, args: { insert: true }, when: /vim\.mode == 'Insert'/.test(extra ?? '') ? b.when : `${b.when} && vim.mode == 'Insert'` }];
})).map(b => (b.mac ? { key: b.key.replace('cmd', 'ctrl'), ...b, key: b.key.replace('cmd+', 'ctrl+') } : b));

const nice = k => k.split(' ').map(x => x === 'space' ? 'SPC' : x === 'enter' ? 'RET' : x === 'backspace' ? 'DEL' : x === 'shift+/' ? '?' : x === 'shift+tab' ? 'S-Tab' : x === 'tab' ? 'Tab' : x === 'shift+.' ? '>' : x === 'shift+,' ? '<'
  : /^shift\+[a-z]$/.test(x) ? x[6].toUpperCase() : x.replace(/ctrl\+/, 'C-').replace(/alt\+/, 'M-').replace(/cmd\+/, 'Cmd-').replace(/shift\+/, 'S-').replace('enter', 'RET')).join(' ');
export const orgKeys = commands.map(([command, title, spc, keys]) => ({
  command, title, keys: [spc && nice('space ' + spc), ...(keys ?? []).map(k => nice(k[0]))].filter(Boolean).join('   '),
})).filter(k => k.keys).map(k => (k.command === 'org.todo' ? { ...k, keys: 'SPC m t + state key   ' + k.keys } : k));

const PAGE = "activeCustomEditorId == 'org.rendered'";
const manifest = {
  name: 'org-workbench', displayName: 'Org Workbench', version: '0.11.0', publisher: 'scott-local',
  description: 'Org-mode for VS Code with Doom Emacs keys: rendered notes, an agenda, capture and refile, clocking, clock tables, code blocks, TODO states, timestamps and folding.',
  license: 'SEE LICENSE IN LICENSE.txt', private: true,
  engines: { vscode: '^1.90.0' }, categories: ['Programming Languages', 'Other'],
  main: './dist/extension.js', activationEvents: ['onStartupFinished'],
  capabilities: { untrustedWorkspaces: { supported: true }, virtualWorkspaces: false },
  orgKeys,
  contributes: {
    languages: [
      { id: 'org', aliases: ['Org', 'org'], extensions: ['.org', '.org_archive'], configuration: './language-configuration.json' },
      { id: 'jsonc', filenames: ['orgmode.jsonc'] },
    ],
    grammars: [{ language: 'org', scopeName: 'text.org', path: './syntaxes/org.tmLanguage.json', embeddedLanguages: {
      'meta.embedded.block.python': 'python', 'meta.embedded.block.shellscript': 'shellscript', 'meta.embedded.block.latex': 'latex', 'meta.embedded.block.json': 'json', 'meta.embedded.block.matlab': 'matlab', 'meta.embedded.block.c': 'c',
      ...Object.fromEntries(['clojure', 'javascript', 'typescript', 'css', 'html', 'yaml', 'r', 'julia', 'lua', 'sql', 'rust', 'go', 'ini', 'markdown'].map(l => [`meta.embedded.block.${l}`, l])) } }],
    jsonValidation: [{ fileMatch: 'orgmode.jsonc', url: './orgmode.schema.json' }],
    semanticTokenTypes: [
      { id: 'orgTodo', description: 'An unfinished TODO state' }, { id: 'orgDone', description: 'A finished TODO state' },
      { id: 'orgDoneTitle', description: 'The headline of a finished task' }, { id: 'orgPriority', description: 'A priority such as [#A]' },
    ],
    semanticTokenScopes: [{ language: 'org', scopes: {
      orgTodo: ['keyword.other.todo.org', 'keyword.control', 'keyword'], orgDone: ['comment.done.org', 'comment'],
      orgDoneTitle: ['comment.done.org', 'comment'], orgPriority: ['constant.numeric'] } }],
    configuration: { title: 'Org Workbench', properties: {
      'org.settingsFile': { type: 'string', default: '~/.config/orgmode/orgmode.jsonc', scope: 'machine-overridable', markdownDescription: 'File with your org settings: TODO states, agenda files, logging and clocking. Keep it in your dotfiles. Run **Org: Open Org Settings File** to create it.' },
      'org.leaderKeys': { type: 'boolean', default: true, description: 'Use Space as the Doom leader key in org files (Vim normal mode).' },
      'org.indent': { type: 'boolean', default: true, description: 'Indent text on screen to match its heading, like org-indent-mode. The file is not changed.' },
      'org.rendered.fontFamily': { type: 'string', default: '', description: 'Font for rendered notes. Leave it empty for Archivo, which comes with the extension. Code and raw org text use your editor font.' },
      'org.rendered.fontSize': { type: 'number', default: 0, minimum: 0, maximum: 40, description: 'Size of the text in rendered notes, in pixels. 0 uses the size and line height of your editor.' },
      'org.rendered.width': { type: 'number', default: 860, minimum: 300, description: 'Widest that lines get in rendered notes, in pixels.' },
      'org.rendered.lineNumbers': { type: 'string', enum: ['editor', 'on', 'relative', 'off'], default: 'on', enumDescriptions: ['As `editor.lineNumbers` has them for org files', 'Line numbers', 'Distance from the cursor line, counted in lines on screen (a fold is one line)', 'No line numbers'], markdownDescription: 'Line numbers in the gutter of rendered notes. `SPC t l` goes through on, relative and off. The text view keeps `editor.lineNumbers`.' },
      'org.rendered.gitGutter': { type: 'boolean', default: true, markdownDescription: 'Mark lines added, changed or deleted since git last saw the file (its index, as VS Code\'s own gutter does), in the gutter of rendered notes. `SPC t g` switches it.' },
      'org.prettyBullets': { type: 'boolean', default: true, description: 'Show headline stars as bullets, like org-bullets.' },
    } },
    // VS Code's GPU renderer ("on" since some 2026 release means @vscode/editor-view) leaves out bullets, margins and
    // positions, so org files use the normal one. An [org] default outranks the user's general setting.
    // Wrapped lines are slid to the right, which VS Code doesn't know when it picks where to wrap. A wide scroll bar
    // area keeps that many columns free. The minimap would lie over them, and marks in the area would be drawn that wide too.
    configurationDefaults: { '[org]': {
      'editor.semanticHighlighting.enabled': true, 'editor.wordWrap': 'on', 'editor.wrappingIndent': 'same', 'editor.scrollbar.verticalScrollbarSize': 80, 'editor.scrollbar.verticalSliderSize': 14, 'editor.occurrencesHighlight': 'off', 'editor.selectionHighlight': false, 'editor.stickyScroll.enabled': false, 'editor.overviewRulerBorder': false, 'editor.hideCursorInOverviewRuler': true, 'editor.experimentalGpuAcceleration': 'off', 'editor.minimap.enabled': false, 'editor.guides.indentation': false, 'editor.foldingMaximumRegions': 50000, 'editor.quickSuggestions': { other: 'off', comments: 'off', strings: 'off' },
      'editor.wordBasedSuggestions': 'off', 'editor.bracketPairColorization.enabled': false, 'editor.autoClosingBrackets': 'never', 'editor.insertSpaces': true, 'editor.tabSize': 2, 'editor.detectIndentation': false } },
    // The capture view (capture.window "panel"): a tab of its own in the panel, next to the terminal.
    viewsContainers: { panel: [{ id: 'orgCapture', title: 'Org Capture', icon: 'media/capture.svg' }] },
    views: { orgCapture: [{ type: 'webview', id: 'org.captureView', name: 'Capture' }] },
    customEditors: [{ viewType: 'org.rendered', displayName: 'Rendered Org Notes', priority: 'option', selector: [{ filenamePattern: '*.org' }, { filenamePattern: '*.org_archive' }] }],
    commands: [...commands.map(([command, title]) => ({ command, title, category: 'Org' })),
      { command: 'org.openRendered', title: 'Show Rendered Notes', category: 'Org', icon: '$(open-preview)' }, { command: 'org.openText', title: 'Show Org Text', category: 'Org', icon: '$(file-code)' },
      { command: 'org.agendaSnap', title: 'Snap the End to the Next Entry', category: 'Org' },
      { command: 'org.captureInBuffer', title: 'Write More in a Capture Buffer', category: 'Org' }, { command: 'org.captureRefile', title: 'File the Capture Under a Heading…', category: 'Org' }],
    menus: {
      commandPalette: [...commands.filter(c => !/^org\.(clock|openSettings|setUpVim|showKeys|diagnostics|renderedByDefault|editStylesheet|showDefaultStylesheet|agenda|capture)/.test(c[0]) || c[0] === 'org.clockTable' || c[0] === 'org.clockIn').map(([command]) => ({ command, when: `editorLangId == org || ${PAGE}` })),
        ...['org.captureFinish', 'org.captureAbort'].map(command => ({ command, when: 'org.capturing || org.capturePanel' })), ...['org.openRendered', 'org.openText', 'org.agendaSnap', 'org.captureInBuffer', 'org.captureRefile'].map(command => ({ command, when: 'false' }))],
      'webview/context': [{ command: 'org.agendaSnap', when: "webviewId == 'org.agenda' && webviewSection == 'clock'" }],
      'editor/title': [{ command: 'org.openRendered', when: `editorLangId == org && !isInDiffEditor && !${PAGE}`, group: 'navigation@3' }, { command: 'org.openText', when: PAGE, group: 'navigation@3' }],
    },
    keybindings: [...spaces, ...pickers.map(([key, , command]) => ({ key, command, when: `${ORG} && isMac` })), ...folded, ...direct,
      ...popupKeys.map(([key, , command]) => ({ key, command, when: CAPTURE_POPUP }))],
  },
};
fs.writeFileSync(new URL('package.json', import.meta.url), JSON.stringify(manifest, null, 2) + '\n');

const table = ['| Keys | Action |', '| --- | --- |', ...orgKeys.map(k => `| ${k.keys.split('   ').map(x => '`' + x + '`').join(' or ').replace('`SPC m t + state key`', '`SPC m t` then the state\'s key')} | ${k.title.replace('…', '')} |`),
  ...pickers.map(([k, t]) => `| \`${nice(k).replace('Cmd-S-r', 'Cmd-S-R')}\` (Mac) | ${t} |`), ...general.map(([k, t]) => `| \`${nice('space ' + k)}\` | ${t} |`)].join('\n');
const readme = new URL('README.md', import.meta.url);
fs.writeFileSync(readme, fs.readFileSync(readme, 'utf8').replace(/(<!-- keys -->)[\s\S]*(<!-- \/keys -->)/, `$1\n${table}\n$2`));
