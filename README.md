# Org Workbench source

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
