# Plan: coding agent (M5)

Status: **proposal**, no issues filed yet. Nothing here is decided: decisions belong to the owner
(see "Open decisions", each with a recommendation). The goal is to use Morgan to work on Morgan.

Examples use the sample shop: Jun (storefront developer) works on the **Checkout redesign** board and
imports the `storefront` repository into it.

## What M3 already gives us, and what M5 adds

M3 gives a run loop in Rust (`morgan-agent`), one tool registry (`morgan-tools`) with a `Caller`
(actor and allowlist), sessions as board nodes, per-turn attribution and revert (planned). Every M3
agent write is a reversible CRDT edit.

M5 adds things that live **outside** the store: directories on disk, files, processes. That breaks
two assumptions the M3 tools rely on, so they need new abstractions rather than new tools alone:

| M3 assumption                          | M5 reality                                     | New abstraction            |
|----------------------------------------|------------------------------------------------|----------------------------|
| Every write is a CRDT change           | File writes and shell side effects are not     | File journal, worktrees    |
| A tool only needs the `Store`          | A tool needs a directory grant and a policy    | Workspace, Mount, Policy   |
| A call returns in milliseconds         | `docker compose up` runs for hours             | Process                    |
| Nothing the agent does can escape      | A shell can reach anything the user can        | Sandbox                    |
| The agent reads the board to orient    | It must learn what the machine offers          | `workspace.describe`, Checks |

## The abstractions

```mermaid
flowchart TD
    board["Board (CRDT)"] -->|"repo node"| mount
    subgraph ws["Workspace (one per board)"]
        mount["Mount<br/>name, path, access, kind"]
        policy["Policy<br/>profile + rules"]
        checks["Checks<br/>named eval commands"]
    end
    session["Session"] -->|"grant: workspace ∩ session allowlist"| ws
    session --> tools["fs.* · code.search · shell.run · process.* · checks.*"]
    tools --> vfs["Path resolver (cap-std)"]
    tools --> sandbox["Sandbox helper<br/>morgan sandbox-exec"]
    vfs --> journal["File journal (SQLite)"]
    sandbox --> procs["Process table"]
```

### Workspace and Mount

- A **Mount** is one directory: `id`, `name` (unique in the workspace, used as the agent-visible
  root), `path` (absolute, this machine only), `access` (`read` | `write`), `kind` (`git` | `dir`).
- A **Workspace** is the set of mounts of one board, plus its policy and checks. "Import repository"
  on a board adds a mount and a **repo node** (`kind: repo`, `content_id` = mount id) to the board.
  Older builds skip the unknown kind, as with `session` nodes.
- **Storage:** mounts are machine-local (a path means nothing on another device), so they go in
  SQLite (`workspaces`, `mounts`), not in the board CRDT. The board holds only the repo node. If
  multi-device ever lands, a repo node whose mount is missing on this machine shows "Locate…".
