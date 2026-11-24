# Discovery: a terminal component on the board that can run Claude Code

Status: **built** (#181 to #187 in M6 Custom components; agent access decided in #180). What was
built is described in [architecture.md](../architecture.md#terminals-m6) and
[design.md](../design.md#nodes); this page keeps the findings that led there. The goal is a terminal on the board good enough to run Claude
Code, vim, htop, less and tmux as in a desktop terminal. The probes were throwaway code outside the repository; the
code that matters is in the appendix.

## Owner decisions

- **No terminal outlives the app.** Quitting the app stops every terminal opened in it: SIGHUP, a short grace
  period, then SIGKILL to everything left in each terminal's session, `nohup` jobs included. Only processes that
  deliberately left the session (daemons such as `docker compose up -d`) keep running. After a relaunch the node
  shows the last screen and Restart.
- **Agents cannot use a terminal, nor read it (#180).** Agents run commands and get the result back through the
  shell tool (#122), and only that. No `terminal.*` tools; `board.read` shows a terminal node's kind, position and
  size only. A deliberate exception to MCP parity.
- **Result first, performance second.** The app is still being built: no frame budgets or throughput targets for
  the terminal yet. The one bar is no visible lag: typing, output and scrolling feel like a desktop terminal.

## Answers

1. **Can the Rust core host Claude Code in a PTY?** Yes. `portable-pty` 0.9 spawned `claude` (2.1.330) with
   `TERM=xterm-256color`. Its onboarding and folder-trust screens drew correctly, keys written to the PTY reached
   it, and a resize from 90×30 to 70×24 made it redraw at the new width.
2. **Which VT model should the core keep?** `vt100` 0.18 and `alacritty_terminal` 0.26 read the same Claude Code
   output identically, and parsing 8 KB took about 1 ms for both together. Start with `vt100`: its
   `Screen::state_formatted()` serializes the screen back to escape sequences, which reattaching a view needs.
   `alacritty_terminal` (the base of Zed's terminal) reflows on resize but has no serializer. Revisit only if reflow
   matters.
3. **Can the core keep raw bytes and replay them?** No. Replaying a recording that crossed a resize at one size
   gave a garbled screen (Claude Code's redraw at 70 columns parsed as if at 90). The core must parse output as it
   arrives and apply each resize to the model at the moment it reaches the PTY.
4. **Can a view be rebuilt from the core's model?** Yes. `state_formatted()` written into a fresh xterm.js
   terminal reproduced the screen exactly, colours and bold included.
5. **Does xterm.js work inside the board's zoomed world?** No. The board zooms with CSS
   `transform: scale()` on the world element (`ui/src/board/gestures.ts`). Under it, a mouse drag meant for row 4
   (`/tmp`) selected `Accessing w` (row 2) at 0.6× and `uick safety check: Is this a` (row 6) at 1.5×; text is
   bitmap-scaled and blurry. xterm.js maps the mouse with `getBoundingClientRect` against an unscaled cell size.
6. **What does work under zoom?** Changing the font size (`fontSize = base × zoom`) with a fixed grid. The same
   drag selected `/tmp` at 0.6×, 1×, 1.5× and 2.25×, and the grid stayed 70×24, so zooming never resizes the PTY
   (no SIGWINCH, no redraw by the program). One font change cost 30–71 ms (headless Chromium, software GL), so do
   it once the view settles and use the CSS scale only while a pan or zoom is in progress, the same
   move-then-settle pattern the canvas renderer uses. Cell widths round to whole pixels (the 0.6× box was 280 px,
   not 294), so the node's size on the board must follow the measured cell size, not the other way round.
7. **Keys.** xterm.js 6.0 does not implement the kitty keyboard protocol. Shift+Enter sends `\r`, the same as
   Enter, so the view maps it to `\x1b\r` itself (what Claude Code's `/terminal-setup` installs for VS Code).
   Alt+b sends `\x1bb` (with `macOptionIsMeta`), Ctrl+C `\x03`, Esc `\x1b`. Esc belongs to the program (vim, and
   Claude Code's interrupt), so leaving the terminal needs another key.
8. **Throughput.** 6.6 MB of coloured lines into xterm.js (WebGL renderer, headless Chromium) ran at 2.8 MB/s,
   and one 64 KB write took 105 ms. Under the owner's bar (no visible lag, no frame budget yet), standard
   flow control is enough: send small chunks and pause reading the PTY while xterm.js has too many writes pending
   (its write callback). Per-frame byte budgets and catch-up by snapshot are possible later, only if lag shows.
9. **Transport.** Tauri 2 channels carry raw bytes (`ipc::Channel` with `InvokeResponseBody::Raw(Vec<u8>)`, an
   `ArrayBuffer` in the webview), so output needs no JSON or base64. Session events already use a channel
   (`crates/morgan/src/app_run_stream.rs`); the dev browser bridge needs the same stream for browser dev mode and
   e2e tests.
10. **WebGL contexts.** 24 terminals with the WebGL renderer in headless Chromium lost no context. This does not
    settle it: WebKitGTK and WKWebView have their own limits and were not tested.
11. **Does Tauri already provide a terminal?** No. Tauri core has no PTY. The official `tauri-plugin-shell` starts
    processes with piped stdio, which is not a terminal: full-screen programs never get a screen or their keys. The
    community `tauri-plugin-pty` 0.3.1 is 237 lines over the same `portable-pty`; it lets the webview choose the
    program, arguments, environment and folder, reads by one IPC call per 4 KB chunk, leaves flow control and
    encoding as `TODO`, kills only the direct child, and keeps no screen model. Not adopted. From Tauri we use raw
    byte channels, capabilities (terminal commands for the main window only), window lifecycle events (confirm
    before quitting with a running program) and URL opening for OSC 8 links (the repo already uses `open`).
12. **Stopping a terminal.** SIGHUP to the shell stops its jobs, the foreground program and Claude Code, as
    closing a desktop terminal window does. `nohup` jobs and daemons survive it. A sweep of the terminal's session
    also stops `nohup` jobs. Details in [Process groups](#process-groups).

## Approach this points to

```mermaid
flowchart LR
    subgraph core["Rust core (app process)"]
        pty["PTY host: login shell in a folder,<br/>process group, resize, per-frame budget"]
        vt["vt100 model:<br/>screen and scrollback"]
        pty --> vt
    end
    subgraph web["Webview"]
        xt["xterm.js (lazy, behind an XState actor)<br/>in the DOM overlay"]
    end
    pty -- "raw bytes per frame (Tauri channel)" --> xt
    vt -- "state_formatted() on attach or catch-up" --> xt
    xt -- "input, resize" --> pty
    vt --> preview["canvas preview below 50% zoom"]
```

- **The core owns each terminal.** It holds the PTY and a `vt100` model updated as output arrives. The model is
  what the canvas preview below 50% zoom paints and what rebuilds the view when the overlay remounts it; agents
  never read it (#180). The process keeps running while no view is mounted.
- **xterm.js is only the view.** Raw bytes in, input and resize out. On attach the core sends
  `state_formatted()`, then live bytes.
- **Zoom changes the font size, never the grid.** CSS scale during a gesture, font size when the view settles,
  node size from the measured cell size. Built: cells snap to device pixels, so a leftover per-axis scale
  fits the screen to the node and mouse points are scaled back (#187; without it, 91 columns at 80% ran
  38 px past the node's edge).
- **Simple flow control.** Small chunks, and the PTY read pauses while xterm.js is behind. Nothing more until
  lag is visible.
- **Keys.** A small mapping in front of xterm.js: Shift+Enter, Option as Meta, ⌘C and ⌘V, and a non-Esc key to
  leave the terminal.
- **Shell.** `$SHELL -l -i` in the chosen folder gives the person's own `PATH` even when the app was launched
  from the Dock, so `claude` is found without the M5 environment capture (#120).
- **Shared with M5.** One PTY module serves this component, background shells with `pty` (#122) and the Engineer
  role's Terminal tab.

## Process groups

**Question:** when a terminal closes, what stops, and what should Morgan do?

`portable-pty` starts the child with `setsid` and `TIOCSCTTY`, so the shell leads a new session with the PTY as
its controlling terminal. An interactive shell gives each job its own process group inside that session, so the
shell's own process group holds only the shell. `ChildKiller::kill` sends SIGHUP to the shell, waits up to about
200 ms, then sends SIGKILL. `MasterPty::process_group_leader()` (`tcgetpgrp`) returns the foreground job's group:
when it differs from the shell's pid, a program is running in the foreground. That is the signal for "confirm
before closing" and for a terminal title.

Probe: `bash --norc -i` in a PTY started six processes, then one stop method ran, and the survivors were listed
one second later.

| Process | `kill` (SIGHUP to the shell) | close the master | `killpg` of the shell's group | every process in the session |
|---|---|---|---|---|
| `sleep &` (background job) | stopped | survived | stopped | stopped |
| `nohup sleep &` | survived | survived | survived | stopped |
| `(trap '' HUP; exec sleep) &` | survived | survived | survived | stopped |
| `setsid sleep &` (left the session) | survived | survived | survived | survived |
| `bash -c 'sleep & sleep'` in the foreground, child and grandchild | stopped | survived | stopped | stopped |
| `claude` in the foreground (separate run) | stopped, no processes left | not run | not run | not run |

- **SIGHUP to the shell does what closing a desktop terminal window does.** Bash passes the hangup to its jobs,
  the foreground program gets it, and Claude Code exits cleanly. Processes started with `nohup`, that ignore
  SIGHUP, or that left the session (`setsid`, daemons) keep running, as they do after closing Terminal.app.
- **`killpg` of the shell's group adds nothing**, because jobs have their own groups.
- **Closing the master stopped nothing** in this probe, because the reader thread still held a clone of the
  master's descriptor. A hangup through close only happens once every clone is closed, so Morgan should not rely
  on it and should signal explicitly.
- **A sweep of the session** (on Linux, every pid in `/proc` whose session id is the shell's) also stops `nohup`
  and SIGHUP-ignoring processes. Only processes that started their own session escape. On Linux a cgroup per
  terminal would catch those too (as #122 notes for background shells). On macOS the sweep needs `libproc` to
  enumerate pids and `getsid` for each; not tested.

**Recommendation.** Closing a terminal, or quitting the app, sends SIGHUP to the shell and the foreground group,
waits a short grace period so programs like Claude Code save their state, then sends SIGKILL to whatever is left
in the terminal's session. The SIGKILL sweep goes further than a desktop terminal, which leaves `nohup` jobs
running, and is what the owner chose (a terminal never outlives the app). Processes that left the session (daemons, `docker compose up -d`) are never touched.

## Open

- Real webviews: a daily-use look in WebKitGTK and WKWebView for visible lag (#187). The WebGL limit is
  handled without measuring it: at most eight terminals hold a WebGL context, the rest and any whose
  context is lost draw with the DOM renderer.
  Checked in the Tauri app on WebKitGTK 2.52 (Linux, Xvfb, software GL, debug build, driven over
  `tauri-driver`): ten terminals on screen, eight on WebGL and two on the DOM renderer, none blank;
  after losing all eight contexts, all ten draw with the DOM renderer. With three terminals, one
  streaming `seq` output, frame gaps were the same as without the stream (idle p50 16 ms; panning p50
  16 ms, p95 about 40 ms). Typing showed about 48 ms gaps with or without the stream; software GL in a
  debug build says little about a desktop, so this needs a look on real hardware. Not run: WKWebView.
- macOS: the session sweep (`libproc` plus `getsid`) and the process probe, not run there.
- After a crash (Linux, checked with a killed parent holding the only master): the kernel's hangup
  stopped the shell, its background job and the foreground program; a `nohup` job survived, and
  nothing sweeps it.

## Environment

Linux container, Rust stable, `portable-pty` 0.9.0, `vt100` 0.18.1, `alacritty_terminal` 0.26.0, Claude Code
2.1.330. xterm.js 6.0.0 with `@xterm/addon-webgl` 0.19.0, in headless Chromium driven by Playwright (software
GL). Like spike #138 found, headless Chromium is not representative of the Tauri webview for frame times; the
correctness results (selection, reattach, keys) carry over, the timings are an order of magnitude only.

## Appendix: key code from the probes

PTY host with a live model (Rust):

```rust
let pair = native_pty_system().openpty(PtySize { rows: 30, cols: 90, pixel_width: 0, pixel_height: 0 })?;
let mut cmd = CommandBuilder::new("claude");
cmd.env("TERM", "xterm-256color");
cmd.env("COLORTERM", "truecolor");
let child = pair.slave.spawn_command(cmd)?;
let model = Arc::new(Mutex::new(vt100::Parser::new(rows, cols, 1000)));
// reader thread: every chunk goes to the model as it arrives
model.lock().unwrap().process(&chunk);
// resize: the PTY and the model together
pair.master.resize(PtySize { rows: 24, cols: 70, pixel_width: 0, pixel_height: 0 })?;
model.lock().unwrap().screen_mut().set_size(rows, cols);
// reattach payload and agent text
let attach = model.lock().unwrap().screen().state_formatted();
let text = model.lock().unwrap().screen().contents();
```

Zoom by font size (TypeScript, in the page):

```ts
term.options.fontSize = 13 * zoom // grid stays cols × rows; selection stays correct
```
