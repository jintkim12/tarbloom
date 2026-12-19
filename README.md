# Tarbloom

[Open the app](https://jintkim12.github.io/tarbloom/) · [Download a release](https://github.com/jintkim12/tarbloom/releases/latest) · [Reproduce the package comparisons](docs/corpus.md)

Tarbloom compares two npm tarballs before you publish. A build can pass while the package leaves out the file named in `types`, drops a subpath that consumers import, or ships new generated assets. Tarbloom checks the actual files that would reach users.

Run it offline in one HTML file or in CI with Node.js 22+. Both interfaces use the same comparison engine. No account, dependency installation, or registry access is needed to compare local files.

## Try it

[Explore the Chalk 4 → 5 comparison](https://jintkim12.github.io/tarbloom/#chalk) without downloading a package. The root declaration disappears, but the new manifest points to a declaration under `source/`. [Reproduce all four warnings](docs/corpus.md#try-the-chalk-comparison) or [share what you found on your own release](https://github.com/jintkim12/tarbloom/discussions/1).

The default example uses two small synthetic archives. The candidate still declares `dist/index.d.ts` but omits the file. It also drops the `./legacy` export and changes the minimum Node version. Swap the two archives to see which changes depend on direction.

### Run a comparison in the terminal

With Node.js 22+ and npm, run these two commands in an empty folder. The first downloads two public packages from npm. The second uses `npx` to fetch and run Tarbloom from the [v0.1.0 source commit](https://github.com/jintkim12/tarbloom/commit/8cc758d5c48f26bc7282144aab8ef348fa8123c2). Neither command runs Chalk’s code.

```sh
npm pack --ignore-scripts chalk@4.1.2 chalk@5.0.0
npx --yes --ignore-scripts https://github.com/jintkim12/tarbloom/archive/8cc758d5c48f26bc7282144aab8ef348fa8123c2.tar.gz chalk-4.1.2.tgz chalk-5.0.0.tgz --format markdown
```

Expect four warnings, zero errors and 6,259 extra unpacked bytes. Replace the two filenames in the second command to check your own release. The comparison runs locally.

To reproduce an error from a checkout instead, run

```sh
git clone https://github.com/jintkim12/tarbloom.git
cd tarbloom
node bin/tarbloom.js examples/before.tgz examples/after.tgz
```

The example exits with code 1 for the missing declaration. An identical pair exits with 0.

## Check your release

From your built package directory, pack the published baseline and your candidate. Substitute your actual package name and version.

```sh
npm pack your-package@1.0.0 --ignore-scripts
npm pack --ignore-scripts
```

The first command can contact the npm registry. The second uses your local build. If your project normally builds during `prepack`, run your trusted build step first. Keep the two tarballs in separate directories if their names would collide.

Drop the published archive onto **Baseline** and the new archive onto **Candidate** in [Tarbloom](https://jintkim12.github.io/tarbloom/). For an offline copy, open `Tarbloom.html` from the [release downloads](https://github.com/jintkim12/tarbloom/releases/latest). You can also install the CLI archive from that release into a tools directory with `npm install --ignore-scripts --no-save ./tarbloom-0.1.0.tgz`.

```sh
npx --no-install tarbloom before.tgz after.tgz --format markdown
npx --no-install tarbloom before.tgz after.tgz --format json --fail-on never
```

## Read the report

| Signal | Review |
| --- | --- |
| Error | A newly missing entry file declared by the candidate. Check build output, ignored files and manifest paths. |
| Warning | A dropped export, command or declaration, a changed package type, Node range or peer requirement, or an ambiguous target. Decide if the change is intentional. |
| Note | An issue already present in the baseline. |
| File change | A path was added or removed, or its SHA-256 changed. Equal byte counts can still mean different content. |

The checker inspects `main`, `module`, `types`, `typings`, `bin` and `exports`. It expands subpath patterns against packed files and considers conditional entry points. The [validation set](docs/corpus.md) covers 4,303 files from 12 public archives. These are test inputs. The checks approximate module resolution and cannot prove runtime compatibility, type correctness, or semver compliance.

## Use in CI

In a GitHub Actions job with Node.js 22+ and npm, add this step after creating the two archives. Adjust the filenames to match your build. It downloads the pinned Tarbloom version, writes the report to the job summary and fails on new missing files or more than 8 KiB of unpacked growth.

```yaml
- name: Review package contents
  shell: bash
  run: |
    npx --yes --ignore-scripts https://github.com/jintkim12/tarbloom/archive/8cc758d5c48f26bc7282144aab8ef348fa8123c2.tar.gz \
      before.tgz after.tgz --max-growth 8192 --format markdown >> "$GITHUB_STEP_SUMMARY"
```

| Option | Behavior |
| --- | --- |
| `--format text\|markdown\|json` | Text is the default. Text and Markdown show up to 20 findings and the 10 largest file changes. JSON contains the full report. |
| `--fail-on error\|warning\|never` | Defaults to error. Warning also includes errors. Never disables the severity check. |
| `--max-growth N` | Fails if unpacked bytes grow by more than N, independently of severity. |

Exit code 0 means the chosen checks passed. Code 1 means the severity or size threshold was reached. Code 2 means an input or option was invalid.

## Limits and privacy

Tarbloom reads gzip-compressed npm tarballs in memory. It neither extracts files nor runs package scripts. The web app makes no network requests while comparing. Review package metadata and paths before sharing reports.

Each input must contain one top-level folder with a UTF-8 `package.json`, a name and a version. The two names must match. Limits per archive are 32 MiB compressed, 128 MiB inflated including tar headers, 10,000 regular files and 1 MiB for the manifest. Links, duplicate paths, unsupported archive members and overly complex export maps are rejected.

## Development

Run `npm test` and `npm run build`. Open `dist/index.html` to use the local build. To self-host, serve that single file at the root of any static HTTPS site. No server-side code or credentials are needed. See the [project guide](docs/project/README.md) and [contribution notes](CONTRIBUTING.md). Released under the [MIT license](LICENSE).
