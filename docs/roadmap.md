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

- **M5.1 Run on directories:** sandboxing, bash support, workspaces over one or more directories.
- **M5.2 Code editing:** file read and edit tools; code view node on the board.
- **M5.3 Version control:** git worktrees, branches, commits; diffs as nodes.
- **M5.4 Review:** comment on diffs, routed to sessions; more to split later.

## M6 · Custom agents for custom workflows

Define agents for your own workflows (to detail).

## M7 · Harness extensions

Extensions that add capabilities to the harness (to detail).
