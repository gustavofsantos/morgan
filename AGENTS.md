# Morgan Instructions

Morgan is a local app of **boards** (quadros): whiteboards with **notes** (notas) and **lines**, and
taskboards with **tasks** (tarefas), for one person thinking and working with AI agents, that any agent
can read and change over MCP: Claude Code, Cursor, ChatGPT, Gemini or any
MCP client. Hold to these when you change anything:

- **One store, one owner:** the `morgan daemon` process owns the SQLite file. The app and `morgan mcp`
  are its clients over a local socket. No second writer, no agent-only data path.
- **Addresses:** every item an agent can reach has an address, `morgan://<kind>/<id>` (`board`, `note`,
  `task`, `comment`, `line`, `addendum`, `change`, `agent`, `thread`, `message`, `request`). Tools take and return addresses.
- **Taskboards are Linear's, not a whiteboard:** a task is its own record (not a note) with a key
  (`LOJ-14`), a status in one of Linear's five categories (backlog, unstarted, started, completed,
  canceled), a priority (none, urgent, high, medium, low) and an assignee (you or an agent). Giving a task
  to an agent posts it to the agent's mailbox in one thread per task, after the app's 8 s Undo; the task
  shows where the agent's run stands, read from that thread. A task has comments, as Linear's: Markdown,
  oldest first, by the person or an agent (`task_comment`); only the author edits one, the person deletes any
  and an agent only its own; a comment wakes nobody. A taskboard has no notes, colours, addenda or lines.
- **Addenda:** an addendum (adendo) is dated text added to a whiteboard note after it was written,
  without changing the note. It is its own record, not a note. An agent removes only the addenda it added itself; anyone
  else's is refused with `not_author`.
- **Mailboxes, one run per message:** an agent Morgan runs has a mailbox (`#name`). Each message that
  the agent did not write wakes it: the daemon runs its command once in the person's login shell
  (`$SHELL -l -i -c`, pipes, no terminal) and posts what it printed as the agent's reply. The command is
  any CLI the person sets (Claude Code, Cursor CLI, opencode…), a template whose `{% if session %}` and
  `{% if model %}` only choose flags; every value (the message, the session, the instructions) reaches it
  as a `$MORGAN_*` variable, never as command text. One run at a time per mailbox, in the order messages
  came. No process stays up between messages, nothing reads a stream on stdin. Tests never run the real
  `claude`: they set the agent's command to a fake script.
