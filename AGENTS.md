# Morgan Instructions

Morgan is an **AI-native** application: AI agents are first-class users next to people, and the product is
designed around that from the start, not bolted on. When you design or change a feature, hold to these:

- **Shared state:** agents and the app read and write the same store. No agent-only data paths.
- **Machine-readable surface:** expose capabilities as small, explicit, typed MCP tools with clear
  descriptions and structured results, so an agent can discover and compose them.
- **Transparent and reversible:** agent changes are visible in the app and undoable like any other edit.
- **Local-first:** data stays on the user's machine.

Architecture: [docs/architecture.md](docs/architecture.md) (processes, shared core, CRDT peers, how the app sees MCP writes).
Data model: [docs/data-model.md](docs/data-model.md) (entities, SQLite tables, storage rules).
Both are short copies; the engineering doc (private) stays the source for decisions:
https://claude.ai/artifact/YT3ntpWEpgeyZjYt6EnrXh#e0e08f7b-5572.mxk1r3cjdzz.6943
Design: [docs/design.md](docs/design.md) (tokens, components, screens).
Read it before any UI work and keep it true. `pnpm design` starts Storybook at
http://localhost:6006: stories sit next to the components in `ui/src` (`*.stories.tsx`) and run
against an in-memory fake core, so prototypes and production share one source and a prototype that
works is already bundle-ready (details in docs/design.md, "Working on the design"). Roadmap:
[docs/roadmap.md](docs/roadmap.md). Examples and test data in stories, tests, fixtures and docs use the one sample shop and its
people (docs/design.md, "Sample data").

Telemetry: [docs/telemetry.md](docs/telemetry.md) (dev-only spans and logs, `pnpm telemetry`). Check it before
and after perf-sensitive changes.

## Development instructions

Keep work on the branch `develop`. Do not switch from branches. If you are on a Git branch that is not `develop`, switch to `develop` and pull from origin before write any code.

Commit using conventional commits pattern.

Static analysis (front-end): `pnpm lint` (oxlint, type-aware, config in `ui/.oxlintrc.json`) and
`pnpm typecheck` (strict `tsc`). Both run in CI and in the `.githooks/pre-commit` git hook (installed by
`pnpm install`). A Claude Code `PostToolUse` hook (`tools/hooks/lint-edited.mjs`) lints each edited
`ui/src` file and reports errors back immediately. Coverage gate: `pnpm --filter morgan-ui coverage` fails under 80% statements/lines/functions (70% branches)
of production UI code (vitest + happy-dom; entry point, icons and dev telemetry excluded in `ui/vite.config.ts`). CI runs it.
Rust coverage gate: `pnpm coverage:rust` (cargo-llvm-cov; `cargo install cargo-llvm-cov --locked`) fails under 80%
lines of production code. Test code is whatever describes or exercises production code: `tests/` dirs and `*_tests.rs`
files, so unit tests live in those files, never inline `mod tests { .. }` (inline tests would inflate the numbers).
The `morgan mcp` integration tests close stdin so the child process flushes its coverage profile.
UI changes come with their stories (a story per state); `pnpm --filter morgan-ui build-storybook` must build.
Fix findings; do not disable rules to get green.
First lint rule: **no `useEffect`** (also `useLayoutEffect`). If a component needs an effect, it needs an XState machine
instead (side effects as machine actions/actors). Legacy files are downgraded to warnings in `ui/.oxlintrc.json` until migrated.

Complexity limits. The linters fail code that grows past them, so keep code small from the start:

| | UI (`ui/.oxlintrc.json`) | Rust (`clippy.toml`) |
| --- | --- | --- |
| Branches per function | complexity 12 | cognitive complexity 15 |
| Lines per function | 80 | 80 |
| Parameters | 3 | 5 |
| Nesting | depth 3, 3 nested callbacks | 5 blocks |
| Per file | 250 lines, 12 runtime imports, no nested ternaries | |

Tests and stories are exempt from the size and import limits, not from complexity. The edit hook reports a finding
as soon as you save the file (oxlint for `ui/src`, clippy for the edited crate's file); CI and the pre-commit hook run
`pnpm lint` and `cargo clippy --workspace --all-targets -- -D warnings`. To get under a limit: pull the rules out
of a component into a pure, tested function (like `session/transcriptRows.ts`); split a component by what it shows;
pass an options object instead of a fourth parameter; return early instead of nesting; move side effects into an
XState machine. Code that was over a limit when the limits came in is pinned: in `ui/.oxlintrc.json` an override with
the file's current value, in Rust `#[expect(clippy::…, reason = "legacy …")]`. A pinned file can shrink, never grow.
When you shrink one, lower or delete its pin (a fulfilled Rust `expect` fails the build until removed). Never add a
pin, raise one, or loosen a limit to get green: split the code.

## Where the work is

All planned work lives as GitHub issues in `gustavofsantos/morgan`, grouped by milestone:
`M1.1 Canvas core` → `M1.2 Documents` → `M1.3 Tags and Home` → `M1.4 Knowledge`.
Priority set by the owner: after `M1.5 Whiteboard and board engine`, take the `Terminal:` issues in
`M6 Custom components` (#181 to #187) before any other milestone.
Each issue is self-contained: why, requirements (EARS: "WHEN …, THE … SHALL …"), notes, and a
`Depends on #n` line. The quoted "Project context" block at the end of every issue summarizes the
architecture; the engineering doc above stays the source for decisions.

Labels: `core` (Rust core), `ui` (React UI), `mcp` (`morgan mcp`), `store` (SQLite and indexes),
`spike` (throwaway exploration), `decision` (a choice to make, not code), `polish`, `perf`, `infra`,
and `in-progress` (claimed).

## Picking and managing a task

1. **Pick:** the lowest open milestone first. Take an issue without the `in-progress` label whose
   `Depends on` issues are all closed.
   `gh issue list --milestone "M1.1 Canvas core" --state open --json number,title,labels`
   `gh issue view <n>`
2. **Claim before writing code:** add the label and say who you are, so other agents skip it.
   `gh issue edit <n> --add-label in-progress`
   `gh issue comment <n> --body "Claimed by <agent or session>. Plan: <one or two lines>."`
3. **Work:** on `develop` (see above). Pull first; keep commits small; reference the issue in each
   commit message (`Refs #<n>`). Run `cargo test --workspace` and
   `pnpm --filter morgan-ui lint && pnpm --filter morgan-ui test && pnpm --filter morgan-ui build`
   before every commit. Rebase on `origin/develop` before pushing.
4. **Report as you go:** comment on the issue when you make a choice the issue left open, hit a
   blocker, or change scope. Never silently drop a requirement: comment why and open a follow-up issue.
5. **Close:** commit keywords do not close issues on `develop`, so close by hand with the evidence.
   `gh issue close <n> --comment "Done in <sha>. Tests: <what ran>. Notes: <anything the next agent needs>."`
   Then remove `in-progress`.
6. **Give up cleanly:** if you stop before finishing, comment what is done and what is left, then
   `gh issue edit <n> --remove-label in-progress`.

## Creating issues

- New work you discover goes into a new issue, not into the one you are working on. Use the same
  shape (why, EARS requirements, notes, `Depends on #n`), the right milestone and labels.
  `gh issue create --title "<what>" --milestone "<milestone>" --label <area> --body-file <file>`
- `decision` issues are answered by the project owner. Do not decide them yourself; propose options
  with a recommendation in a comment.
- `spike` issues end in a written finding (question, one-sentence answer, evidence), linked from the
  issue, and the throwaway code is deleted.

Browser testing: [docs/testing-the-app.md](docs/testing-the-app.md).
