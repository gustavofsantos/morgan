# Roadmap

Moved here from the sticky notes of the first design canvas (`docs/design/canvas.json`, in git
history). The planned work itself lives in GitHub issues, grouped by milestone; this is the scope
each milestone was sketched with.

## M1 · Boards, documents and knowledge

- **M1.1 Canvas core:** pan, zoom, pointer, hand; nodes (doc, post-it, connection); minimized and
  expanded modes with free resize.
- **M1.2 Documents:** block editor and comments; focus panel with connections; CRDT source,
  materialized `.md`.
- **M1.3 Tags and Home:** nested tags on docs, notes and boards; Home with create, pin, archive and
  the tag tree; no folders (tags, pinned and saved views).
- **M1.4 Knowledge library:** all docs and notes across boards; filter by tag, kind and placement;
  one doc on many boards (references).

- **M1.5 Whiteboard and board engine:** first the engine (the board leaves Automerge for an op log
  kept forever; Canvas2D renderer with a DOM overlay for live components; interaction core; component
  contract), then shapes, connectors, formatted text, group and arrange, frames, clipboard, dropping
  images, files, links and docs, and board history. Plan: [ideas/whiteboard.md](ideas/whiteboard.md).

**MCP bridge (M1 → M2), used from Claude Code.** M1: `boards.list`, `node.create` / `read` / `move`,
`doc.read`, `doc.patch(block_id, base_version)`, `connection.create`, `postit.create`, `tags.tree`,
`tag.apply`, `knowledge.search`. M2: no new tools; the launcher is UI only. The same tool surface
becomes the in-app agent API in M3.

**Quality bar, every milestone.** Snappy: no spinners on local actions. Polished: every state
designed (empty, loading, error). Consistent: same icons, nodes, toolbar and ⌘K everywhere.

## M2 · ⌘K launcher

- Find across boards, docs, post-its and tags.
- Run commands: new doc, new whiteboard, open filtered views.
- Prefixes: `>` commands, `#` tags.
- Keyboard-first: ↵ jump, ⌘↵ focus, ⇥ actions.

## M3 · Agent sessions as nodes (large, split later)

- Session node on the board, provider-neutral.
- Configurable agents: model, effort level, tools.
- Agent loop lifecycle, interrupts, compaction.
- Media drop into a session.
- Progressive disclosure of tool calls.
- Agents edit docs through the same block API.
- Very snappy streaming UX.

## M4 · Memories, rules and skills

- Agent memories (session records feed them).
- Custom rules.
- Custom skills.

## M5 · Coding agent harness

Plan: [ideas/coding-agent.md](ideas/coding-agent.md). Prototype first (#111): sessions work directly in
an imported folder; the sandbox comes later.

- **M5.0 Provider foundations:** images in tool results, prompt caching, the provider's full feature set.
- **M5.1 Coding prototype:** repo node, session working directory, file and shell tools, permission
  modes, diffs and Changes from git.
- **M5.2 Terminal:** `morgan` in a folder hosts a session; the app attaches.
- **M5.3 Hardening:** sandbox, Docker broker, ports and display, file journal, worktrees.
- **M5.4 Version control and review:** branches, commits, diffs as nodes, comments routed to sessions
  (#130 to #134).

## M6 · Custom components

New component kinds on the board, built on M1.5's component contract: todo list (a list on a board,
built to grow into a cross-board view and todos handed to agents), tables from a CSV and from live data,
a browser window (after a spike). Plan: [ideas/whiteboard.md](ideas/whiteboard.md#next-m6-custom-components).
A terminal that can run Claude Code (#181 to #187, [findings](spikes/terminal-component.md)) comes first, right
after M1.5.

## Custom agents for custom workflows (unnumbered)

Define agents for your own workflows (to detail). This was M6 until the owner named the components
milestone M6; it gets a number when it is planned.

## M7 · Harness extensions

Extensions that add capabilities to the harness (to detail).
