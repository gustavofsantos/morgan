# Morgan

Local apps for thinking and working with AI agents, for one person (the owner) on their own computer.
This is Morgan V4: a Rust monorepo with native windows on GPUI Kit, one folder
per product, and `shared/` for what knows nothing of any product. The only product so far is Morgan
Issues: a tracker with a window for the owner and the `mi` command for agents.

Morgan 0.3.x (Tauri, React, an MCP server, whiteboards) is another code base, at tag `v0.3.1`. Nothing
of it is here: the `mcp__morgan__*` tools talk to that app, and untracked `ui/`, `crates/` or
`shells/`, left by a visit to it, are its build output.

## Map

- `shared/ui` (`morgan-ui`): theme, fonts, icons and components on GPUI Kit.
- `shared/ipc` (`morgan-ipc`): an app and its daemon over a local socket.
- `issues/model`: the types that cross boundaries. `issues/core`: the rules. `issues/store`: SQLite.
- `issues/workspace`: git and a project's scripts. `issues/automation`: automations' YAML. `issues/daemon`: the process that owns the data.
- `issues/client`: how to reach the daemon. `issues/cli`: the `mi` binary. `issues/app`: the window.
- `tools/checks` (`morgan-checks`): repository rules written as tests. `tools/`: scripts and hooks.

Read the `CLAUDE.md` of a folder before changing it: it has what is specific to it. For what a file
is about, `grep -m1 '^//!' issues/app/src/*.rs` prints the first line of each.

## Settled: do not reopen or work around

- The owner decides the product. Build what was asked; an idea beyond it is a question, not code.
- A new product, crate, dependency, top-level folder or crate edge needs the owner's yes first.
- Extend what exists: look in `morgan-ui`, then in the crate, before writing a helper or component.
- No MCP server: agents use the CLI. Interface text is English.
- GPUI Kit is pinned exactly, and only `morgan-ui` depends on it.
- What is decided about Morgan Issues, and what is still open, is in `issues/CLAUDE.md`.

## Dependency rules (tested in `tools/checks`)

1. `shared/` never depends on a product, and a product never depends on another.
2. The interface goes through the client, never to rules or storage. The exact crates each crate may
   use are `EDGES` in `tools/checks/tests/dependency_tests.rs`.

## Commands

- `make test MOD=<crate>`, `make lint MOD=<crate>`: one crate, by package name. Use these while working.
- `make check`: everything CI runs. Run it before every push. `make setup` installs its tools.
- `make run`, `make screenshot`: open the app, or save what it draws to `shots/`.
- `make coverage`: tests, failing under 80% of lines covered, with higher floors for the rules, the
  data, git and the socket, counted from their own tests (see the Makefile).
- `make mutants`: after changing one of the critical flows (`CRITICAL` in the Makefile: write rights,
  removals, workspaces, the database), and only then. A mutant it reports needs a test that notices it.

## Code

- One concept per file, named after it, at most 250 lines.
- Tests go in the crate's `tests/` folder, never inline.
- Do not crash: no `unwrap`, `expect`, `panic!` or indexing outside tests. Return the error.
- To silence a lint, `#[expect(lint, reason = "...")]` on the smallest item. Never loosen a rule in
  `Cargo.toml`, `clippy.toml`, `.jscpd.json` or a coverage floor to get green: change the code.
- A rule that can be checked becomes a lint or a test, not a paragraph here.
- A change that makes a `CLAUDE.md` or the README untrue updates it in the same commit.

## Git

Work on `develop` and push there (no pull requests). `main` holds what is released: only the owner
merges into it and tags, so never push to it. Pull first; other sessions may share this
checkout, so commit only your own files. Conventional commits. CI must be green on Linux and macOS.
Port code from 0.3.x with `git show v0.3.1:<path>`. No tag or release unless the owner asks.
