# Morgan

Local apps for thinking and working with AI agents, for one person. A Rust monorepo: one folder per
product, and `shared/` for what knows nothing of any product. The first product is Morgan Issues.

## Map

- `shared/ui` (`morgan-ui`): theme, fonts, icons and components on GPUI Kit.
- `shared/ipc` (`morgan-ipc`): an app and its daemon over a local socket.
- `issues/model`: the types that cross boundaries. `issues/core`: the rules. `issues/store`: SQLite.
- `issues/daemon`: the process that owns the data. `issues/client`: how to reach it.
- `issues/cli`: the `mi` binary. `issues/app`: the window.
- `tools/checks` (`morgan-checks`): repository rules written as tests.

Each folder has its own `CLAUDE.md` with what is specific to it.

## Dependency rules (tested in `tools/checks`)

1. `shared/` never depends on a product.
2. A product never depends on another product.
3. The interface goes through the client, never to rules or storage. The exact crates each crate may
   use are listed in `tools/checks/tests/dependency_tests.rs`.
4. Only `morgan-ui` depends on GPUI Kit.

## Commands

- `make check`: everything CI runs. Run it before every push.
- `make test MOD=<crate>`, `make lint MOD=<crate>`: one crate, much faster.
- `make run`, `make screenshot`: open the app, or save what it draws to `shots/`.
- `make coverage`: tests, failing under 80% of lines covered.
- `make setup`: install the checking tools.

## Code

- One concept per file, named after it, at most 250 lines.
- Tests go in the crate's `tests/` folder, never inline.
- Do not crash: no `unwrap`, `expect`, `panic!` or indexing outside tests. Return the error.
- To silence a lint, `#[expect(lint, reason = "...")]` on the smallest item. Never loosen a rule in
  `Cargo.toml`, `clippy.toml` or `.jscpd.json` to get green: change the code.
- A rule that can be checked becomes a lint or a test, not a paragraph here.
- Interface text is English. No MCP server: agents use the CLI.

## Git

Work on `v4-develop` and push there (no pull requests). Pull first. Conventional commits. CI must be
green on Linux and macOS. The `develop` branch holds Morgan 0.3.x; port code from it with
`git show develop:<path>`. No tag or release unless the owner asks.
