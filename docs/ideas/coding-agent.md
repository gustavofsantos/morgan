# Plan: coding agent (M5)

Status: **planned**. Decisions are recorded in closed `decision` issues (#111 to #114); the work is in
issues #115 to #134, grouped in milestones M5.0 to M5.4. The goal is to use Morgan to work on Morgan, as a daily driver for serious work.

Examples use the sample shop: Jun (storefront developer) works on the **Checkout redesign** board and
imports the `storefront` repository into it.

## Decisions

| #    | Decision |
|------|----------|
| #111 | **Prototype first.** A session works directly in a folder, as the person's user, with their environment, like Claude Code, Codex, Pi and OpenCode. No mounts, no virtual paths, no sandbox yet. Safety is the permission mode plus git. The sandbox and Docker broker are a later hardening track. macOS and Linux are first-class; Windows is out for now. Subagents and Morgan as an MCP client aren't needed to daily drive. |
| #112 | **Terminal and app both drive coding sessions.** The process that starts a run hosts it and serves its events on a local socket; the other front end attaches. No daemon. The prototype starts in the app, where the loop already runs. |
| #113 | **OpenAI first, and every integration uses the provider's full feature set:** prompt caching, images in tool results, reasoning summaries, parallel tool calls, and tools in the shapes the models were trained on. Images and caching come before the coding tools. |
| #114 | **Default permission mode:** reads and searches never ask; edits inside the session folder never ask; shell commands ask unless a saved pattern allows them. Other modes: ask, full auto. |

## The prototype

```mermaid
flowchart LR
    pick["Import repository<br/>(pick a folder)"] --> node["repo node on the board"]
    node -- "New session here" --> sess["session node<br/>cwd = ~/code/storefront"]
    sess --> loop["run loop (M3, in the app)"]
    loop --> tools["fs.read · fs.write · fs.edit / apply_patch<br/>fs.glob · code.search · shell.*"]
    tools -- "person's user and env, no sandbox" --> dir[("the folder on disk")]
    loop -- "outside the permission mode" --> ask["approval on the session node"]
    dir -- "git diff" --> changes["Changes view"]
```

- **Repository.** "Import repository" stores a `repositories` row (the path is machine-local, never in a
  CRDT) and places a `repo` node on the board. A session started from it gets the folder as its working
  directory. Readers skip the unknown node kind, as with `session`.
- **Environment.** An app launched from the Dock doesn't have the terminal's `PATH`, so the core captures
  the login shell's environment (zsh, bash, fish, nu) once and reuses it. Commands are written in bash and
  run in that environment: models write bash most reliably, and the permission rules parse commands.
- **Instructions.** `AGENTS.md` (or `CLAUDE.md`) at the folder root goes into the instructions, kept
  byte-stable within a session for caching.
- **Tools.** Few tools, plain-text results, errors that say what to do next. `fs.read` (numbered lines,
  images as image parts), `fs.write`, `fs.edit` (exact-string replacement, all or none), `fs.glob`,
  `code.search` (ripgrep's crates, in-process), `shell.run` (timeout, head and tail kept, full output
  saved to a file) and background shells (`shell.start/read/write/stop/list`) for dev servers,
  `docker compose up` and REPLs. Edits refuse a file changed since the session read it. No `todo` tool:
  the agent's plan goes on the board as a doc or post-its.
- **Trained shapes.** One neutral edit operation underneath; each model gets the shape it was trained on
  (`apply_patch` for OpenAI models, string replacement for others). A model capability selects it; the UI
  never branches on a provider name.
- **Permissions.** A run waits in `awaiting_approval`; the card offers allow once, always allow (a pattern
  per repository, matched on each part of the parsed command) and deny with a note the model reads.
- **See and control.** One line per tool call, expandable into a diff, shell output with ANSI colours,
  file lines or an image. A Changes tab built from git (status recorded at the start and end of each
  turn, so shell-made changes are attributed to turns too).

## Order of work

| Step | Issues | What |
|------|--------|------|
| 0 · Provider foundations | #115, #116, #117, #118 | Tool results as content parts (text, image, JSON); spike on what the ChatGPT route accepts; prompt caching per session (`prompt_cache_key`, stable prefix, cache hits in usage); reasoning summaries, parallel tool calls, verbosity, image tool outputs |
| 1 · Working directory | #119, #120 | Repo node; session cwd, login-shell environment, project instructions |
| 2 · Coding tools | #121, #122, #123 | File tools; shell and background shells; trained shapes (`apply_patch`) |
| 3 · Permissions | #124 | Modes, approvals, allow patterns |
| 4 · See and control | #125, #126 | Transcript rendering; Changes view from git |
| 5 · Long sessions | #72, #73 | Compaction that shrinks old tool output first; a request budget in the hundreds |
| 6 · Terminal | #127 | `morgan` in a folder hosts a session; inline TUI; `morgan attach`, `morgan login`, `morgan -p` |
| Gate | #128 | A Morgan session ships a Morgan issue end to end |

Milestones: **M5.0 Provider foundations** (step 0), **M5.1 Coding prototype** (steps 1 to 4 and the gate),
**M5.2 Terminal** (step 6), **M5.3 Hardening** (#129), **M5.4 Version control and review** (#130 to #134).
Step 5 (#72, #73) stays in M3.5 Long sessions; the gate depends on it.

## Version control and review (M5.4)

| Issue | What |
|-------|------|
| #130 | Decision: branch per session, who commits, what a diff node is |
| #131 | Start a session on a new branch; show and switch branches; `repo.branches` |
| #132 | Commit from the Changes tab with a drafted message; `repo.log` |
| #133 | `diff` node on the board for a session's changes, a commit or a branch; `diff.create`, `diff.read` |
| #134 | Review comments on diff lines, sent to the session as a message; `diff.comments`, `diff.reply`, `diff.resolve` |

Provider seam: the transcript is already provider-neutral (one `Provider` trait, reasoning replay scoped
to its connection, tool-name mapping inside the adapter). Before the coding tools land it gains content
parts in tool results; the conformance suite (#78) covers caching and image results so a second adapter
has a test to pass.

## Terminal front end (#127)

The owner works in the terminal and wants an agent that stays out of the way. `morgan` in a folder starts
a coding session on the board linked to that repository. It renders inline (no alternate screen, so the
scrollback stays the person's), one line per tool call, approvals as an inline prompt. The environment
comes from the terminal itself.

```mermaid
flowchart LR
    t["$ morgan (hosts the run)"] --- s(["local socket"])
    app["desktop app: session node"] -- "attach: events, send, approve, stop" --> s
    t --> db[("store: sessions, items, owner lock")]
    app --> db
```

This changes three M3 rules when it lands: the loop also runs outside the app; the terminal process
reads credentials (`morgan login`), while tools and agents still never see them; run events cross
processes. `docs/architecture.md` is updated then.

## Hardening track (#129, parked)

The full design from the planning discussion, picked up after dogfooding shows what matters.

- **The fence goes around the dev environment, not each command.** Inside, and the agent's to use
  freely: containers, the dev database, ports, dev windows. Outside, protected: secrets (`~/.ssh`,
  `~/.aws`, keychains), other projects, Morgan's own store and config (the shell must never be a back
  door around tool attribution), the full Docker API, and the internet beyond an allowlist. The threats
  are model mistakes and prompt injection.
- **Sandbox helper.** `morgan sandbox-exec --policy <json> -- bash -c …` restricts itself and then
  execs, so the app process stays unrestricted: Landlock and seccomp on Linux, Seatbelt on macOS (the
  approach Codex and Claude Code take). Profiles: read-only, workspace-write, escalated.
- **Docker broker.** Morgan serves a Docker-API socket (`DOCKER_HOST`) and inspects requests: it refuses
  privileged containers, host mounts outside the repo, host network or PID, extra capabilities and
  devices, and hides other projects. Because it checks the real request, editing `compose.yml` gains
  nothing. Upstream comes from the person's Docker context: Colima on macOS (deny `~/.colima`,
  `~/.lima`), Docker Engine or Podman on Linux (`podman` as `podman --remote`; the real socket hidden,
  possibly needing a mount namespace if Landlock doesn't cover Unix-socket `connect()`). The broker adds
  registry auth itself, since `~/.docker/config.json` is denied.
- **Ports and display.** A network namespace hides the dev server from the person's browser, so Linux
  needs a forwarder (`pasta`); macOS filters by address in Seatbelt. A display permission opens the
  Wayland socket and GPU (macOS: the window server) so Morgan's own dev app opens from a session, with
  `MORGAN_DATA_DIR` pointing at scratch.
- **Undo.** A file journal (before and after blobs per turn) for Revert turn on files; a worktree per
  session for everything a shell changed.
- **The box with tools.** `workspace.describe` (folders, policy, detected projects, tools on `PATH`,
  running processes), named checks with parsers (`cargo-test`, `vitest-json`, `tsc`, `oxlint`) returning
  structured failures, a merged log timeline across services, and harness evals on a fixture stack.
