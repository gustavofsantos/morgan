# Design

Morgan's visual and interaction design. Any agent changing the UI reads this first and keeps it
true. The source sketches are the artboards in [`docs/design/`](design/), extracted from the UI
canvases artifact (https://claude.ai/artifact/XjPCwmyxfwtkEWKxqzdnhC), which may drift; when the two
disagree, this file and the artboards in the repo win.

## Principles

- **Snappy.** No spinners on local actions. Writes are optimistic; saving is shown as quiet text
  (`saved`), never as a blocking state.
- **Every state designed.** Empty, loading, error, conflict and offline are drawn before they ship.
- **Consistent.** One icon set, one node shape, one toolbar and one ⌘K launcher everywhere.
- **Calm surface, content first.** Warm off-white ground, hairline borders, no shadows except the
  focus ring. Colour is reserved for state (selection, focus, conflict, verified), not decoration.
- **Keyboard-first.** Every tool has a single-key shortcut; ⌘K finds and runs anything.
- **Accessible as drawn.** Real `<button>`, `<a href>`, `<input>` + `<label>`; `aria-label` on
  icon-only buttons; decorative SVG `aria-hidden="true"`; text contrast ≥ 4.5:1; targets ≥ 44 px
  for primary tools (24–32 px allowed for in-node chrome).

## Tokens

### Colour

Neutrals are a warm grey ramp (zinc text on a stone ground).

| Token            | Hex       | Use                                                        |
|------------------|-----------|------------------------------------------------------------|
| `bg`             | `#FAFAF8` | Board and page ground; launcher trigger fill               |
| `bg-dim`         | `#ECECE8` | Board ground when dimmed behind an overlay                 |
| `dot`            | `#D6D6D1` | Board dot grid (`#D0D0CA` on `bg-dim`)                     |
| `surface`        | `#FFFFFF` | Nodes, chips, toolbar, panels, header                      |
| `surface-hover`  | `#F6F6F3` | Hover on toolbar buttons                                   |
| `surface-active` | `#F1F1EE` | Pressed tool, in-node buttons, tag pills                   |
| `nav-active`     | `#EFEFEB` | Current nav item / sidebar row                             |
| `sketch`         | `#F4F4F1` | Miniature node fills in board thumbnails                   |
| `line`           | `#EDEDE9` | Inner dividers; preview skeleton lines                     |
| `border`         | `#E4E4E0` | Default border for nodes, chips, toolbar; toolbar divider  |
| `border-strong`  | `#D4D4CF` | Expanded nodes, launcher, menus, inputs                    |
| `connector`      | `#A1A1A6` | Connection lines, resize grip, breadcrumb `/`, `#` prefix  |
| `fg`             | `#18181B` | Primary text; primary button fill                          |
| `fg-body`        | `#3F3F46` | Body copy in docs; icon fill                               |
| `fg-muted`       | `#52525B` | Meta text, labels, counts (passes 4.5:1 on `bg`)           |
| `postit-bg`      | `#FFF4C2` | Post-it fill                                               |
| `postit-border`  | `#E8D98A` | Post-it border                                             |
| `postit-fg`      | `#3F3F2A` | Post-it text                                               |
| `accent`         | `#2F5BEA` | Selection border, focus outline, connections of the focused node, links |
| `accent-strong`  | `#1E40AF` | Link hover; text on accent tints                           |
| `accent-ring`    | `#DCE4FB` | Focus halo (`box-shadow: 0 0 0 4px`), active-block outline |
| `accent-tint`    | `#EEF2FD` | Selected row / selected tag in trees and lists             |
| `accent-wash`    | `#F5F7FE` | Agent / session callouts (`#F7F8FE` for a highlighted block) |
| `warn`           | `#9A3412` | Conflict and "someone else editing" text                   |
| `warn-dot`       | `#C2410C` | Running / busy status dot                                  |
| `warn-border`    | `#F1C9B5` | Conflict card border                                       |
| `ok`             | `#0F766E` | "verified" labels                                          |
| `danger`         | `#B42318` | Error chip text (save failed)                              |

Rules: blue means *selected / focused / yours*; orange means *contention or in progress*; teal means
*verified*. Colours that must be told apart also differ in lightness. Don't introduce gradients,
tinted card left-borders or emoji.

### Dark mode

**Deferred (decided for M1.1).** Light only. Tokens stay plain CSS variables so a dark set can be
added later without touching components; revisit after M1.4.

### Typography

- Fonts are bundled locally with `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono` (variable); no network font loads.
- **Inter** 400/500/600 for all UI and content; `system-ui, sans-serif` fallback.
- **JetBrains Mono** 400/500 for zoom %, key caps (`⌘K`), file names, inline code, ids.
- No serif. Weight 600 is the only "bold".

| Role                         | Size / line-height | Weight |
|------------------------------|--------------------|--------|
| Focus-panel doc title (h1)   | 26 px / 1.25       | 600    |
| Page title (Home, Knowledge) | 20–22 px           | 600    |
| Doc heading in focus panel   | 16 px              | 600    |
| Doc heading in node (h2)     | 15 px              | 600    |
| Post-it text                 | 14 px / 1.45       | 400    |
| Doc body in focus panel      | 14 px / 1.65       | 400    |
| Nav, sidebar                 | 13–14 px           | 500–600 active |
| UI default, node title, body in node | 13 px (body 1.6) | 400 / 600 title |
| Secondary, list meta         | 12 px              | 400    |
| Meta: tags, counts, status   | 11 px              | 400–600 |
| Avatar initial               | 10 px              | 600    |

### Spacing, radius, size

- Spacing on a 2/4 px base: common gaps 2, 4, 6, 8, 10, 12, 14, 16, 18, 24; screen-edge inset 24 px.
- Board grid: 24 px dot pitch.
- Radius: 3 (skeleton lines) · 4 (post-it, key caps, sketches) · 6 (pills, in-node buttons, edge
  labels) · 8 (inputs, list rows, menu items, buttons) · 10 (doc node, chips, launcher trigger,
  callouts) · 12 (expanded node) · 14 (toolbar) · 16 (launcher dialog).
- Heights: toolbar 56, tool button 44, floating chip 40, input/launcher trigger 40, nav item 36,
  tree row 32, in-node button 24 (28 when expanded), edge label 22.
- Elevation: none. Separation is by border. The only shadow is the focus halo.

### Icons

Use [Phosphor](https://phosphoricons.com) for every icon. Do not draw new icons or mix in another set.
Phosphor is MIT licensed (© 2020-2024 Phosphor Icons). Keep the licence comment at the top of
[`ui/src/icons.tsx`](../ui/src/icons.tsx).

- **Markup:** the flat (fill-based) SVGs, `viewBox="0 0 256 256"`, colour set through `fill`
  (`fill="currentColor"` in React, `fill="#hex"` on an artboard). Copy the elements inside `<svg>`
  verbatim, never redraw or retouch a path.
- **Weight:** `regular` at 14/16/18/20 px; `bold` for 12 px glyphs (carets, in-node buttons, small
  plus). No other weights.
- **Colour:** `fg-body` or `fg-muted`; `fg` for the active tool; white on filled buttons.
- **Inline only what is used.** The UI keeps one component per icon in `ui/src/icons.tsx`; artboards
  inline the SVG. Do not add `@phosphor-icons/react` or vendor the whole set.

**Where to get an icon.** Both sources hold the same files (phosphor-icons/core, package version 2.1.1, commit `2b75f3a`):

- Owner's machine: `~/Downloads/phosphor-icons/SVGs Flat/<weight>/<name>[-<weight>].svg`. Use
  `SVGs Flat/`, not `SVGs/`: `SVGs/` holds stroke-based markup that differs from the cloud copy.
- Cloud environments (no local copy): download from GitHub, pinned to the commit the local copy
  matches:
  `https://raw.githubusercontent.com/phosphor-icons/core/2b75f3ad12b420c9504ef05df8d2564a28f8500e/assets/<weight>/<name>[-<weight>].svg`.
  The `regular` weight has no suffix (`regular/file.svg`); other weights do (`bold/plus-bold.svg`).
  Browse names at https://phosphoricons.com.

**Icons in use.** Reuse these names for these meanings; add a row when you add an icon.

| Meaning                              | Phosphor name       |
| ------------------------------------ | ------------------- |
| Document (node, kind, tool)          | `file`              |
| Post-it / note                       | `note-blank`        |
| Pointer tool                         | `cursor`            |
| Hand tool                            | `hand`              |
| Connection tool                      | `line-segment`      |
| Diagram (kind)                       | `tree-structure`    |
| Session record (kind)                | `clipboard-text`    |
| Whiteboard (launcher result)         | `layout`            |
| New whiteboard (launcher command)    | `plus-square`       |
| New / add                            | `plus`              |
| Expand node / minimize node          | `arrows-out-simple` / `arrows-in-simple` |
| Locate                               | `crosshair`         |
| Full screen                          | `corners-out`       |
| Close                                | `x`                 |
| Search / open launcher               | `magnifying-glass`  |
| Tree row collapsed / expanded        | `caret-right` / `caret-down` |
| Go to / send                         | `arrow-right`       |
| More options                         | `dots-three`        |
| Session branch                       | `git-branch`        |
| Session changes                      | `git-diff`          |
| Session terminal                     | `terminal`          |
| Stop run                             | `stop`              |

**Not icons, so not Phosphor:** the node resize grip (two diagonal strokes on a 12 px viewBox,
`connector`, bottom-right 5 px inset), connection lines between nodes, and annotation arrows on the
artboards.

## Components

### Board (canvas)

- Full-window `bg` with the dot grid; content in a transformed world layer.
- **Title chip** top-left (24, 24): breadcrumb `Board / View`, board name 600 links to Home.
- **Zoom chip** top-right: mono 12 px percentage.
- **Error chip** top-centre, `danger` text; only shown when a save fails.
- **Toolbar** bottom-centre, 16 px from the bottom, 56 px tall, radius 14: Pointer (V), Hand (H) |
  Document (D), Connection (C), Post-it (N), then the launcher trigger `⌘K Find or run…` pushed
  right. Active tool gets `surface-active`; hover `surface-hover`; focus-visible 2 px `accent`
  outline, offset 2.
- Cursor: `grab` / `grabbing` under the hand tool or while panning.
- With Pointer active, Shift-drag on empty canvas draws a selection marquee with a 1 px
  `accent` border and 10% `accent` fill. Nodes that touch the marquee show the usual selection ring.
- Empty board: centred 13 px `fg-muted` hint.
- Loading: no spinner. Until the snapshot arrives the window shows the board ground (`bg` + dot
  grid), so the board appears in place. Open failure: centred `Board could not open`, the error
  text in `danger`, and a one-line hint.
- Long content: the board title chip truncates with an ellipsis (full title in the tooltip); node
  titles truncate; post-it text wraps anywhere and is clipped by the node.

### Nodes

Every node is minimized (preview) or expanded (live). A custom size replaces the default for
that node's current mode. Double-click a document header or tap Space with one node selected to
toggle its mode. Hold Space to pan, including when you start a drag immediately after pressing it.

| Node     | Minimized                          | Expanded                            |
|----------|------------------------------------|-------------------------------------|
| Document | 290 × 230; icon, title, skeleton preview lines, tag + comment count footer | 760 × 600; header (title, `vNN · live`, minimize), live editor, comment input |
| Post-it  | ~180 × 150; first lines            | 360 × 300; full text, editable      |
| Session  | 82 px sphere, name and run status  | Transcript, composer and activity (M3) |
| Record   | title + diff stats                 | Facts, claims, transcript (M4)      |

- **Doc node, minimized:** `surface`, 1 px `border`, radius 10, padding 14/16, gap 10. Header: 14 px
  doc icon + 13/600 title (ellipsis) + optional expand button (24 px, `surface-active`, radius 6).
  Preview: the first three blocks that have text as 12 px `fg-muted` single lines (ellipsis; lists and
  quotes get a `• ` / `☐ ` / `“ ` marker, a table shows as "Table"); a doc with no text yet shows 6 px
  skeleton bars (`line`), varying widths. Footer pushed down: 11 px
  `fg-muted` tag (`#area/topic`) and `· N comments`.
- **Doc node, expanded:** radius 12, `border-strong` (selected: 1.5 px `accent`), header row with
  bottom divider, body padding 16–20, footer with top divider showing `#tag · saved`. The block
  being edited gets a 1.5 px `accent-ring` outline offset 6 and the caption "you are editing this
  block".
- **Doc editor (expanded node):** a ProseMirror editor over the doc's blocks, in a scroll area with
  padding 10/20. Body 14 px / 1.65 `fg-body`; headings 17 / 15 / 14 px, 600; quote with a 2 px
  `border-strong` left rule; code on `#f4f4f1`, JetBrains Mono 12.5 px; list markers are a 16 px
  column (`•`, `1.`, `☐` / `☑`; a checked item is `fg-muted` and struck through). An empty doc
  shows "Start writing…" in `fg-muted`; a table shows as a dashed "Table" placeholder until #41.
  Markdown triggers at the start of a paragraph: `# `, `## `, `### `, `- `, `1. `, `[] `, `> `,
  ` ``` `. Enter on an empty list item, quote or code block ends it; Backspace at the start of a
  heading, list item, quote or code block makes it a paragraph. ⌘/Ctrl+Alt+0–3 set paragraph and
  heading levels. ⌘Z and ⇧⌘Z undo your own edits only, never a peer's.
- **Post-it:** `postit-*` colours, radius 4, padding 14, 14 px/1.45, pre-wrap. Empty post-it shows a
  placeholder in `fg-muted`.
- The lower-right resize grip uses a 24 px target. The minimum sizes are 160 × 100 for a document
  and 100 × 80 for a post-it.
- **Connection:** 1.5 px `connector` line (straight or orthogonal elbow); optional label pill (22 px,
  `surface`, `border`, radius 6, 11 px `fg-muted`) such as "depends on", "examples of". Connections
  of the focused node turn `accent`. Drag from source to destination with C active. During the
  drag, a dashed `accent` line follows the pointer. With Pointer active, click the line or chip
  to select it, then double-click or press Enter to edit its label.
- **Selected / focused node:** 2 px `accent` border + `accent-ring` halo; meta reads "in focus".
- Nodes unrelated to the focused one fade to 45 % opacity.

### Agent session prototype

- The sphere stays at its board position in both views. Its selection uses the `accent` border
  and halo. A caption gives the session name and run state. Running uses the `warn-dot` and
  the label “Running.” Ready and Stopped use their own labels.
- While the agent runs, layers inside the orb slowly expand and drift. The motion pauses
  when the run ends. With reduced motion enabled, the orb stays still.
- The expanded workspace uses a 12 px radius, a `border-strong` edge and two panes. The transcript
  scrolls above a pinned composer. The 440 px activity pane shows Changes, Terminal or Context.
  Transcript tool events open the corresponding activity view. Diffs use line numbers and
  explicit +/− markers alongside addition and removal tints.
- Click the sphere or activate it with Enter or Space to open it. Collapse or press Escape to
  return focus to the sphere. Collapsing keeps the run, draft and activity selection in place.
  Use the arrow keys to switch activity tabs. Send a message with the circular Send button
  or Ctrl/Cmd+Enter.
- The sample starts with a running command. A follow-up queues while the run is active. Stop run
  interrupts the active run and marks queued prompts Cancelled. A new message from Ready or
  Stopped starts a simulated follow-up.

### Focus panel

Opened with Enter or the node's expand-to-focus button. The board shrinks to the left; a 620 px
panel slides in on the right with a `border` left edge.

- Header 56 px: "Document", mono file name + `saved`, then Locate on canvas, Full screen, Close (Esc)
  as 32 px icon buttons.
- Body padding 28/48: 26 px title, tag pills (`surface-active`, radius 6, `#` in `connector`),
  numbered sections, inline comments as a `bg` card with an avatar initial.
- Footer section "Connected on this board · N": two-column grid of 40 px link rows with the
  relation on the right; then "Also on N other board(s): …".

### Launcher (⌘K)

Modal dialog, 720 px wide, radius 16, `border-strong`, over a dimmed board. Input "Find or run",
hint `> commands · # tags`. Results grouped under "Find" (docs, boards, post-its, tags; kind on the
right, match snippet in quotes) and "Commands". Selected row uses `accent-tint`. Footer hints:
`↵ jump to it · ⌘↵ open in focus · ⇥ actions · esc back to canvas`.

### Home (Whiteboards)

Fluid page. White header: section nav (Whiteboards / Knowledge, active `nav-active`), launcher
trigger centred (max 520 px), "New whiteboard" primary button. Left nav "Organize" (220–260 px): All
whiteboards, Pinned, a nested tag tree (`#` + name + count), Archived. Main: title, sort, list of
boards with a sketched thumbnail, name, tag, node count and "edited …"; row menu (200 px, radius
10): Rename, Edit tags ›, Pin, Duplicate, Archive. No folders: tags, pinned and saved views only.
Wraps to a single column at phone width.

### Knowledge library

Three columns: filters (240 px: Everything, nested tags, Kind, Placement "Not on any board"), a
table (Title, Tags, Last edit), and a 380 px preview aside (kind + version, document outline, tags
with "+ tag", "On boards: …", actions "Open and edit", "Place on a board…"). One doc can live on many
boards.

### Primary button and inputs

- Primary: `fg` fill, white 13/500 text, radius 8, height 40, padding 0 14.
- Secondary / icon buttons: `surface-active` or transparent, radius 6–8.
- Input: 40 px, 1 px `border-strong`, radius 8, 13 px Inter; always paired with a `<label>` (may be
  visually hidden).

## Interaction

Give canvas elements stable accessible names or roles for people and agents. Use `data-testid` only when no role fits.

- Tools: V pointer, H hand, D doc, C connection, N post-it, Enter focus, Esc close, and ⌘K launcher.
- Tap Space to toggle node size or hold Space to pan.
- Each interaction (select, drag, resize, connect, edit, ⌘K) is an XState v5 machine (see
  [architecture.md](architecture.md)); design new interactions as states first.
- Concurrency is visible, not blocking: "Session B editing" marker on a block, a conflict card
  (`warn-border`, "Two patches on this block within 40 s") with Compare / Keep both / Ask to merge.
- Comments can be routed to an agent session with `@`.

### Comment Tool prototype

- The 440 px thread panel uses `surface` and a `border` divider. The board toolbar uses the
  standard 44 px primary tool target. Hover highlights an eligible target with `accent` while the
  tool is selecting. Keyboard focus uses the shared focus outline. The open thread's target uses
  `accent-wash` and an `accent` border.
- **Idle** lists threads or shows the empty state. **Selecting** starts with Comment or M.
  **Composing** begins when you choose a card, block, connection, or query row. The composer
  previews the captured context. Escape returns to the board.
- **Thread** shows the current target and the captured context for each comment. If the live
  query row disappears, the thread shows a `warn` message and opens the original excerpt.
  Blank submissions show the native form error.
- **Session** shows the simulated recipient and the context it received. A mention can reach a
  running session, resume a stopped session, or start a session from a saved role.

## Screens and milestones

| Artboard                                  | Screen                                   | Milestone |
|-------------------------------------------|------------------------------------------|-----------|
| [Home](design/Home.dc.html)               | Whiteboards home, tag tree               | M1.3      |
| [Main](design/Main.dc.html)               | Board: docs, post-its, connections       | M1.1      |
| [NodeSizes](design/NodeSizes.dc.html)     | Minimized vs expanded nodes              | M1.1–M1.2 |
| [FocusDoc](design/FocusDoc.dc.html)       | Board with a document in focus           | M1.2      |
| [Knowledge](design/Knowledge.dc.html)     | Knowledge library                        | M1.4      |
| [Launcher](design/Launcher.dc.html)       | ⌘K launcher                              | M2        |
| [Session](design/Session.dc.html)         | Agent sphere and expanded workspace      | M3        |
| [Comment Tool](design/CommentTool.dc.html) | Anchored threads and agent mentions    | Prototype |
| [Record](design/Record.dc.html)           | Session record feeding agent memory      | M4        |

[`design/canvas.json`](design/canvas.json) holds the canvas layout and the roadmap sticky notes
(M1–M7 scope, MCP bridge, quality bar).

## Working on the design

### Live preview

```sh
pnpm install
pnpm design
```

Open the **Local** URL printed by BrowserSync. It uses port 3000 when available and prints the
next available port otherwise. To request a particular port, run `pnpm design --port 4317`.
Keep the tab open while editing `docs/design/`. Changes reload the preview automatically.

Use the **Artboard** picker to move between screens. **Fit to window** keeps the full
composition visible. **Actual size** shows the original pixel dimensions with scrollbars.
**Reset demo** restores the sample data. Edits persist in browser storage for the preview's
origin, including its port. The preview runs without Tauri, SQLite, or an agent connection.

- **Board:** choose a tool with V / H / D / C / N. Wheel to zoom, drag with Hand to pan, and click
  the zoom chip to reset the view. Move nodes with Pointer, drag a corner to resize, double-click
  or press Space to change size, and press Enter on a document to open focus. With Connection
  active, click the source and destination nodes in order.
- **Home and Knowledge:** create, organize, and open boards. Filter the library, edit a note, and
  place the same document on multiple boards. Use Ctrl/Cmd+K to open the launcher, arrow keys to
  pick a result, Enter to jump, and Escape to return.
- **Documents:** edit document text and leave comments in Focus or Node Sizes. Review fixture
  transcript evidence in Record.
- **Agent session:** collapse to the sphere and reopen it. Select the transcript’s file edit or
  command to inspect its diff or terminal output. Attach the sample board document and send a
  follow-up while the simulated run is active.
- **Comment Tool:** press M and select the Enterprise row. Post a comment with an agent mention,
  then open the recipient session to see its inbox. Refresh the query twice to change and then
  remove the row. The thread retains the original result.

### Authoring a prototype

- Edit the matching `*.dc.html` for layout and semantics. These are ordinary HTML files.
  Use native elements and `<template>` for repeated content. Keep the intended artboard size on
  `#artboard` and in `canvas.json`.
- Put shared visual tokens in [`preview.css`](design/preview.css). The desktop equivalents live
  in `ui/src/board/board.css`. Update the token table here when introducing a new design value.
- Add interactions in the matching module under [`prototypes/`](design/prototypes/). Each module
  exports `mount(artboard)`. Use `data-*` attributes for stable interaction hooks, keep state
  transitions explicit, and update the DOM with native APIs. Put shared fixture data and storage
  in [`state.js`](design/prototypes/state.js). Describe new interaction states here before
  porting a prototype into the desktop app.
- For a new artboard, copy an existing page's head and `#artboard` wrapper, add an entry under
  `boards` in `canvas.json`, and register its interaction module in
  [`preview.js`](design/preview.js). The picker reads the canvas metadata.
- Verify the paths you changed in a browser, including Fit to window, keyboard controls, and
  Reset demo. Keep new screens at 1440 × 900 unless they are intentionally a smaller component
  artboard.

### Rules

- **New patterns** (a new node type, panel, or state) get a section under Components with sizes,
  colours by token name, and states (default, hover, focus, selected, empty, error).
- Design questions the owner must settle go into a `decision` issue with options and a
  recommendation, not into this file.