- **Grant:** a session on a board can use that board's workspace, narrowed by the session's tool and
  mount allowlist (#69). One rule for agents, people and the UI: what the agent can touch is drawn on
  the board.
- **Project instructions:** when a session starts, `AGENTS.md` / `CLAUDE.md` at each mount root goes
  into the request view (like a system prompt part), shown in the transcript as a collapsed item.

### Agent-visible paths

The agent sees one virtual tree: each mount is a top-level folder, `/storefront/src/cart.ts`. Paths
are resolved with **`cap-std`** (capability-based `Dir` handles, `openat2(RESOLVE_BENEATH)` on
Linux), so `..`, absolute paths and symlinks cannot leave a mount, without hand-written
canonicalization. A relative path is resolved against the session's working mount (the first one).

### File tools (Pi / OpenCode style)

Few tools, plain-text results, errors that say what to do next. Names follow the registry's
`area.verb` style.

| Tool          | Shape                                                                                      |
|---------------|--------------------------------------------------------------------------------------------|
| `fs.read`     | `path`, `offset?`, `limit?` → numbered lines (default 2000, long lines cut); images as image input when the model takes it; a directory returns its listing |
| `fs.write`    | `path`, `content` → creates or overwrites; overwrite needs a prior `fs.read` in the session |
| `fs.edit`     | `path`, `edits: [{old, new, replace_all?}]` → exact-string replacement, all or none; `old` must match once unless `replace_all`; on miss, returns the closest region so the model can retry |
| `fs.glob`     | `pattern`, `path?` → paths sorted by mtime, `.gitignore`-aware                              |
| `code.search` | `pattern` (regex), `path?`, `glob?`, `context?`, `mode` (`files` \| `lines` \| `count`) → ripgrep semantics |

- **Stale-read guard:** the session records a hash per file it read; `fs.edit` / `fs.write` refuse a
  file changed on disk since (by the person, a formatter, another session) and say "read it again".
- **Search in-process** with the `grep-searcher` + `ignore` crates (ripgrep's libraries): no shell,
  no sandbox hop, same results on every OS, cheap to call often.
- **No `todo` tool.** The agent's plan is a doc or post-its on the board through the existing tools:
  shared state the person can read and edit.

### File journal: transparent and reversible

Each `fs.write` / `fs.edit` stores the pre-image and post-image hashes in `file_changes`
(`session_id`, `turn`, `mount_id`, `path`, `before`, `after`) and the bytes in a content-addressed
`blobs` table. That gives:

- the Changes tab (#65) lists files next to doc blocks; **Revert turn** (#66) restores files whose
  current hash still equals `after`, and reports conflicts for files changed since, like `doc.patch`;
- diffs as board nodes later (M5.5) come from the same rows.

Shell side effects are **not** journaled. The plan says so plainly in the UI: a turn that ran
`shell.run` in `write` mode shows "may have changed files outside the journal". On git mounts the
app records `git status --porcelain` before and after each turn so those files are at least listed.
Full reversibility for shell work comes from **worktrees** (M5.5): a session can run in its own
worktree, and throwing the worktree away undoes everything.

### Shell

**Name: `shell.run`**, not bash. Two separate questions:

1. **Which environment?** The user's: their login shell (`zsh`, `fish`, `nu`, …) is run once per
   workspace to capture `PATH` and variables (nvm, direnv, mise, cargo), cached and refreshed on demand.
2. **Which dialect does the model write?** Models write POSIX `sh`/`bash` most reliably, and the
   policy needs to parse commands. So commands run with `bash` (fallback `sh`) **inside the user's
   captured environment** by default. A workspace may pick another interpreter (`fish`, `nu`); the
   tool description then names the dialect, and the parsed-rule matching below falls back to "ask".

Shape: `command`, `cwd?` (virtual path), `timeout_ms?` (default 2 min, max 10), `mode?`
(`sandboxed` default | `escalated`) → `exit_code`, `stdout`/`stderr` merged with head and tail kept
(e.g. 30 KB), the full output saved under the session's scratch dir and its virtual path returned so
the agent can `fs.read` or `code.search` it. Non-interactive: no TTY, stdin closed,
`CI=1`, `GIT_PAGER=cat`, `PAGER=cat`.

### Processes: docker stacks, dev servers, REPLs

Long-lived work is a **Process**, not a long `shell.run`:

| Tool             | Shape                                                                             |
|------------------|-----------------------------------------------------------------------------------|
| `process.start`  | `command`, `cwd?`, `name`, `pty?`, `ready?` (regex or port) → id once ready or the wait times out |
| `process.read`   | `id`, `since?` (cursor), `wait_for?` (regex), `timeout_ms?` → new output and cursor |
| `process.write`  | `id`, `input` → for REPLs (`node`, `iex`, `psql`)                                   |
| `process.stop`   | `id`, `signal?`                                                                     |
| `process.list`   | → name, command, state, uptime, ports                                              |

- A process shows on the board as a **terminal node** (output, Stop), so the person sees what the
  agent left running. A person can start one there too: same table, same tools.
- Each process runs in its own process group (Linux: its own cgroup when available) and is killed on
  session end, app quit or crash recovery, so no orphaned containers or servers. `docker compose`
  stacks get `compose down` as their stop command.

### Sandbox

Tauri does not isolate child processes; the OS does. The loop already runs in Rust, so the sandbox is
a small Rust layer, not a Tauri plugin (`tauri-plugin-shell` scopes the webview, which never runs
tools here).

**Shape:** a helper subcommand of the same binary, like `morgan mcp`:
`morgan sandbox-exec --policy <json> -- bash -c '…'`. It applies the restrictions to itself, then
`exec`s. Landlock and seccomp restrict the calling process irreversibly, so this keeps the app
process unrestricted and the helper testable on its own.

| OS      | Filesystem                         | Network                                   | Syscalls       |
|---------|------------------------------------|-------------------------------------------|----------------|
| Linux   | Landlock (`landlock` crate, 5.13+) | network namespace + local proxy, or Landlock TCP rules (6.7+) | seccomp (`seccompiler`) |
| macOS   | Seatbelt profile (`sandbox-exec`)  | Seatbelt rules + local proxy              | —              |
| Windows | later (AppContainer, or WSL)       |                                           |                |

This is the approach Codex CLI and Claude Code's sandbox runtime take; reuse their profiles as a
starting point. A `Sandbox` trait keeps a third backend open: **container** (run the whole
session in a dev container through Podman/Docker), for people who want hard isolation.

**Policy profiles** (per workspace, overridable per session):

| Profile           | Reads                         | Writes                            | Network              |
|-------------------|-------------------------------|-----------------------------------|----------------------|
| `read-only`       | everywhere but the deny list  | session scratch only              | none                 |
| `workspace-write` | everywhere but the deny list  | `write` mounts, scratch, toolchain caches | allowlisted hosts via proxy |
| `escalated`       | as the user                   | as the user                       | as the user          |

- **Deny list, always** (even reads): Morgan's data dir and `config.toml`, the credentials folder,
  `~/.ssh`, `~/.aws`, `~/.gnupg`, keychains, browser profiles. **The shell must never become a back
  door to the store**: agent writes reach shared state only through tools, with attribution. When
  Morgan works on Morgan, the sandbox sets `MORGAN_DATA_DIR` and `MORGAN_CONFIG` to scratch, as the
  test harnesses already do.
- **Network** defaults to package registries (npm, crates.io, PyPI, …) plus hosts the workspace adds.
- **Approvals:** a command the profile does not allow, or `mode: escalated`, puts an approval card on
  the session node (command, cwd, why the policy stopped it); the run waits. Choices: once, always for
  this pattern in this workspace, deny with a note the model reads. Rules are stored in the workspace,
  visible and editable in the UI and through `workspace.policy.*` tools that agents may read but not
  write.
- **The sandbox is the boundary; rules are only convenience.** Command rules are matched on the parsed
  command (each part of `a && b | c`, via `tree-sitter-bash`), and anything unparseable asks.
- **Docker** is the known hole: the Docker socket is root-equivalent, so `docker` cannot run inside the
  sandbox meaningfully. It is an escalated command: approved per workspace pattern
  (`docker compose -f compose.dev.yml *`), shown on the board as a process. Rootless Podman is the
  better default where available.
- **Env scrubbing:** the child gets the captured environment minus variables that look like secrets
  (`*_TOKEN`, `*_KEY`, `*_SECRET`, `AWS_*`, …) unless the workspace allowlists them.

### The box with tools: discovery and evaluation

An agent should learn its environment from one call, not by trial and error.

- **`workspace.describe`** → mounts (name, access, kind, branch, dirty files), the policy in effect
  (what needs approval, which hosts are reachable), detected projects (`Cargo.toml` workspaces,
  `package.json` scripts, `Makefile` targets, compose services), tools found on `PATH` with versions,
  running processes, defined checks. Structured JSON, and the same data drives a workspace panel in
  the UI.
- **Checks** are named, typed eval commands per workspace: `{name, command, cwd, parser}` where
  `parser` is `exit-code`, `cargo-test`, `vitest-json`, `junit`, `tsc`, `oxlint`. Detected
  (`cargo test --workspace`, `pnpm lint`) and editable. Tools: `checks.list`,
  `checks.run(names?)` → per check: pass/fail, duration, and parsed failures (file, line, message,
  test name), so the model fixes from structure, not from 2000 lines of log. Results land on the board
  as a check-run card and in the transcript. For Morgan itself, the checks are the pre-commit list in
  `AGENTS.md`.
- **Harness evals.** A fixture repo (a tiny Lumen & Co. storefront) and a set of tasks with graders
  (a check that must pass, a file that must change, a command that must be refused) run against the
  scripted provider in CI and against real models on demand. Telemetry counts tool errors per tool
  (`fs.edit` misses, schema errors, timeouts): the numbers that tell us whether a tool is reliable.

### Where the code goes

| Crate               | Holds                                                                          |
|---------------------|--------------------------------------------------------------------------------|
| `morgan-core`       | `workspaces`, `mounts`, `file_changes`, `blobs`, `processes` tables; repo node kind |
| `morgan-workspace` (new) | path resolver (cap-std), file journal, env capture, project detection, checks + parsers |
| `morgan-sandbox` (new)   | `Policy`, the `Sandbox` trait and OS backends, `sandbox-exec` entry point, command-rule parsing |
| `morgan-tools`      | `fs.*`, `code.search`, `shell.run`, `process.*`, `checks.*`, `workspace.*` registered like the others; `ToolContext` gains an optional `Workspace` grant |
| `morgan-agent`      | approvals (a run state that waits on the person), process lifetime per session |
| `morgan` (app)      | import-repository flow, repo / terminal / check-run nodes, approval cards       |

`morgan mcp` exposes `workspace.describe`, `checks.*` and `process.list` (useful to Claude Code on the
same repo); `fs.*` and `shell.run` are registered but outside the MCP default allowlist, since an
external agent has its own.

## Prerequisites in M3

- **#69 agent settings per session**: the tool and mount allowlist hangs off it.
- **#63 / #65 / #66 attribution, Changes tab, Revert turn**: the file journal extends them.
- **#73 run budget**: `MAX_REQUESTS = 40` is too low for coding work (a fix-and-test loop easily
  takes 100+ requests); the budget should be per session settings and tokens, not a fixed count.
- **#72 compaction**: coding transcripts are large; tool outputs should compact first (keep the
  saved-output path, drop the body).

## Proposed milestones (replace the current M5 sketch)

1. **M5.0 Spikes and decisions.** Landlock + seccomp helper running `cargo test` and `pnpm install`
   under `workspace-write`; Seatbelt profile on macOS; environment capture from zsh, fish and nu; the
   Docker question. Each ends in a written finding.
2. **M5.1 Workspaces.** Mounts, import-repository flow, repo node, `workspace.describe`, project
   instructions in the request view.
3. **M5.2 Files and search.** `fs.*`, `code.search`, stale-read guard, file journal, files in the
   Changes tab and Revert turn, a read-only code view node.
4. **M5.3 Shell and sandbox.** `sandbox-exec`, profiles, approvals, rules, `shell.run`, env scrubbing.
5. **M5.4 Processes and checks.** `process.*`, terminal node, `checks.*` with parsers, check-run card,
   the harness eval suite.
6. **M5.5 Version control.** Worktree per session, branches, commits, diffs as nodes.
7. **M5.6 Review.** Comments on diffs routed to sessions.
8. **Dogfood gate.** A Morgan session on a board with the `morgan` repo picks a GitHub issue, makes the
   change, passes the `AGENTS.md` checks and leaves a reviewable diff.

## Open decisions (owner)

1. **Grant scope.** Board workspace narrowed per session (recommended), or explicit
   connection from session node to repo node as the grant (more visible, more clicks).
2. **Shell dialect.** Run `bash` in the user's captured environment by default (recommended), or the
   user's own shell for every command.
3. **Read access.** Reads everywhere except a deny list (recommended: toolchains and docs outside the
   repo just work), or reads only inside mounts (stricter, breaks many builds).
4. **Docker.** Escalated-with-rules (recommended for M5), or a container sandbox backend first.
5. **Windows.** Out of M5 (recommended), or WSL-only support.
6. **MCP parity for `fs.*` / `shell.run`.** Registered but not exposed by default (recommended), or
   exposed like every other tool.
7. **Revert of shell effects.** Accept "not journaled" with git status listing until worktrees land
   (recommended), or require a worktree for any `write`-mode shell session.
