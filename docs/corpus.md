# Comparing six npm release pairs

Tarbloom read **4,303 regular files across 12 published archives**. Comparing each archive with itself produced zero changed files and zero findings. The table shows the separate comparisons across major versions.

| Package | Versions | Files | Added | Removed | Changed | Errors | Warnings | Notes |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| chalk | 4.1.2 → 5.0.0 | 7 → 12 | 8 | 3 | 4 | 0 | 4 | 0 |
| nanoid | 3.3.8 → 4.0.0 | 26 → 15 | 1 | 12 | 10 | 0 | 7 | 0 |
| openai | 4.104.0 → 5.0.0 | 1194 → 1712 | 656 | 138 | 759 | 0 | 86 | 0 |
| prettier | 2.8.8 → 3.0.0 | 34 → 54 | 49 | 29 | 4 | 0 | 2 | 0 |
| react | 18.3.1 → 19.0.0 | 20 → 27 | 18 | 11 | 9 | 0 | 0 | 0 |
| zod | 3.25.76 → 4.0.0 | 596 → 606 | 10 | 0 | 30 | 0 | 0 | 0 |

A changed file has the same path and different contents. Warnings flag changes for a maintainer to review. For example, Chalk 5.0.0 added an export map and changed its Node.js version range. Major releases can make these changes intentionally. Counts alone establish neither defects nor runtime compatibility. These packages were test inputs. Their inclusion implies no adoption or endorsement.

## Try the Chalk comparison

[Explore the four warnings in your browser](https://jintkim12.github.io/tarbloom/#chalk). The example bundles only file paths, sizes, hashes and relevant manifest fields. It reproduces the comparison offline. No Chalk source code runs.

Chalk 4.1.2 used `main` to point at `source`. Version 5.0.0 removes that field, sets `type` to `module`, introduces an `exports` map and changes the supported Node.js range. A package that imports only `chalk` and one that relies on a private subpath may see different results. Review [Node’s package entry point rules](https://nodejs.org/api/packages.html#package-entry-points) and test the imports that matter for your consumers.

To check the results, run the following in an empty folder, then drop the two archives into [Tarbloom](https://jintkim12.github.io/tarbloom/), older version first.

```sh
npm pack --ignore-scripts chalk@4.1.2 chalk@5.0.0
```

The unpacked size grew from 35,047 to 41,306 bytes. Notice that the root-level `index.d.ts` disappeared. Filtering by `index.d.ts` shows a declaration under `source/`, where the new manifest points. Seeing a file removed alone would miss that distinction.

For maintainers regenerating the example, run `node scripts/chalk.js PATH_TO_ARCHIVES` from this repository. The script checks that the condensed snapshots produce the same report as the original tarballs.

## Reproduce

From the repository root with Node.js 22 or newer, create a fresh directory. Only the npm download step requires registry access.

```sh
mkdir corpus
npm pack --ignore-scripts --pack-destination corpus --json chalk@4.1.2 chalk@5.0.0 nanoid@3.3.8 nanoid@4.0.0 openai@4.104.0 openai@5.0.0 prettier@2.8.8 prettier@3.0.0 react@18.3.1 react@19.0.0 zod@3.25.76 zod@4.0.0 | node scripts/corpus.js corpus --npm-json
```

The script checks names, versions and self-comparisons before printing the table. With `--npm-json`, it also checks compressed and unpacked byte counts, file paths and file sizes against npm's inventory. npm 11.13.0 counted 146 directory headers in the two OpenAI archives. The script excludes empty root and parent entries for that comparison.

To rerun offline using only the downloaded tarballs, run `node scripts/corpus.js corpus`. To inspect one pair in detail, run `node bin/tarbloom.js corpus/chalk-4.1.2.tgz corpus/chalk-5.0.0.tgz`. Neither command executes code from the packages.
