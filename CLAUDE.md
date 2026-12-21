# Org Workbench

A VS Code extension for org-mode with Doom Emacs keys. Read `docs/handoff.md` first: it holds the project's state, what Scott
has asked for, open questions and things to take care with. This file holds the rules for working on it.

## Git workflow

- Commit to `main`. A change is a normal commit: no version bump, no tag.
- Use a short-lived branch only for large or uncertain work (a new feature over several sessions, an experiment). Merge it into
  `main` when it works, or delete it.
- Commit or push only when Scott asks. Split unrelated changes into separate commits.
- Never rewrite commits that are already on `origin` without asking first.

## Releases

A release happens only when Scott asks for one (usually to install a new `.vsix`). It is one commit, `X.Y.Z: <summary>`, that:

1. Sets the version in `packages/vscode/manifest.mjs` and `packages/vscode/package.json`.
2. Moves the "Unreleased" row of the version table in `docs/handoff.md` into a row for the new version, and updates the
   "updated for" line at the top.
3. Is tagged with an annotated tag: `git tag -a vX.Y.Z -m "Org Workbench X.Y.Z"`, pushed with `git push origin vX.Y.Z`.

Bump the patch number (0.10.1) for fixes only and the minor number (0.11.0) for new features. Then `npm run package` writes
`dist/org-workbench.vsix`.

## Keep the handoff up to date

`docs/handoff.md` should always describe the project as it is. Update it in the same commit as the change:

- Every change worth noting goes in the "Unreleased" row of the version table.
- New requests or preferences from Scott go under "What Scott has asked for"; answered or new questions under "Open".
- Anything surprising that a later session could trip over goes under "Take care with".
- Changes to the layout of the code, the build or the tests go in their sections.

User-facing features, keys and settings are documented in `packages/vscode/README.md`; keep that current too.

## Conventions

- `packages/core` has no VS Code or Node APIs (the type check enforces it).
- `package.json`, the grammar and the README's key table are generated: edit `keys.mjs`, `manifest.mjs` and `grammar.mjs`.
- New stylesheet settings: define them in `webview/style.css` and list them, commented out with their defaults, in
  `media/org.css`. That file is only a template for a new `org.css`, so tell Scott to add them to his own.
- Scott's notes are private. Use made-up files or copies in tests, and never publish anything from them.

## Build and test

```
npm install        # once, and when dependencies change
npm test           # type check and core tests; run before every commit
npm run build      # writes packages/vscode/dist/
code --extensionDevelopmentPath="$PWD/packages/vscode" ~/Documents/notes   # try it without installing
```

After a rebuild, **Developer: Reload Window** in that window picks up the change.
