import fs from 'node:fs';
const src = (names, scope, lang) => ({
  begin: `(?i)^[ \\t]*(#\\+begin_src)[ \\t]+(${names})\\b(.*)$`, end: '(?i)^[ \\t]*(#\\+end_src)[ \\t]*$', name: 'meta.block.src.org',
  beginCaptures: { 1: { name: 'keyword.control.block.org' }, 2: { name: 'entity.name.type.org' }, 3: { name: 'variable.parameter.org' } },
  endCaptures: { 1: { name: 'keyword.control.block.org' } }, contentName: `meta.embedded.block.${lang}`, patterns: [{ include: scope }],
});
const block = (name, content, patterns = []) => ({
  begin: `(?i)^[ \\t]*(#\\+begin_${name})\\b(.*)$`, end: `(?i)^[ \\t]*(#\\+end_${name})[ \\t]*$`, name: `meta.block.${name}.org`,
  beginCaptures: { 1: { name: 'keyword.control.block.org' }, 2: { name: 'variable.parameter.org' } }, endCaptures: { 1: { name: 'keyword.control.block.org' } },
  contentName: content, patterns,
});
const around = (c, scope, inner) => ({
  match: `(?<=^|[\\s\\-({'"])(${c})(?=\\S)([^${c}]*?\\S)(${c})(?=$|[\\s\\-.,;:!?'")}\\[])`,
  captures: { 1: { name: `punctuation.definition.${scope}.org` }, 2: { name: scope, ...(inner ? { patterns: inner } : {}) }, 3: { name: `punctuation.definition.${scope}.org` } },
});
const heading = n => ({
  begin: `^(\\*{${n === 6 ? '6,' : n}})(?=[ \\t])`, end: '$', name: `heading.${n}.org markup.heading.${n}.org entity.name.section.org`,
  beginCaptures: { 1: { name: 'punctuation.definition.heading.org' } },
  patterns: [{ match: '[ \\t](:[\\w@#%:]+:)[ \\t]*$', captures: { 1: { name: 'entity.name.tag.org' } } }, { include: '#inline' }],
});
const grammar = {
  $schema: 'https://raw.githubusercontent.com/martinring/tmlanguage/master/tmlanguage.json', name: 'Org', scopeName: 'text.org',
  patterns: [{ include: '#block' }],
  repository: {
    block: { patterns: [
      ...[1, 2, 3, 4, 5, 6].map(heading),
      src('python|jupyter-python', 'source.python', 'python'), src('sh|bash|zsh|shell', 'source.shell', 'shellscript'), src('latex|tex', 'text.tex.latex', 'latex'),
      src('json', 'source.json', 'json'), src('matlab|octave', 'source.matlab', 'matlab'), src('c|cpp|C\\+\\+', 'source.cpp', 'c'),
      block('src', 'markup.raw.block.org'), block('example', 'markup.raw.block.org'), block('export', 'markup.raw.block.org'), block('comment', 'comment.block.org'), block('quote', 'markup.quote.org', [{ include: '#inline' }]),
      { match: '(?i)^[ \\t]*(#\\+(?:begin:|end:))[ \\t]*(\\S+)?(.*)$', captures: { 1: { name: 'keyword.control.block.org' }, 2: { name: 'entity.name.type.org' }, 3: { name: 'variable.parameter.org' } } },
      { match: '(?i)^(#\\+title:)[ \\t]*(.*)$', captures: { 1: { name: 'keyword.other.directive.org' }, 2: { name: 'markup.heading.title.org entity.name.section.org' } } },
      { match: '^[ \\t]*(#\\+[\\w@]+(?:\\[[^\\]]*\\])?:)[ \\t]*(.*)$', captures: { 1: { name: 'keyword.other.directive.org' }, 2: { name: 'string.unquoted.org' } } },
      { match: '^[ \\t]*#(?: .*)?$', name: 'comment.line.org' },
      { match: '^[ \\t]*(CLOCK:)(.*?)(=>)?([ \\t]*-?\\d+:\\d\\d)?[ \\t]*$', captures: { 1: { name: 'keyword.other.clock.org' }, 2: { patterns: [{ include: '#time' }] }, 3: { name: 'punctuation.separator.org' }, 4: { name: 'constant.numeric.org' } } },
      { match: '\\b(SCHEDULED|DEADLINE|CLOSED):', captures: { 0: { name: 'keyword.other.planning.org' } } },
      { begin: '(?i)^[ \\t]*(:PROPERTIES:)[ \\t]*$', end: '(?i)^[ \\t]*(:END:)[ \\t]*$', name: 'meta.drawer.org', beginCaptures: { 1: { name: 'comment.block.drawer.org' } }, endCaptures: { 1: { name: 'comment.block.drawer.org' } },
        patterns: [{ match: '^[ \\t]*(:[^\\s:]+\\+?:)(.*)$', captures: { 1: { name: 'variable.other.property.org' }, 2: { name: 'string.unquoted.org' } } }] },
      { match: '^[ \\t]*(:[\\w-]+:)[ \\t]*$', captures: { 1: { name: 'comment.block.drawer.org' } } },
      { match: '^[ \\t]*(\\|[-+|]*)$', name: 'punctuation.definition.table.org' },
      { begin: '^[ \\t]*(?=\\|)', end: '$', patterns: [{ match: '\\|', name: 'punctuation.definition.table.org' }, { include: '#inline' }] },
      { match: '^[ \\t]*([-+]|\\d+[.)])(?=[ \\t]|$)(?:[ \\t]+(\\[[ X-]\\]))?(?:[ \\t]+(.*?)[ \\t]+(::)(?=[ \\t]|$))?', captures: { 1: { name: 'punctuation.definition.list.begin.org' }, 2: { name: 'constant.language.checkbox.org' }, 3: { name: 'markup.bold.org' }, 4: { name: 'punctuation.separator.org' } } },
      { include: '#inline' },
    ] },
    inline: { patterns: [
      { include: '#time' },
      { match: '(\\[\\[)([^\\]]+)(?:(\\]\\[)([^\\]]+))?(\\]\\])', captures: { 1: { name: 'punctuation.definition.link.org' }, 2: { name: 'markup.underline.link.org' }, 3: { name: 'punctuation.definition.link.org' }, 4: { name: 'string.other.link.title.org' }, 5: { name: 'punctuation.definition.link.org' } } },
      { match: 'https?://[^\\s>\\])]+', name: 'markup.underline.link.org' },
      { match: '\\[(?:\\d*%|\\d*/\\d*)\\]', name: 'constant.numeric.cookie.org' },
      { match: '\\[fn:[^\\]]*\\]', name: 'markup.underline.link.org' },
      around('=', 'markup.inline.raw.org'), around('~', 'markup.inline.raw.org'),
      around('\\*', 'markup.bold.org', [{ include: '#inline' }]), around('/', 'markup.italic.org'), around('_', 'markup.underline.org'), around('\\+', 'markup.strikethrough.org'),
      { match: '\\$[^\\s$](?:[^$]*[^\\s$])?\\$|\\\\\\(.*?\\\\\\)|\\\\\\[.*?\\\\\\]', name: 'markup.math.org string.other.math.org' },
    ] },
    time: { patterns: [
      { match: '<\\d{4}-\\d\\d-\\d\\d[^>\\n]*>', name: 'constant.other.timestamp.active.org constant.numeric.org' },
      { match: '\\[\\d{4}-\\d\\d-\\d\\d[^\\]\\n]*\\]', name: 'comment.timestamp.inactive.org' },
    ] },
  },
};
fs.writeFileSync(new URL('syntaxes/org.tmLanguage.json', import.meta.url), JSON.stringify(grammar, null, 1) + '\n');
