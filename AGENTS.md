# Morgan Instructions

Morgan is a local app of **boards** (quadros) with **notes** (notas) and **lines**, for one person
thinking, that any AI agent can read and change over MCP. Morgan has no agent of its own: Claude Code,
Cursor, ChatGPT, Gemini or any MCP client is the agent. Hold to these when you change anything:

- **One store, one owner:** the `morgan daemon` process owns the SQLite file. The app and `morgan mcp`
  are its clients over a local socket. No second writer, no agent-only data path.
- **Addresses:** every item an agent can reach has an address, `morgan://<kind>/<id>` (`board`, `note`,
  `line`, `change`). Tools take and return addresses.
- **Transparent and reversible:** every write is a **change** (mudança) with an author (you, or the
  MCP client's name). The app shows what an agent changed, and Undo or Revert takes it back.
- **Local-only:** data never leaves the computer. No network calls from the app or the daemon.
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

- Documents, block editor, rich text, markdown. A note is plain text, always.
- Tags, the Knowledge library, pinning, archive views, sorting or filtering boards.
- Comments, conflict cards, Automerge or any CRDT.
- An agent inside Morgan: chat, sessions, model or API key settings, the floating conversation, terminals.
- Shapes, free text, todo lists, frames, groups, custom components, connector routing or labels.
  A line is straight, 1.5 px, with no label.
- A toolbar. Double-click creates a note; dragging from a note's edge draws a line; Space pans.
- A trash screen. Removing has an 8 s Undo, nothing more.
- Moving a note between whiteboards other than cut and paste. The only cross-board move is
  "Enviar para taskboard".
- Sync between local and cloud. Cloud (web shell, server, accounts) is a later, separate product.

## Development

Work on `develop` and push there (continuous integration, no pull requests). Pull before you start.
Commit with conventional commits.

Before every push, run what CI runs: `mise run check` (the tasks are in `mise.toml`). It covers:

- Rust: `cargo fmt --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`,
  `cargo test --workspace --locked`, and the coverage gate `mise run coverage-rust`
  (cargo-llvm-cov, 80% lines of production code).
- Frontend: `pnpm lint` (oxlint, type-aware, with the import boundaries), `pnpm typecheck` (strict `tsc`),
  `pnpm test`, the coverage gate `pnpm coverage` (80% statements/lines/functions, 70% branches), `pnpm build`.
  CI also runs `pnpm build-storybook`.

Test code is whatever exercises production code: `tests/` dirs and `*_tests.rs` files, never inline
`mod tests { .. }` (inline tests inflate coverage). UI changes come with tests that drive the app with the
in-memory client; `pnpm web` shows the same app in a browser. Fix findings; do not disable rules to get green.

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

## Storybook

`pnpm storybook` (or `mise run storybook`) opens every component and screen at http://localhost:6006,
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
