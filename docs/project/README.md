# Tarbloom project guide

Tarbloom compares the contents of two npm releases. The command line and web interfaces share an archive reader, comparison engine, and Markdown formatter. It has no service, database, runtime dependencies or tracking.

## Setup

Use Node.js 22 or newer with npm. Clone the repository and run commands from its root. No package installation is needed.

## Checks

- Run `npm test` for parser, comparison, CLI and integration tests.
- Run `npm run build` to produce the single-file web app in `dist/index.html`. Open it locally, try the example, switch the releases, search files and export a report.
- Run `node bin/tarbloom.js examples/before.tgz examples/after.tgz`. Expect status 1 because the sample omits its declaration file. Compare the first archive with itself for a passing run.
- Run `npm run examples` to regenerate the sample archives from source if the demo changes. Review their contents before committing.
- Check the [Chalk example](../corpus.md#try-the-chalk-comparison) using `dist/index.html#chalk`. Confirm the sample switches correctly, and real packages stay local. The public feedback link goes to [the maintainer discussion](https://github.com/jintkim12/tarbloom/discussions/1).

## Operating the project

Keep the parser read-only. No path in the archive should be opened on disk. Do not evaluate scripts, fetch dependencies or send a package to a service. Treat archive metadata as untrusted in every output format. Add tests alongside each change. Use sanitized reproductions with no proprietary package content.

Tag releases from tested commits, updating the manifest, visible version and changelog together. Publish the standalone app and CLI archive on GitHub Releases. The public demo uses the same HTML bundle. Verify the published demo and asset contents after release.

Keep the `npx` examples in the README and the Quick start dialog pinned to a published release commit. Test them in a clean folder against both the Chalk pair and the missing-declaration example before changing the pin.
