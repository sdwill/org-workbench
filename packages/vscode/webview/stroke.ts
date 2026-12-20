// Key presses by the names that the list of keys uses.
export const pretty = (k: string) => k.replace(/shift\+([a-z])(?![a-z])/g, (_, c) => c.toUpperCase()).replace('shift+/', '?').replace('shift+. shift+.', '>>').replace('shift+, shift+,', '<<').replace(/ctrl\+/g, 'C-').replace(/alt\+/g, 'M-').replace(/cmd\+/g, 'Cmd-').replace(/shift\+/g, 'S-').replace(/enter/g, 'RET').replace('backspace', 'DEL').replace('space', 'SPC').replace('tab', 'TAB');
const PUNCT: Record<string, string> = { Period: '.', Comma: ',', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', Space: 'space', Enter: 'enter', NumpadEnter: 'enter', Tab: 'tab', Escape: 'escape', Backspace: 'backspace', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
export const order = (k: string) => { const p = k.split('+'), key = p.pop(); return [...['ctrl', 'shift', 'alt', 'cmd'].filter(m => p.includes(m)), key].join('+'); };
export function strokeOf(e: KeyboardEvent): string | undefined {
  if (/^(Shift|Control|Alt|Meta|CapsLock)/.test(e.key) || (/^(Dead|Process|Unidentified)$/.test(e.key) && !e.altKey)) return undefined;
  // With Option held a Mac reports the accented letter, so go by the key itself there.
  const key = /^[a-z0-9]$/i.test(e.key) && !e.altKey ? e.key.toLowerCase() : PUNCT[e.code] ?? (/^(Key|Digit)/.test(e.code) ? e.code.slice(-1).toLowerCase() : e.key.toLowerCase());
  return order([e.ctrlKey && 'ctrl', e.shiftKey && 'shift', e.altKey && 'alt', e.metaKey && 'cmd', key].filter(Boolean).join('+'));
}