- **Approval requests, never executed by Morgan:** an agent that wants to write outside Morgan parks the
  exact payload (`request_park`, or the Claude Code gate's hook); only the person approves or rejects it,
  for that payload's hash; a runner outside Morgan claims what was approved (a lease), executes it with
  its own credential and records how it went. Rejection, expiry and the result are messages in the
  thread, which wake the agent. Morgan keeps the record and never calls anything outside.
- **Programs write as MCP clients:** `morgan send`, `morgan threads` and the other commands for programs
  call the MCP tools over the socket under `--from`'s name; a CLI command never gets a path of its own.
- **Transparent and reversible:** every write is a **change** (mudança) with an author (you, or the
  MCP client's name). The app shows what an agent changed, and Undo or Revert takes it back.
- **Local-only:** data never leaves the computer through Morgan. No network calls from the app or the
  daemon. The one program Morgan starts is a mailbox agent's command, which the person sets up.
- **Core knows nothing of its shell:** `crates/core` never imports Tauri, sockets or SQLite;
  `frontend/app` never imports Tauri. A shell (Tauri app, CLI) picks and wires the pieces.

Architecture: [docs/architecture.md](docs/architecture.md). Data model: [docs/data-model.md](docs/data-model.md).
Design: [docs/design.md](docs/design.md) (tokens, components, screens); read it before any UI work and keep it true.
The product (screens, flows, scope) and the build order live outside the repo, in the owner's design
canvas "Morgan — nova interface" and the plan "Morgan simples — plano de implementação". The repo keeps
code, these rules and the technical docs. No roadmap file, no decision log, no issues or milestones.

## Out of scope

Do not build these, and do not add hooks "for later". They were in Morgan v1 (commit `a45be8e`,
tag `morgan-v1`) and are gone:

- Documents, a block editor, rich text editing. A note's text is stored as plain text, always; the app
  only draws it as Markdown (lists, bold, code, tables, ```mermaid diagrams and ```math equations, see
  [docs/design.md](docs/design.md)). Writing shows the source in place: no live preview, no toolbar, no
  `$…$` or `$$…$$` math outside a ```math block, no HTML, no syntax colours, no clickable checkboxes.
- Tags, the Knowledge library, pinning, archive views, sorting or filtering boards.
- Comments outside tasks, conflict cards, Automerge or any CRDT.
- A chat or a long-lived agent inside Morgan: the floating conversation, a process that waits for
  events, API key settings, terminals. Mailboxes above are the whole of it.
- Shapes, free text, todo lists, groups, custom components, connector routing.
  A line is straight, 1.5 px, with no label. The one exception is a typed connection inside a diagram,
  which has an arrow, a verb and an optional label; a diagram's frame exists only around its members.
- Diagrams: export, versions, real-time collaboration, diagrams on a taskboard, automatic layout ("Organizar").
- A toolbar. Double-click creates a note; dragging from a note's edge draws a line; Space pans.
- A trash screen. Removing has an 8 s Undo, nothing more.
- Moving a note between whiteboards other than cut and paste. A note never moves to a taskboard:
  "Create task" makes a task of it and the note stays.
- On a taskboard: labels, sub-tasks, relations between tasks, cycles, estimates, due dates,
  comments that wake an agent (the agent's thread is the conversation), "My tasks", multiple selection, column colours,
  limits or folding.
- Sync between local and cloud. Cloud (web shell, server, accounts) is a later, separate product.

## Development

Work on `develop` and push there (continuous integration, no pull requests). Pull before you start.
Commit with conventional commits.

Before every push, run what CI runs: `make check` (the tasks are in the `Makefile`, `make help` lists them;
mise only installs the tool versions in `mise.toml`). It covers:

- Rust: `cargo fmt --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`,
  `cargo test --workspace --locked`, and the coverage gate `make coverage-rust`
  (cargo-llvm-cov, 80% lines of production code).
- Frontend: `pnpm lint` (oxlint, type-aware, with the import boundaries, plus `scripts/module-names.mjs`:
  no two modules whose import paths differ only in case or extension, like `Blocks.tsx` and `blocks.ts`,
  because macOS ignores case and builds the wrong one), `pnpm typecheck` (strict `tsc`),
  `pnpm test`, the coverage gate `pnpm coverage` (80% statements/lines/functions, 70% branches), `pnpm build`.
  CI also runs `pnpm build-storybook`.

Test code is whatever exercises production code: `tests/` dirs and `*_tests.rs` files, never inline
`mod tests { .. }` (inline tests inflate coverage). UI changes come with tests that drive the app with the
in-memory client; `pnpm web` shows the same app in a browser. Fix findings; do not disable rules to get green.

What only the real app shows (pointer and drag input in the WebView, the clipboard, the daemon behind it)
gets a scenario in `e2e/tauri/features` (Gherkin in Portuguese), run by `make app-test` against the built app
through tauri-driver and WebdriverIO with Cucumber, and by the CI job "App (Linux, tauri-driver)". Scenarios
set up boards and check what was saved over MCP, with a Morgan of their own (`MORGAN_HOME` in a temp folder).
Linux needs `webkit2gtk-driver`, `xvfb` and `xclip`; everywhere, `cargo install tauri-driver --locked`.
macOS has no WebDriver for WKWebView, so there the app is checked by hand.

First UI lint rule: **no `useEffect`** (also `useLayoutEffect`). A component that needs an effect needs an
XState machine instead (side effects as machine actions or actors).

Boundaries are checked, not agreed: Cargo only lets a crate see what it declares, and a lint rule fails
the build when anything but `frontend/client-tauri` imports `@tauri-apps/*`.

Complexity limits. The linters fail code that grows past them, so keep code small from the start:

| | Frontend (`.oxlintrc.json`) | Rust (`clippy.toml`) |
| --- | --- | --- |
| Branches per function | complexity 12 | cognitive complexity 15 |
| Lines per function | 80 | 80 |
| Parameters | 3 | 5 |
| Nesting | depth 3, 3 nested callbacks | 5 blocks |
| Per file | 250 lines, 12 runtime imports, no nested ternaries | |

Tests are exempt from the size and import limits, not from complexity. To get under a limit:
pull rules out of a component into a pure, tested function; split a component by what it shows; pass an
options object instead of a fourth parameter; return early instead of nesting; move side effects into an
XState machine. Never add a pin, raise a limit or loosen a rule to get green: split the code.

Examples and test data in tests and docs use the canvas's sample shop: boards such as
"Lançamento da liquidação de verão" and "Fluxo de devoluções e trocas", with notes like "Política de
devoluções". `createSample()` in `@morgan/client` builds it on the in-memory client; `pnpm web` and
Storybook open it. Reuse it instead of writing new fixtures.

## Versions and releases

Morgan ships as one thing, so it has **one version**: `version` under `[workspace.package]` in `Cargo.toml`.
Every crate inherits it (`version.workspace = true`); crates are never versioned apart and never published.
The installers take it from Cargo (`tauri.conf.json` has no `version`), `morgan --version` and the MCP
server info print it (`morgan_protocol::VERSION`). The six `package.json` files mirror it; they are private
and nothing reads them, but keep them equal. Change it only with `make version V=x.y.z`, which rewrites
`Cargo.toml`, every `package.json` and `Cargo.lock` together (CI builds with `--locked`).

The version matters at run time: on the hello, a daemon that sees a client of the same protocol and a
**newer** version answers `Outdated` and steps down for the new one (`welcome()` in
`crates/daemon/src/connection.rs`). So every release needs a strictly higher version, or an old daemon
that is still running keeps serving the new app.

Three other numbers move on their own, in the commit that changes what they guard, not at release time:

| Number | Where | Bump when |
| --- | --- | --- |
| `PROTOCOL_VERSION` | `crates/protocol/src/lib.rs` | a command, reply or event changes shape; then `make protocol` |
| `SCHEMA_VERSION` | `crates/store-sqlite/src/lib.rs` | the database changes: append one step to `MIGRATIONS`, update `schema.sql` to the end state, never edit an old step |
| `EXPORT_VERSION` | `crates/protocol/src/wire.rs` | the export file changes shape (and `frontend/client/src/memory.ts` writes the same number) |

Which part of the app version to raise (before 1.0; 1.0 is the owner's call):

- **patch** (`0.2.1`): fixes only.
- **minor** (`0.3.0`): any new feature, or any release that carries a protocol, schema or export bump.

To release, only when the owner asks for it (a tag publishes the Linux installers and the version that
Homebrew, mise and cargo build; the standing permission to commit and push covers `develop`, not tags):

1. On `develop`: `make version V=x.y.z`, `make check`, commit `chore(release): vx.y.z`, push, CI green.
2. Fast-forward `main` to it: `git push origin develop:main` (`main` only ever moves forward to `develop`).
3. Tag that commit and push the tag: `git tag vx.y.z && git push origin vx.y.z`.
   `.github/workflows/release.yml` refuses a tag that differs from `Cargo.toml`, builds the .deb and .rpm,
   and publishes the GitHub release with notes generated from the commits. No CHANGELOG file.
4. In `gustavofsantos/homebrew-tap`, point `Formula/morgan.rb` at the release: its `url` line takes the
   tag and the full commit sha (`url "https://github.com/gustavofsantos/morgan.git", tag: "vx.y.z",
   revision: "<sha>"`). mise finds the tag on its own; the cargo command in `README.md` names it.

Users install only releases: Homebrew, mise and cargo build a `v*` tag, never `develop`.

`morgan-v1` is the old v1 tag, not a release. Before 0.2.0 nothing was tagged; check `git tag -l 'v*'` and
`gh release list` to see where releases stand.

## Storybook

`pnpm storybook` (or `make storybook`) opens every component and screen at http://localhost:6006,
over a fresh sample shop for each story. Use it to work on a component alone, in the states that are hard to
reach in the app. How it is built, and how to add a story: `frontend/app/src/stories/Introduction.mdx`
(the Introdução page).

- Stories live next to their component as `Name.stories.tsx`, titled in one of the sections (Fundamentos,
  Telas, Whiteboard, Taskboard, Painéis, Peças), story names in Portuguese.
- A new component, or a new state of one (empty, loading, an agent writing, an error), gets a story.
  When a state needs a click or typing to reach, give the story a `play` function.
- Components that take an actor run their real machine under `childOf` (`stories/harness.ts`); floating
  panels go in `staged(height)` (`stories/Stage.tsx`). Never fake a machine's context by hand.
- `stories/stories.test.tsx` renders every story and runs its `play` in `pnpm test`, so a broken story fails
  CI. Stories don't count toward coverage: a component still needs its own tests.
