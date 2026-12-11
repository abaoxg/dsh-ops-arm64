# Contributing

Thanks for taking the time. This project patches a dependency, so the bar for
"correct" is higher than usual: a wrong patch silently corrupts someone's
install.

## Ground rules

1. **Patches are data.** Do not add code paths that edit files directly. Add an
   entry to `patchesFor()` in `src/patch-source.mjs`.
2. **Exact matches only.** A `find` string must appear exactly once in the
   pristine file. No regex, no fuzzy matching, no "close enough".
3. **Fail closed.** A patch that cannot match must abort the run, never skip.
4. **Every patch gets a test.** The suite is what proves an anchor still points
   at something real.

## Adding a patch

1. Add the entry:

```js
{
  id: 'short-stable-name',
  group: 'runtime' | 'install' | 'ui',
  file: 'lib/path/to/file.js',
  find: 'exact upstream text before the change',
  replace: 'exact text after the change',
  marker: 'a short tag for reports',
  title: 'One line, imperative mood',
  why: 'One or two sentences: what breaks without this.',
}
```

2. Regenerate the fixtures so the new anchor has a pristine source:

```bash
node scripts/make-fixtures.mjs "$DSH_HOME/profiles/web/node_modules/dsh-ops"
```

3. Add a test in `test/patches.test.mjs` asserting the change is minimal — that
   unrelated lines survive and the file stays syntactically valid.

4. Run the suite:

```bash
npm test
```

## Style

- ESM only, Node built-ins only. No dependencies.
- JSDoc on exported functions; type-checked by editor, not by a build step.
- Comments explain *why*, not *what*. If a line exists because upstream is
  surprising, say so.
- English in code and comments; Chinese is welcome in docs and issues.

## Reporting a broken patch

When `apply` refuses after an upstream upgrade, open an issue with:

- the upstream version (`node -p "require('dsh-ops/package.json').version"`);
- the output of `node src/cli.mjs status --profile web`;
- the relevant few lines of the file that went stale.

The third part is what makes a fix quick.

## What not to send

- A patch that skips when unmatched.
- Changes to upstream files beyond what the patch set needs.
- Vendored copies of `dsh-ops` source.
