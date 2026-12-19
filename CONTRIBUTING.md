# Contributing to Tarbloom

Start with the [project guide](docs/project/README.md). A good issue describes what was packaged, what you expected, and what Tarbloom reported. Include your Node or browser version. Use a tiny synthetic package or the exact versions of two public npm packages.

Please keep private tarballs, internal paths, tokens and credentials out of issues. Reproduce the problem with invented names and a short manifest when possible.

For a change, include a regression test, run `npm test` and `npm run build`, and describe the effect on existing CLI output or exit codes. Additions should work offline without third-party runtime dependencies. Please avoid committing generated builds or the registry corpus.
