# Design

Morgan's visual and interaction design. Any agent changing the UI reads this first and keeps it
true. The living reference is Storybook (`pnpm design`, see "Working on the design"): the stories
render the real components in `ui/src`, so what you see there is what ships. The hand-written HTML
prototypes that came before it were removed; they stay in git history at `1b4e572` (`docs/design/`),
including the sketches that have no component yet (⌘K launcher, Comment Tool, Session record). If
this file and a story disagree, fix whichever is wrong.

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
- **JetBrains Mono** 400/500 for zoom %, key caps (`⌘K`), file names, inline code, ids, and the terminal screen (13 px, with `ui-monospace, 'SF Mono', Menlo` as fallbacks).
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
  (`fill="currentColor"`). Copy the elements inside `<svg>`
  verbatim, never redraw or retouch a path.
- **Weight:** `regular` at 14/16/18/20 px; `bold` for 12 px glyphs (carets, in-node buttons, small
  plus). No other weights.
- **Colour:** `fg-body` or `fg-muted`; `fg` for the active tool; white on filled buttons.
- **Inline only what is used.** The UI keeps one component per icon in `ui/src/icons.tsx`. Do not add `@phosphor-icons/react` or vendor the whole set.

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
| Document (node, kind, tool)          | `file-text`         |
| Post-it / note                       | `note`              |
| Pointer tool                         | `cursor`            |
| Hand tool                            | `hand`              |
| Connection tool                      | `link`              |
| Agent session tool                   | `sphere`            |
| Text tool (board text)               | `text-t`            |
| Comment                              | `chat-teardrop`     |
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
| Toggle the Activity sidebar          | `sidebar` (mirrored) |
| Tree row, tool call collapsed / expanded | `caret-right` / `caret-down` |
| Send message                         | `paper-plane-tilt`  |
| More options                         | `dots-three`        |
| Session branch                       | `git-branch`        |
| Session changes                      | `git-diff`          |
| Session terminal                     | `terminal`          |
| Terminal (board node, tool)          | `terminal-window`   |
| Stop run                             | `stop`              |

**Not icons, so not Phosphor:** the node resize grip (two diagonal strokes on a 12 px viewBox,
`connector`, bottom-right 5 px inset) and connection lines between nodes.

## Components

### Board (canvas)

- Full-window `bg` with the dot grid; content in a transformed world layer.
- **Title chip** top-left (24, 24): board name 600. It is also the board switcher: a click opens a
  panel (360 px, radius 12) under the chip with every board (pinned first; the open board marked with
  `aria-current`), each with Rename, Pin or Unpin, and Archive or Unarchive, and a "New board" field.
  Archived boards carry "(archived)". A board's own tags are edited on Home only (row menu, "Edit
  tags ›"), never on the title chip. Escape closes it. A `Whiteboards /` crumb in front of the chip
  leaves for Home (Ctrl or ⌘ with Shift and H does the same). The breadcrumb `Board / View` is not
  built: only the crumb to Home is.
- **Zoom chip** top-right: mono 12 px percentage. Double-click resets the zoom to 100% around the
  centre of the board.
- **Error chip** top-centre, `danger` text; only shown when a save fails.
- **Selection chip** bottom-left: the count of selected items, or one item's size (see Interaction).
- **Toolbar** bottom-centre, 16 px from the bottom, 56 px tall, radius 14: Pointer (V), Hand (H) |
  Document (D), Connection (C), Post-it (N), Todo list (L), then the launcher trigger `⌘K Find or run…` pushed
  right. Active tool gets `surface-active`; hover `surface-hover`; focus-visible 2 px `accent`
  outline, offset 2.
- Cursor: `grab` / `grabbing` under the hand tool or while panning.
- With Pointer active, a drag on empty canvas draws a selection marquee with a 1 px `accent`
  border and 10% `accent` fill; Shift adds what it touches to the selection. Nodes that touch the
  marquee show the usual selection ring. Pan with the wheel, Space-drag, the middle button or Hand.
- ⌘A / Ctrl+A selects every item (a text field keeps its own). Escape steps back one thing per
  press: cancel the gesture, return another tool to Pointer, clear a connection, then clear the
  selected items.
- Empty board: centred 13 px `fg-muted` hint.
- Loading: no spinner. Until the snapshot arrives the window shows the board ground (`bg` + dot
  grid), so the board appears in place. Open failure: centred `Board could not open`, the error
  text in `danger`, and a one-line hint.
- Long content: the board title chip truncates with an ellipsis (full title in the tooltip); node
  titles truncate; post-it text wraps anywhere and is clipped by the node.

### Renaming and placing

- **Rename:** a document's title is edited in place. F2 or the menu's Rename turns the node header's
  title into an input (13/600, 14 on an expanded node, `accent` border and `accent-ring` halo) with
  the text selected; Enter, Escape or a press elsewhere ends it. In focus the title is an input in
  the 26 px heading style: click it to edit, Enter moves into the body. Escape in the body leaves the text for the panel
  (so M and a second Escape work), and a second Escape closes focus. The title is the document's `title`, so every board and Knowledge show
  the new name.
- **Placement preview:** while the Document or Post-it tool is active, a dashed `accent` outline (a
  post-it uses `postit-bg` at 70% and `postit-border`) follows the pointer over open canvas at the
  size and spot a click would give the new node (top-left at the pointer, minimized size times the
  zoom). It hides over nodes, chrome and edges, while space pans, and when the pointer leaves.

### Context menu

Right-click (or the context-menu key) on a node selects it and opens a menu at the pointer; this
replaces buttons on nodes. 220 px wide, `surface`, 1 px `border-strong`, radius 12, shadow
`0 8px 24px rgb(0 0 0 / 12%)`, padding 6. Rows 32 px, radius 8, 13 px text, the key hint in mono
11 px `fg-muted` on the right; hover and focus use `surface-active`, focus-visible adds an inset
2 px `accent`. The destructive row uses `#7A2A14`. The first row has focus; ↑ and ↓ move, Enter
chooses, Escape or a press outside closes. On the board the webview's own menu never shows.

| Target          | Rows                                                                |
|-----------------|---------------------------------------------------------------------|
| Document        | Open in focus (Enter), Copy link, Rename (F2), Expand or Minimize (Space), Remove from board (Del) |
| Post-it         | Edit (Enter), Convert to document, Delete note (Del)                |
| Terminal        | Enter terminal (Enter), Expand / Minimize (Space), Remove from board (Del; asks first while a program runs, #186) |
| Todo list       | Edit (Enter), Expand / Minimize (Space), Delete list (Del)         |
| Open canvas     | New todo list, New terminal (at the spot right-clicked)             |

Only the Pointer tool opens it. Board chrome (toolbar, chips, tags) keeps the default behaviour.
On open canvas the menu is labelled "Board actions"; on a node, "Node actions".

### Nodes

Every node is minimized (preview) or expanded (live). A custom size replaces the default for
that node's current mode. Double-click a minimized document (anywhere on it) or an expanded one's
header to open it in focus; tap Space with one node selected to toggle its mode. Right-click a node
for the rest (see Context menu). Nodes carry no action buttons. Hold Space to pan, including when you start a drag immediately after pressing it.

| Node     | Minimized                          | Expanded                            |
|----------|------------------------------------|-------------------------------------|
| Document | 290 × 230; icon, title, skeleton preview lines, tag + comment count footer | 760 × 600; header (title, `vNN · live`, minimize), live editor, word-count footer |
| Post-it  | ~180 × 150; first lines            | 360 × 300; full text, editable      |
| Session  | 82 px sphere, name and run status  | Transcript, composer and activity (M3) |
| Terminal | 656 × 424 (about 80×24 at 13 px) | 976 × 616 |
| Record   | title + diff stats                 | Facts, claims, transcript (M4)      |

- **Doc node, minimized:** `surface`, 1 px `border`, radius 10, padding 14/16, gap 10. Header: 14 px
  doc icon + 13/600 title (ellipsis).
  Preview: the first three blocks that have text as 12 px `fg-muted` single lines (ellipsis; lists and
  quotes get a `• ` / `☐ ` / `“ ` marker, a table shows as "Table"); a doc with no text yet shows 6 px
  skeleton bars (`line`), varying widths. Footer pushed down: tag chips (`#area/topic`, 22 px,
  `surface-active`, radius 6, `#` in `connector`; `⋯` opens Merge into…, `×` removes) and a dashed
  `+ tag` button; `· N comments` is not shown yet. Add, remove or merge failures show one `danger`
  line in the footer. Long tag lists wrap.
- **Doc node, expanded:** radius 12, `border-strong` (selected: 1.5 px `accent`), header row with
  bottom divider, body padding 16–20, footer with top divider showing the word count. The caret identifies the block being edited; comment anchors keep their own visual treatment. No comment input: comments go through the Comment tool (see Comment Tool prototype).
- **Doc editor (expanded node):** a ProseMirror editor over the doc's blocks, in a scroll area with
  padding 10/20. Body 14 px / 1.65 `fg-body`; headings 17 / 15 / 14 px, 600; quote with a 2 px
  `border-strong` left rule; code on `#f4f4f1`, JetBrains Mono 12.5 px; list markers are a 16 px
  column (`•`, `1.`, `☐` / `☑`; a checked item is `fg-muted` and struck through). The trailing
  empty paragraph shows "Type / for blocks" in `fg-muted`. Tables show ordered rows with editable cells.
  Markdown triggers at the start of a paragraph: `# `, `## `, `### `, `- `, `1. `, `[] `, `> `,
  ` ``` `. Enter on an empty list item, quote or code block ends it; Backspace at the start of a
  heading, list item, quote or code block makes it a paragraph. ⌘/Ctrl+Alt+0–3 set paragraph and
  heading levels. Select text and use ⌘/Ctrl+B for bold, ⌘/Ctrl+I for italic, ⌘/Ctrl+` for inline
  code, and ⌘/Ctrl+K to set a link URL. These write marks over the selected range without rewriting
  its text. ⌘Z and ⇧⌘Z undo your own edits only, never a peer's.
  In either editor, Alt+Shift+Up and Alt+Shift+Down move the block containing the caret or the
  selected table. Undo restores the block's previous position and keeps peer edits.
- **Post-it:** `postit-*` colours, radius 4, padding 14, 14 px/1.45, pre-wrap. Empty post-it shows a
  placeholder in `fg-muted`. Footer at the bottom: the same tag chips and `+ tag` as a document (see
  Document, minimized), so a post-it's tags read the same as a doc's. Autocomplete opens upward
  inside the node. A failed add, remove or merge shows one `danger` line in the footer.  "Convert to document" is in the context menu.
  Promotion keeps the content and placements in place; the first line becomes the title and the
  full note becomes the first paragraph. Every placement changes to a document while keeping
  its connections and tags.
- **Todo list (#167):** the node tokens (`--node-*`), radius 10 (12 expanded), padding 12 × 14, 13 px.
  Header: the checklist icon, the title (a `node__title-input` field while it is being named; "Untitled
  list" otherwise) and `3 of 7` in 11 px `fg-muted`, then a 3 px progress bar (`--node-line`, filled with
  `--board-accent`). Rows are 26 px: a drag grip (shown on hover or focus), a 16 px tick (radius 4,
  1.5 px `connector` border, `--board-accent` fill and a white check when ticked) and the text field
  (a ticked item is `fg-muted` and struck through). **Minimized:** the first four unticked items (ticks
  work from here), then `+N more`; "No items yet" or "All done" for an empty or finished list.
  **Expanded:** every item editable in place, and a footer with "Add item" and "Hide ticked / Show
  ticked". Keys in an item: Enter adds one below, Backspace on an empty one removes it (the caret goes
  to the one above), Alt+Shift+↑/↓ moves it, ↑/↓ walk the list, Escape leaves, Space on the tick
  toggles, ⌘Z / ⇧⌘Z undo and redo the person's own add, remove, tick and move (never a peer's edit);
  text edits use the field's own undo. Drag the grip onto another item to place it before that one.
  A new post-it that starts with `[] ` becomes a todo list in place (what follows is the first item,
  and the caret lands in it). Dark: the list uses node tokens only, so it follows them.
- **Removing (#106):** a note lives on its board; a document can sit on many boards or none.
  The context menu offers "Delete note" on a post-it, which archives its node and the note itself, and
  "Remove from board" on a document; removing takes only the node off
  this board, and the document stays in Knowledge. Delete or Backspace does the same for the
  selection. A toast (board chip, centred 88 px above the bottom, `Undo` button 28 px) says "Note
  deleted", "Document removed from board" or a count, for 8 s. Undo restores exactly what that
  removal archived, even after other edits; ⌘Z undoes the last board edit, the removal included. The "Removed" chip after the board title opens "Removed
  from this board" (360 px panel like the board switcher): each removed note or document with its
  kind and a `Restore` button; "Nothing removed." when empty. Duplicate copies a board's notes and
  shares its documents; only documents can be placed on another board.
- **History (#154):** a "History" chip after the board title (before "Removed") opens "History", a
  360 px panel like "Removed": batches newest first under day headings (11 px `fg-muted`: "Today",
  "Yesterday", "Sat, Nov 21"), each row a 32 px button with the time in JetBrains Mono 12 px `fg-muted`
  and "<writer> <summary>" ("You moved 12 items", "Librarian added 4 shapes", "Claude Code moved 1
  item"); "Older" loads the next page; "No history yet." when empty; a footer in 12 px `fg-muted` says
  that restoring puts back the board, not the text inside documents and notes. Picking a row shows the
  board as it was then, read-only: same view, no toolbar and no "Removed" chip, components take no
  pointer input, pan and zoom still work. The picked row has an `accent` outline on `accent-wash`. In the
  toolbar's place, a 48 px bar reads "Viewing Today 14:32" with "Back to now" and "Restore this version"
  (`accent` text and border). Closing the panel also goes back to now. Restoring writes one batch, shows
  the live board again, and puts "Version restored." with "Undo restore" at the top of the panel.
  Stories: Board/History (closed, open, empty, viewing, restored) and Board/History panel (loading,
  failed).
- **Table:** a native grid with 1 px `border` rules, muted 11 px column headings, and editable 13 px
  cells. The toolbar adds a column or row. Each row has Move up, Move down, and Archive controls.
  An empty table tells the user to add a column or row. Focused cells use a 2 px `accent` outline.
- Resizing uses the selection's transform handles (see Interaction). The minimum sizes are
  160 × 100 for a document and 100 × 80 for a post-it.
- **Terminal (#182, #184, #185):** a dark screen (a terminal stays dark in both themes; the tokens below
  have a light-app and a dark-app set in `board.css`): `--terminal-bg` `#18181b` (dark app `#0b0b0d`), 1 px
  `--terminal-border` `#3f3f46`, radius 10; a 24 px header (14 px `terminal-window` icon, the title in
  11/600 `--terminal-muted` `#a1a1aa`, the folder in JetBrains Mono 11 `--terminal-dim` `#71717a`, and a
  20 px full-screen button with the `corners-out` icon at the right; bottom rule `--terminal-rule`
  `#27272a`), then the screen: xterm.js in JetBrains Mono 13 px with 8 px padding (cells measure about
  8 × 16 px; the grid is whatever fits the node). The title is what the program sets (OSC 0/2), else the
  folder's name. Colours (foreground, cursor, selection and the 16 ANSI colours) are the `--terminal-*`
  tokens, read when the view mounts. Default size 656 × 424 fits about 80 × 24 cells; expanded is
  976 × 616; the minimum 176 × 120 fits 20 × 5. The grid, so the PTY's size, changes only when the
  person resizes the node, once on release.
  - **States.** *Starting* (the shell has never run): the screen is hidden under a "Starting…" strip.
    *Running*: the live screen. *Entered*: a click on the screen, or Enter on the selected node; the
    `accent` border and a 2 px halo, the cursor blinks, and every key goes to the program, Esc
    included; board shortcuts, the wheel and nudges never fire. ⌘Esc (Ctrl+Esc on Linux) or a click
    outside leaves it. *Exited* (#186): the last screen stays, dimmed to 50%, under a strip with how it
    ended ("Exited (code 3)", "Ended by Hangup") and a **Restart** button that starts a new shell in the
    same folder (its screen replaces the old one). A terminal the app quit (or crashed) under says
    "Stopped when Morgan quit" over the screen saved last, or adds "No screen saved" in `--terminal-dim`
    when the crash came before the first save. *Failed to start*: the reason in `danger` with "Try
    again" (`role="alert"`). The
    bell flashes the border once in `--terminal-accent` (240 ms, not with reduced motion; no sound).
  - **Zoom.** While the view pans or zooms the terminal scales with the world; when it settles the font
    becomes 13 px × zoom, the grid unchanged, and the screen is laid out at zoom × the node's size and
    scaled back by 1/zoom, so xterm.js never sees a CSS scale (its mouse mapping and text break under
    one). xterm.js snaps a cell to whole device pixels, so at most zooms the grid comes out a little
    too wide or too narrow; the screen is then scaled per axis by what is left over, to the node's
    edges (a gap under one cell stays: it is the grid's slack, and scaling would blur), and mouse
    points over it are scaled back (`ui/src/terminal/fit.ts`). Below 50% zoom the canvas draws a card with skeleton lines and the view detaches; the
    process keeps running.
  - **Modes.** Minimized and expanded like other components (Space), plus full screen from the header
    button (the browser's full-screen API on the node; the grid fits the screen and returns after).
  - **Keys.** Shift+Enter sends ESC CR (a new line in Claude Code); Option is Meta on macOS; ⌘C copies
    when there is a selection and does nothing otherwise, ⌘V pastes (bracketed when the program asks),
    ⌘A selects the screen; on Linux the same with Ctrl+Shift, because Ctrl+C is the interrupt. Ctrl+C,
    Ctrl+D, Ctrl+Z, Esc and the arrows reach the program unchanged. IME and dead keys compose. Mouse
    reporting works for programs that ask (vim, htop, tmux); Shift+drag selects anyway.
  - **Links and clipboard.** OSC 8 hyperlinks and detected URLs open in the default browser after a
    click with ⌘ (Ctrl on Linux), through the core and only for web and mail links. OSC 52 writes reach
    the clipboard; reads are refused.
  - **Removing (#186).** Remove from board (Del) on a terminal at its prompt removes the node and stops
    the shell at once. While a program other than the shell runs, the board asks first with the New
    terminal dialog's frame: "Stop `claude` and remove the terminal?" (or "Stop 2 programs and remove
    the terminals?"), each program as `program` (JetBrains Mono 12) "in" the terminal's title, "It stops
    now. Undo brings the terminal back with its last screen, not the program." in `fg-muted`, then
    Cancel (focused) and **Stop and remove** (`danger` fill). Escape cancels; the board's keys are held
    while it is open. Undo brings the node back exited, with its last screen and Restart.
  - **Quitting (#186).** The quit question lists terminals running a program next to active agent
    runs: "A program is running in a terminal" (or "Morgan is still working" with both), the programs
    as `program` in title, and **Quit and stop** (**Quit and stop all**). Terminals at a prompt stop
    without asking.
  - **Renderer.** The first eight terminals on screen draw with WebGL; the rest, and any whose WebGL
    context is lost, draw with xterm.js's DOM renderer and redraw at once, so no terminal goes blank
    (#187).
  - Its accessible name is "Terminal". Its folder, title and screen live in a machine-local row, never
    on the board; agents see only its box (#180). Stories: Terminal/Terminal (starting, running, entered,
    full program screen, exited, restarted, failed to start, stopped by quit, no screen saved),
    Terminal/RemoveTerminalDialog (one program, several), Session/QuitDialog (terminal program,
    sessions and terminals) and Board/Board (Terminal, Terminal zoomed out).
- **New terminal (#182):** the toolbar's Terminal tool (`terminal-window`, after Agent session, no
  key) then a click on the canvas, or "New terminal" in the open canvas's right-click menu, opens a
  dialog over the board: 440 px, `surface`, 1 px `border-strong`, radius 12, padding 20, the menu's
  shadow, on a 60% `bg` scrim. "New terminal" (15/600), "Your shell starts in this folder." in
  `fg-muted`, a Folder input (40 px, JetBrains Mono 12 px) filled with the last terminal's folder (else
  home; `~` works), then Cancel and Create (primary). Enter creates, Escape cancels; the board's keys
  are held while it is open. A folder the core refuses keeps the dialog open: the input turns
  `danger` (`aria-invalid`) and the reason shows under it (`role="alert"`). Create places the node
  where the click was, selected; it does not start the shell (the view does, #184). Stories:
  Terminal/New terminal (asking, creating, folder refused) and Board/Board (Terminal).
- **Unsupported item (#153):** a node of a kind this build does not know (a newer Morgan wrote it)
  shows as a neutral placeholder: `surface`, 1 px dashed `connector` border, radius 10, the kind's
  name centred in JetBrains Mono 13 px `fg`, and "Open this board in a newer Morgan to see it." in
  12 px `fg-muted`. Its accessible name is "Unsupported item: <kind>". It can be selected, moved and
  removed with Delete; it has no handles, no context menu items and nothing to edit. Zoomed out it is
  a plain `surface` card.
- **Connection:** 1.5 px `connector` line (straight or orthogonal elbow); optional label pill (22 px,
  `surface`, `border`, radius 6, 11 px `fg-muted`) such as "depends on", "examples of". Connections
  of the focused node turn `accent`. Drag from source to destination with C active. During the
  drag, a dashed `accent` line follows the pointer. With Pointer active, click the line or chip
  to select it, then double-click or press Enter to edit its label.
- **Selected / focused node:** 2 px `accent` border + `accent-ring` halo; meta reads "in focus".
- Nodes unrelated to the focused one fade to 45 % opacity.

### Agent session prototype

- **Session tool (S):** the toolbar's Agent session button (`robot`, between Post-it and Comment).
  Clicking the canvas with it active creates a session in the store and places its node: a
  148 × 136 box holding the 82 px orb, the session name (13/600, ellipsis) and the run status
  (11 px). A new session is called "New session". The node is a real `button` with
  `aria-expanded="false"` until the workspace exists; it selects, drags and takes focus like other
  nodes, and the selection ring sits on the orb. The status polls the store once a second:
  Running (`warn-dot`), Ready (idle or completed), Stopped, Failed. Space does nothing on a
  session, and its context menu offers only Remove from board. If the session cannot be created,
  nothing is placed.

- The sphere stays at its board position in both views. Its selection uses the `accent` border
  and halo. A caption gives the session name and run state. Running uses the `warn-dot` and
  the label “Running.” Ready and Stopped use their own labels.
- The board uses Fold, a rounded blue ceramic orb with pleats. While the agent runs, the pleats
  travel and deepen across one continuous surface. They ease to rest when the run ends.
  The orb shares its model and lighting with Storybook's Orb Studio. The lazily loaded Three.js
  scene (`board/orb/`) draws every session orb with one shared WebGL context. Motion eases the
  orb's energy between 0 and 1, and the deformation phase advances with it. The frame loop runs
  only while a visible orb is moving. Reduced motion shows a still orb, and CSS renders a still
  fallback when WebGL 2 is unavailable.
- **Built (M3.2):** the workspace is a fixed panel over the board (`session/SessionWorkspace.tsx`):
  header (name, status when idle or after a run, collapse), transcript (`role="log"`, pinned to the bottom only while the
  reader is there), composer with Stop run, Send and the plan indicator from the connection, and the
  activity pane. User messages appear in right-aligned bubbles, and assistant replies stay aligned
  left. Assistant replies render Markdown as they stream and when replayed, including lists, links,
  tables and fenced code. HTML is ignored and images show their descriptions without loading remote
  resources. User messages remain plain text. Messages have no visible speaker heading. A message sent during a run shows **Queued**.
  Stop marks it **Cancelled**. While a run waits on the model (nothing streaming, no tool running),
  a muted line reads "‹name› is working…". It
  breathes unless motion is reduced. Long text wraps (`pre-wrap`, `overflow-wrap: anywhere`) and never
  widens the panel. A failed run keeps its message in the transcript and its alert offers the way out
  by error kind (`session/transcriptView.ts`): a usage limit **pauses** the session (caption Paused)
  with **Manage usage** first, keeps the draft and the queued messages, and offers **Continue**
  after it, never an automatic retry; signed out and plan off offer **Open Settings** (the connection's own **Continue with ChatGPT**
  or **Enable plan usage** lives there, in one place) and **Retry**;
  offline or a dropped stream adds "Check your connection, then retry." and **Retry**. Retry runs the
  stored transcript again with no new message. A lost event stream says to reopen the app.
  Plain keys typed in the panel never reach the board; Escape collapses and focuses the orb. Page Up
  and Page Down in the message box scroll the transcript.
- **Tool calls (M3.3):** consecutive completed background calls fold into a collapsed “N tool calls”
  disclosure (the rules are `session/transcriptRows.ts`; `Transcript.tsx` draws each row kind). Edits, running calls, and failed or interrupted calls stay visible. The
  GroupedToolsAndEditDiff story shows an edit as a visible row with addition and deletion counts.
  Activating it opens Changes on the fixture’s turn. Tool calls and groups use compact, borderless
  disclosure rows with a caret and a short summary, such as “Read Launch checklist.” Running, failed
  and interrupted calls have a status label. A successful call uses past tense. Titles and names stay
  on one line and are cut at 60 characters. A failed call shows its error under
  the line without opening it. **Activating** a line (click, Enter or Space) opens or closes its block
  (**Arguments**, then **Result**), marks the line `aria-current="true"` and selects the Activity tab
  it belongs to: edits select Changes, reads select Context, and a call with no matching view leaves
  the tab alone. Expanding or collapsing a call preserves sidebar visibility. The tab itself keeps `aria-selected`, as every tablist does; the line is the "current"
  item of the transcript. Arguments and results are indented JSON (text as it is) in `mono` 12 px,
  clipped at 480 characters or 10 lines with **Show all (N more characters)** / **Show less**
  (`aria-expanded`); an error clips the same way. Which lines are open, which is current and which texts
  are shown in full live in the workspace machine (`toolDisclosure`), so collapsing keeps them. Stories:
  Session/SessionWorkspace draws ToolCalls, ManyToolCalls (21 calls in one turn), ToolCallRunning,
  ToolCallFailed, ToolCallInterrupted, ToolCallLong and ToolCallOpen.
- **Activity pane:** tabs **Changes** and **Context** (Terminal is M5). Empty
  panels show "No changes yet" and "No context attached". The arrow keys switch tabs and wrap at
  the ends. Home and End select the first and last tabs. The selected tab is the only tab stop in
  the tab list, and its panel follows it in the focus order.
- **Focus order (M3.2):** opening focuses the heading. Tab reaches Collapse, the Activity toggle,
  transcript controls and alerts, the composer, and the Activity tabs when open.
- **Stories:** Session/SessionWorkspace draws Empty, Conversation, Running, WaitingOnModel,
  Interrupted, UsageLimit, BudgetPaused, Retrying, TokensUsed, Offline, SignedOut, LongMessage and
  ConnectionLost.
- **Long sessions (M3.5):** a run stops at its budget (requests and tokens, per session, defaults in
  the hundreds of requests) and the session is **Paused**: a neutral alert with the reason and
  **Continue** first; Continue runs the stored transcript again, then the messages queued before the
  pause, in order. Sending a message while paused does the same, with the new message last. When the
  model cannot be reached the run waits and asks again a few times; the pending line reads "Can't
  reach the model. Trying again (n of N)…", and the last refusal fails as Offline. The composer's
  meta line shows the tokens the session used ("12.4k tokens", `tabular-nums`; the tooltip details
  input, cached input, output and requests) before the connection's plan link (`session/sessionUsage.ts`).
  While the run summarizes older messages the pending line reads "Compacting the conversation to fit
  the model's context…". A compaction shows as a thin divider at the cut, where the messages the
  model still gets in full begin: "Compacted · the model now gets a summary of the messages above"
  with a **Summary** disclosure (the text in full), or "Compacted · older tool output left out of
  the model's context". Every message above it stays in the transcript. A failed summary is a
  failure alert with Retry. Stories: Compacted, CompactedToolOutput, Compacting, CompactionFailed.
- **Interrupted (M3.2):** closing the window while a run is active opens a dialog, "A session is
  running" (**Keep running** / **Quit and interrupt**). A quit marks the session Interrupted; its
  caption reads Interrupted and its workspace shows a notice with **Resume**. Nothing resumes by itself.
- The expanded workspace uses a 12 px radius, a `border-strong` edge and a compact header. The
  transcript and pinned composer share a centered reading column. The right Activity sidebar
  shows Changes or Context.
  Transcript tool events open the corresponding activity view. Diffs use line numbers and
  explicit +/− markers alongside addition and removal tints.
- Click the sphere or activate it with Enter or Space to open it. Collapse or press Escape to
  return focus to the sphere. Collapsing keeps the run, draft and activity selection in place.
  Use the arrow keys to switch activity tabs. Send a message with the circular Send button
  or Ctrl/Cmd+Enter.
- The sample starts with a running command. A follow-up queues while the run is active. Stop run
  interrupts the active run and marks queued prompts Cancelled. A new message from Ready or
  Stopped starts a simulated follow-up.

### Document editing

A document edits like an agent workspace (same tokens as the Agent session prototype; styles in
`ui/src/doc/`):

- **Floating toolbar:** Copy link, Locate, Full screen and Close sit at the top right of the document.
  Edits persist as you type.
- **Editing block:** the caret marks the editing position without a surrounding box or label.
  Other blocks use `surface-hover` on fine pointers with hover. The Comment tool's accent outline
  takes priority while choosing a target.
- **Editor states:** the expanded node and focus panel show "Loading document…" below the header
  until the content arrives. Long documents scroll inside the
  editor or focus body, keeping the header in place. The focus footer shows "Merged changes" beside
  the revision while the document has concurrent heads.
- **Connections:** a fold pinned to the bottom of the body. The 32 px summary reads "Connected on this
  board · N" with a chevron that turns 90° when closed; it is open by default. Inside: a quiet
  list (38 px rows), then "Also on N other boards".
- **Blocks:** every block is one `data-comment-block` with one editable element, so the Comment tool
  anchors to any of them. Basic: text, heading, bulleted list, checklist (16 px box, `accent` when
  done, text struck through), quote, code (`sketch` ground, mono 12.5 px) and table. Custom, Morgan's own:
  **Callout**, **Open question**, **Decision** and **Agent note** (a mini orb, the agent's name and an
  `agent` tag, so agent-written text is visible as such). Custom blocks are also the ones an agent
  can create through `morgan mcp`; parity applies to every block type. The Decision chip toggles
  between Proposed and Accepted. Agent notes keep the author's name during other block edits.
- **Nested lists:** Tab / Shift-Tab indent and outdent a list item with its children (24 px per level, up to 5; bullets alternate •, ◦, ▪; ordered items number per level). Enter on an empty nested item and Backspace at its start outdent before they end the list.
- **Editing keys:** Enter splits a block (a list or checklist continues; Enter on an empty item turns
  it into text; in code, Enter is a newline and ⌘/Ctrl+Enter ends the block). Backspace at the start
  of a non-text block turns it into text; on an empty text block it removes the block. Markdown
  triggers on a text block: `# `, `- `, `[] `, `> `, ` ``` `. Threads follow their block through
  every one of these; a removed block leaves its thread "Target missing".
- **Slash menu:** typing `/` in an empty text block opens a 288 px menu under the line (above it when
  there is no room): `Basic` and `Custom` groups, 36 px rows with a 24 px glyph box, the label and an
  optional markdown trigger. The query filters by name; ↑ ↓ move, Enter or Tab insert, Esc closes the menu
  only. A pointer press inserts too. It opens from typing, so it does not animate.
- **Motion:** opening focus with the pointer fades and slides the panel 8 px over 150 ms with
  `ease-out` (`cubic-bezier(.23, 1, .32, 1)`). Header controls scale to .97 on press.
  Keyboard actions are immediate. Reduced motion turns off the entrance and press scaling.
- **Escape**, one step per press: thread session → thread → idle → close the comment panel → leave the
  text (focus returns to the title, as the agent workspace returns focus to its heading) → exit
  full screen → close focus.

### Focus panel

Opened with Enter or the node's expand-to-focus button. The board shrinks to the left; a 620 px
panel slides in on the right with a `border` left edge.

- A floating toolbar provides Copy link, Locate on canvas, Full screen and Close (Esc).
- **Copy link** (#191, `link` icon) writes `morgan://doc/<id>` to the clipboard, the reference a
  person pastes to an agent. The button reads "Copied" (or "Couldn't copy", in `--error`) for
  1.6 s, then shows its icon again (`doc/CopyLinkButton.tsx`, `copyLinkMachine.ts`). The
  document's context menu has the same item, without the confirmation.
- Body padding 28/48: 26 px title, tag pills (`surface-active`, radius 6, `#` in `connector`),
  numbered sections. Comments never render inline in the body; they show as anchors (see
  Comment Tool prototype, "In a document").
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

Built (#27): the Organize nav has All whiteboards, Pinned, the tag tree (`#` + name + count of active
boards under the tag, descendants included; parents collapse), Untagged and Archived. Rows are
ordered pinned first, then by last change; "edited …" is relative to when the list was read.
"New whiteboard" creates a board and opens it. Each row shows its tags as chips (`TagChips`). The
row menu has Rename, Edit tags ›, Pin or Unpin, Duplicate, and Archive or Unarchive. Duplicate copies the board as "<title> copy": the same nodes, positions, sizes and tags, with new node and connection ids. Documents are shared with the original; notes are copied, since a note lives on one board. The copy is not pinned or archived, and it is not opened. Edit tags shows the chips
with a remove button each, and `TagInput` to add one (Escape ends it). Home reloads while open when the store changes (MCP writes included). Leave Home from the
`Whiteboards /` crumb on a board, or Ctrl or ⌘ with Shift and H. The app still opens on the last
board.
Not built yet: the ⌘K trigger; the Sort control (Recent, Name); the sketched
thumbnail (a two-box placeholder stands in).
States (the Empty, NoTags and WithNotice stories of Screens/Home). Each list state is one `fg-muted` 13 px line with one outlined 32 px action (`surface` fill,
`border-strong`, radius 8), in place of the list:
- **Empty library** (no boards): "No whiteboards yet. Start with an empty canvas." + `New whiteboard`.
- **Every board archived** (All is empty, Archived is not): "Every whiteboard is archived." + `View archived`.
- **Filter with no results** (a tag, Pinned or Untagged): "No whiteboards tagged #path." / "Nothing
  pinned yet. Pin a whiteboard from its menu." / "Every whiteboard has a tag." + `Show all`. Archived
  with none: "No archived whiteboards." with `Show all`.
- **Load error** (the list never loaded): `danger` alert, "Whiteboards could not be read.", the error
  detail in `danger` 12 px, and `Try again` (outlined) under it. Replaces the list and the empty line.
- **Command error** (a rename, tag or board command failed on a loaded list): one `danger` line under
  the title; the list stays.
- **Many boards, long names:** a board name is one line with an ellipsis; its full name is the title.
  Its tag chips wrap, and a long chip path shows its last two segments (`…/subsystem/leaf-name`), with
  the full path in the title.

Tag tree (left nav): a row indents 14 px per level, capped at three levels (42 px), so deep rows keep
their width. A name ellipsizes and its title is the full path (`a/b/c/d/e`); the `#` count stays
right-aligned and never shrinks. The same shortened chip and full title appear on board rows, and
autocomplete rows show the full path with an ellipsis and title.

### Knowledge library

Three columns: filters (240 px: Everything, nested tags, Kind, Placement "Not on any board"), a
table (Title, Tags, Last edit), and a 380 px preview aside (kind + version, document outline, tags
with "+ tag", "On boards: …", actions "Open and edit", "Place on a board…"). One doc can live on many
boards.

Built (#31): the header's section nav switches between Whiteboards and Knowledge (the current one
has `aria-current`); a search box takes the launcher trigger's place until ⌘K exists. The filters
combine: Everything (clears all but the search text), the tag tree (a tag includes its
descendants; counts are active documents, each once), Placement ("Not on any board", and an "On
board" select), and Archived. A second click turns a filter off. Knowledge lists documents only
(#106): a note lives on its board, so the old sketch's Kind section (Notes, Documents, Diagrams) is
gone. Typing searches after a 150 ms pause, over titles, doc blocks and table cells (prefix words,
accents ignored). The table has Title (doc icon), Tags, Boards and Last edit columns. Clicking a row opens the preview aside: kind (and
"Archived"), title, tags, and its boards as buttons that open the board. It reloads while open when
the store changes (MCP writes included). The query is the core's `knowledge`, the same one
`knowledge.search` calls.
"Place on a board…" (#32) is a select of the active boards the item is not on yet, with a `Place`
button; it adds a node for the same content (never a copy) right of the board's nodes, and the
list says "Placed on <board>". A document node on more than one board shows "On N boards" in
its footer (11 px `node-muted`, 1 px `node-border`, radius 6), right-aligned after the tags.
Not built yet (#105): the preview's outline and version, "+ tag", "Open and edit", "New document"
and the "New tag" button. Designed empty, many-items and no-results states are
#34; today an empty library says "No documents yet. Add one on a whiteboard.", and a
filter with no results says "Nothing matches." with `Show everything`.

### Primary button and inputs

- Primary: `fg` fill, white 13/500 text, radius 8, height 40, padding 0 14.
- Secondary / icon buttons: `surface-active` or transparent, radius 6–8.
- Input: 40 px, 1 px `border-strong`, radius 8, 13 px Inter; always paired with a `<label>` (may be
  visually hidden).

## Motion setup

- **Changes tab (M3.3, #65):** the activity pane's Changes tab lists, for the selected turn, the
  documents, post-its and board edits the session made (`session/ChangesPanel.tsx`, data from
  `session/changesMachine.ts`, which reads only while the workspace is open). A turn picker
  (`Turn 2 · 2 items`, newest first) selects the turn. Each changed item is a card: a head (kind,
  title, "1 edited, 1 added") that is a button locating the item's node on the open board, then one row
  per change. A block row has a gutter marker (`~` edited, `+` added, `−` removed, `↕` moved), a word
  ("Edited paragraph") and the block's lines as a line diff: added lines carry `+` on a green tint,
  removed lines `−` on a red tint with a strike-through, so colour is never the only signal; a long
  block shows 12 lines and "N more lines". Board rows say what happened to a node or connection and a
  node row locates it. A document that is not on the open board says "Not on this board". The Context tab
  is #67; Terminal is M5. Locating pans the view to the node and flashes a ring once
  (`data-located`; a still ring under reduced motion).
- **Revert turn (M3.3, #66):** a "Revert turn" button sits at the right of the turn picker and undoes
  the shown turn (`revert_turn`, one ordinary change per doc, so it syncs and a second press changes
  nothing). There is no confirmation: the revert is itself an edit. Below the picker a note says
  "Reverted 3 items. Later edits were kept." and, when someone edited an item after the agent, "Left as
  they are, edited after the agent: 1 item" with the items listed; nothing is overwritten. The note
  stays until another turn is picked. A failed revert says "Could not revert this turn. Nothing changed."
- **Editing marks (M3.3, #64):** while an agent writes to a node, the node shows an orange pill at its
  bottom left: a `warn-dot` and "Ledger retry editing" (an `output`, so it is announced). In an open
  editor the block being written to gets a `warn-border` outline, a tint and the same label above its
  right edge (`doc/agentBlocks.ts`, a view decoration that never enters the document). A mark lasts
  about 5 s after the last write (`agent_activity`), so it follows the writes, not the run. Stories:
  Board/Board AgentWriting (canvas) and AgentWritingOpenDoc (the document open in focus).
- **Conflict card (M3.3, #64):** when a person and an agent change the same block within 40 s, the
  document shows a card above its editor (`doc/ConflictCards.tsx`; `warn-border`, `warn-dot`):
  "Two patches on this block within 40 s", who changed what, and three actions. **Compare** opens
  Before, the agent's version, Your version and Now. **Keep both** returns the block to the person's
  version and adds the agent's version as a block right below it, signed with the agent's name.
  **Ask to merge** sends the agent's session both versions and asks it to merge them; it is off, with
  the reason in its title, for an agent that came through `morgan mcp` (no session). A × dismisses the
  card. The card never takes focus and never blocks the editor: the person keeps typing. A card that
  is dismissed or resolved does not come back for the same agent change. Adding a block is not changing it: a
  person who just created a block (or a whole document) and an agent that edits it seconds later get
  no card, and neither do edits in different blocks (#68).

Animations use [Motion](https://motion.dev) (`motion/react`). Import from `ui/src/motion.ts`, which
holds the shared durations, easing curves and springs, and re-exports `m`, `AnimatePresence` and
friends. `main.tsx` wraps the app in `<MotionConfig reducedMotion="user">` (reduced motion is honored
everywhere) and `<LazyMotion strict>` (use the `m` components, not `motion`, to keep the bundle small).
Three.js is for scenes only, loaded lazily where used: today the session orb
(`ui/src/board/orb/`), its own ~130 kB gzip chunk. Use the shared `animate` and `motionValue`
from `motion.ts` for imperative values.

## Interaction

Give canvas elements stable accessible names or roles for people and agents. Use `data-testid` only when no role fits.

- Tools: V pointer, H hand, D doc, C connection, N post-it, L todo list, T text, R shape, S agent session, M comment, Enter focus,
  Esc close, and ⌘K launcher.
- Tap Space to toggle node size or hold Space to pan.
- **Selection frame (#152):** the upper canvas draws a 1 px `accent` box around the selection. One
  resizable item also gets four 8 px corner squares (`node-bg` fill, `accent` stroke); its edges are
  handles along their whole length. Grab reach is 6 screen px. Hovering a handle shows its resize
  cursor. Dragging a handle resizes; the top and left handles move the item too. Shift keeps the
  ratio, Alt resizes from the centre, and the kind's minimum size always holds. A session has one
  size, so it has no handles.
  Press precedence: handle, then a grip of the selected connector, then a DOM component or label chip,
  then an anchor dot, then the topmost item, then a connection (6 px), then the canvas.
- **Several items (#158):** one box around them with the same handles. Dragging any of them moves all;
  a handle scales the box, and every item's position and size scale with it (Shift keeps the ratio,
  Alt scales from the centre). A session among them keeps its size and its centre moves with the box.
  The box stops where the tightest item reaches its kind's minimum. Connections follow the preview and
  reroute on release. Arrow keys move the selection 1 board px (Shift: 10); steps on the same items
  within a second of each other undo as one.
- **Shapes (#155):** the Shape tool (R, or the toolbar's shape button after Post-it) draws the last-used
  type. A click places the type's default size centred on the pointer; a drag draws the box (Shift keeps
  the type's ratio, Alt draws from the centre; minimum 32 × 32); a dashed `accent` outline shows where it
  will go. Placing returns to the Pointer and opens the text editor at once. The arrow beside the button
  opens a 200 px picker (border, no shadow) of the eight types: rectangle, rounded rectangle, ellipse,
  diamond, triangle, parallelogram, database (cylinder), sticky. Enter on one selected shape, a
  double-click, or "Edit text" in its menu edits its text; Enter is a new line, Escape or a press
  elsewhere saves (one undo step). Text is 14 px / 20 px, centred in the type's text area, wrapped and
  clipped to it; it stays plain (rich text is for text items, #157). A shape is hit on its outline. Shapes are drawn on
  the canvas under documents and post-its (layer order is #162). Their glyphs in the toolbar are drawn,
  not Phosphor.
- **Shape palette (#155):** a shape's `fill` and `stroke` name a pair of tokens, `--shape-<name>-fill`
  and `-stroke` on `.board`: neutral (`#FFFFFF` / `#52525B`), grey (`#F1F1EE` / `#A1A1A6`), blue
  (`#EEF2FD` / `#2F5BEA`), teal (`#E3F3F0` / `#0F766E`), green (`#E6F4E7` / `#2F7D32`), yellow
  (`#FFF4C2` / `#B8A22E`), orange (`#FDEBE0` / `#C2410C`), red (`#FCE8E6` / `#B42318`), purple
  (`#F0EAFB` / `#6D3FC7`); `fill` may also be `none`. Stroke width 1, 2 (default), 4 or 6; dash solid,
  dashed or dotted; opacity 0.1 to 1. A sticky defaults to yellow. Light only, like every token: a dark
  set is the same variables redefined.
- **Connectors (#156):** any item can be an end, and an end can also be free (a board point). With the
  Pointer, hovering an item shows four anchor dots 14 screen px outside its side middles (8 px circles,
  `node-bg` fill, 1.5 px `accent` ring); dragging one draws a connector. With the Connection tool (C) a
  drag from anywhere on an item draws one (its start takes the side facing the other end), and a drag
  from empty canvas starts free. While dragging, the item under the pointer shows its dots with the
  nearest side filled `accent`; a drop there binds to that side, a drop on empty canvas leaves a free end,
  a drop on the start item or a press that never moved creates nothing. A new connector has an arrow at
  its end and is selected. A selected connector is `accent` with round grips (10 px) on its ends and, for
  an elbow, on its middle segment (a quarter along it when the label sits on the middle): drag an end to
  rebind or free it, the elbow grip to move that segment, the label chip to slide it along the line;
  double-click edits the label. Bound ends follow their items on the same frame as a move or resize.
  Routing: straight, elbow (leaves and enters along the anchor's side, 20 px stubs, never through either
  end item) or curved. Arrowheads per end: none, arrow (open), triangle, dot, diamond, sized from the
  stroke. Stroke uses the shape palette's stroke colours, widths, dashes and opacity; a connector with no
  stroke draws in `--node-connector`, 1.5 px, as connections always did. Ends on shapes sit on the
  shape's outline. Controls for routing, arrowheads and stroke come with the style toolbar (#172).
- **Board text (#157):** the Text tool (T, or the toolbar's `text-t` button after Post-it) places text:
  a click puts the first line's middle at the pointer and the item grows with its words; a drag sets its
  width (dashed `accent` outline, 40 px minimum) and the text wraps there. Placing returns to the Pointer
  and opens the editor at once; Enter, a double-click or "Edit text" reopens it; Escape or a press
  elsewhere saves (one undo step), and text left empty is removed. The canvas draws it (Inter 400, bold
  600, inline code in JetBrains Mono at 0.9em on `node-line`, links `accent` and underlined, colours the
  palette's stroke values, line height 1.4, lists 1.5em in with `•`, `1.` or a 0.7em check box); the
  editor is ProseMirror at the same size, scaled with the view, so nothing moves when it opens (within a
  pixel, spike #139). Shortcuts as in documents: ⌘B, ⌘I, ⌘`, ⌘K, plus ⇧⌘X strikethrough, ⇧⌘. and ⇧⌘,
  for the next size up or down (12, 14, 16 default, 20, 24, 32, 48, 64, 96) and ⇧⌘L / ⇧⌘E / ⇧⌘R to
  align; "- ", "1. " and "[] " start lists. Dragging a handle sets the width and rewraps; a resize that
  keeps the ratio (Shift, also for a selection scaled with Shift, #158) scales the font size instead.
  Below 4 screen px a size, text draws as `node-line` bars. Colour, size and alignment controls come
  with the style toolbar (#172). Light only, like every token.
- **Selection chip (#158):** bottom-left (24, 24), the zoom chip's style (40 px, mono 12 px,
  `fg-muted`, tabular figures): `N items` for several, `W × H` in board px for one, live while
  resizing. Hidden with nothing selected and on an earlier version. It takes no pointer events.
- ⌘Z / Ctrl+Z undoes your last board edit (place, move, resize, size toggle, connect, label, remove),
  ⇧⌘Z / Ctrl+Shift+Z redoes it. A drag is one step, and so is a quick run of arrow-key nudges. Undo skips anything a peer or an agent changed
  since, and undoing a create archives the item. Inside a text field or editor, ⌘Z is that field's own
  undo.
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
- **Ownership:** document, block and text threads belong to the document and follow it to every
  board and to focus. Post-it, connection and query-row threads belong to the board.

#### On the board

The board toolbar has a Comment button (chat icon, after Post-it; M toggles it, pressed uses
`accent-tint`). A `Comments · N` chip (40 px, `surface`, radius 10) sits left of the zoom chip and
opens the panel. All on the Board story:

| Target              | Start with Comment active                          | Anchor shown on the board |
|---------------------|----------------------------------------------------|---------------------------|
| Whole document      | Click a document card (minimized or its header)    | Count marker bottom-right of the card; `· N comments` in the footer |
| Block or text       | Click a section, or select text, in an expanded document | Same block rule, marker and quote highlight as in a document |
| Post-it             | Click the post-it                                  | A 300 px popover floats beside the note and follows it while the board pans and zooms (right of the note, left when there is no room, kept inside the window); count marker bottom-right opens it again |
| Connection          | Click the line (14 px hit area, `accent-ring` on hover) | Line turns `accent`, 2.5 px, while its thread is open |

- While selecting, hovered nodes get a 2 px `accent` outline and the cursor is a crosshair. Dragging
  empty board pans, so you never need to switch tools to reach a target.
- The open thread's node gets a 2 px `accent` outline and `accent-ring` halo.
- The 440 px panel overlays the right of the board; the zoom and Comments chips move left of it.
  Opening a thread pans the board just enough to bring its target out from under the panel.
- A block or text thread on a minimized document still opens; its target line says to open the
  document to see it.
- **Escape:** session → thread → idle → close the panel; while selecting it returns to Pointer.

#### In a document

Comments sit in the document's right margin, like Google Docs (`MarginComments.tsx`): a 248 px card
beside the block each thread is about, stacked so cards never overlap (`threadStack.ts`; the open
card keeps its place, the others move around it). A collapsed card shows the label, the first
message and the reply count; the open one shows the quoted text, every message with its time, a reply
box and Resolve. An **Add comment** button (chat icon, 28 px) follows the caret in the margin and
also appears beside the title for a whole-document comment; ⌘ or Ctrl + Enter sends. The focus panel
is 860 px wide (70vw at most) to hold the margin. The header's `Comments · N` opens the history
panel, which lists every thread, resolved ones included. The Comment tool and ⌘⌥M still work.
It has three scopes, all in the document focus panel:

| Scope          | Start                                                          | Anchor shown in the body |
|----------------|----------------------------------------------------------------|--------------------------|
| Whole document | M, then click the title, or "Comment on the whole document"    | title gets `accent-wash` while its thread is open |
| Block          | M, then click a block; or ⌘⌥M with the caret in a block        | Comment button (24 px, chat icon + count, top-right of the block) |
| Text           | M, then select text; or select text and use the bubble / ⌘⌥M   | Quote highlight: `postit-bg` with a 2 px `postit-border` underline |

- **Selection bubble:** selecting text while editing shows a 32 px `fg` "Comment ⌘⌥M" bubble 40 px
  above the selection. It keeps the selection. It does not show while the tool is selecting.
- **Open thread:** its block uses `accent-wash` with a 2 px `accent` left rule; its quote turns
  `accent-ring` with an `accent` underline; its marker is pressed (`accent-tint`, `accent`).
- **Full screen:** anchored comments appear beside their blocks. The document scrolls at the screen edge.
- **Panel in focus:** the 440 px thread panel docks right of the focus panel; the board shrinks to
  380 px and its toolbar drops the launcher. Full screen keeps the panel.
- **Missing target:** when edits remove a quoted text (or its block), the thread shows the `warn`
  "Target missing" line and opens the context captured when posted. Block threads follow the block.
- **Escape:** session → thread → idle → close the panel, then the Document editing steps (leave the
  text, exit full screen, close focus), one step per press.
- Agents get the same three scopes through `morgan mcp` (parity): a thread anchor is
  `{ document }`, `{ document, block }` or `{ document, block, quote }`.

### Settings

A modal dialog over the dimmed board ground, opened with **⌘,** (macOS) or **Ctrl+,** (Linux) from
anywhere, including inside a document, and from the ⌘K launcher ("Settings"). macOS also gets a
native *Settings…* menu item. Esc or the close button returns to where you were.

- **Shell:** 600 px wide, `surface`, `border-strong`, radius 16, no shadow. Header: 20 px title, a
  12 px line "Saved to `<path>`. Edits to the file apply here at once." (path in mono 11 px), a quiet
  `saved` text (aria-live) and a 32 px close button. Footer 40 px on `bg` with the key hint.
- **Sections:** 24 px padding, 1 px `line` rule above each, 11 px uppercase `fg-muted` heading.
  Order: Canvas, Storage, Connections.
- **Setting row:** 13 px / 500 label, 12 px `fg-muted` hint, control on the right. Toggles are 36 × 20
  switches (`accent` when on) with `role="switch"`. Every change saves at once; there is no Save button.
- **Data folder:** a mono text field with **Apply** and **Use default**. Accepts an absolute path or one
  starting with `~/`; anything else shows the field's validation message.
- **States:**
  - *Normal:* as above.
  - *Restart required:* after the data folder changes, an `accent-wash` notice names the next folder,
    says whether a store already exists there ("will open it" or "will start empty") and where the
    current data stays. Nothing is moved.
  - *Set by `MORGAN_DATA_DIR`:* the field is read-only with a hint that the environment wins.
  - *Invalid file:* a `danger` notice with the parse error and line; every control is disabled and
    Morgan uses defaults. It never overwrites the file.
  - *Edited on disk:* values update in place; no flash and no spinner.
- **Connections:** a ChatGPT row shows the selected account and offers **Continue with ChatGPT**,
  **Enable plan usage** or **Sign out** according to its state. Sign-in opens the system browser.
  While waiting, keep the row in place and show a short status line.
- **Ready:** place **Using ChatGPT plan · Manage usage** beside the expandable list of models.
  On the first eligible connection, a small modal says **You're using your ChatGPT plan**,
  explains eligible requests, and offers **Got it** and **Manage usage**.
- **Recovery:** declined consent leaves the existing account visible and offers a retry. An expired
  or revoked session offers sign-in again. A usage limit puts **Manage usage** first. An ineligible
  account or a temporary model-list failure uses a short message under the account row.
- **Session composer:** put the same plan indicator below the input when the selected connection
  supplies plan usage information. The usage link opens the system browser.
- Agents reach Canvas and Storage through `settings.read` and `settings.update`. The app handles
  account authorization and consent.

### Activity sidebar

The Phosphor Sidebar button at the right edge of the header opens Activity, which starts closed.
On wide windows it docks beside the transcript. On narrow windows it fills the area below the
header, where the same button returns to the transcript. The selected tab and draft are retained.
An activity view opened from a tool call also opens the sidebar.

### Agent roles in Storybook

**Librarian** is Morgan’s board agent. It reads and edits
Morgan knowledge through Morgan tools. Its Activity pane shows Context and Changes. System files,
shell commands and terminal controls are outside the Librarian tool surface.

**Engineer** is the proposed name for the M5 coding agent. A session identifies its repository,
working directory and permission mode in the header. Its Activity pane adds Terminal. Context
shows the same docs, notes and whiteboards available to Librarian. Changes identifies whether an
edit belongs to Morgan or the repository. Both roles use the session sphere and workspace layout.
The role sets the tool surface at session creation. Model and connection are separate choices.

Engineer can consult Librarian for a specific question. The transcript records the request,
its state, the reply and the Morgan sources. The preview treats a consultation as a read-only
request. Librarian's standalone sessions can still make visible, reversible Morgan edits.
Engineer owns the original turn and decides how to apply the answer. If the consultation fails,
Engineer can retry or read Morgan directly. The request conveys the question and Morgan references.
Repository and terminal access stay with Engineer.

The role stories sit under `Session/SessionWorkspace` and use the existing header, transcript,
composer, and Activity pane, including the existing narrow-screen sidebar behavior. The agent
name and scope sit in the header. Consultation appears as a tool disclosure and selects Context, where the shared sources are listed. A file-change row opens the repository diff in Changes. A pending command
appears as an inline approval notice. Allow once opens Terminal, while Deny leaves the diff
available for review. Tools, sources, edits, and approvals are scripted fixtures. Saved permission
patterns and other modes are specified in [the M5 plan](ideas/coding-agent.md).

### Composer model controls in Storybook

The composer places a labeled Model selector and the selected model’s settings to the left of Send.
The model list groups choices by integration. Each setting shows the choices and default provided
for that model. Switching models starts with the new model’s defaults and keeps the draft. A model
with no settings shows only the Model selector. An empty catalog shows “No models available.”

Selectors are 32 px high with a `border` outline, a `surface-hover` background on hover, and an
`accent` focus outline. On narrow layouts, settings wrap and Send keeps its circular 40 px target.
The Composer stories under Session/SessionWorkspace use sample catalogs and local selection state.

## Screens and milestones

| Story (Storybook)                          | Screen                                   | Milestone |
|--------------------------------------------|------------------------------------------|-----------|
| Screens/Home                               | Whiteboards home, tag tree               | M1.3      |
| Board/Board                                | Board: docs, post-its, connections       | M1.1–M1.2 |
| Board/Shapes                               | Each shape type, palette, styles, text   | M1.5      |
| Board/Connectors                           | Routings, arrowheads, ends, labels, selected, dragging | M1.5 |
| Board/Text                                 | Plain, marks, lists, sizes, alignment, long text, editing | M1.5 |
| Screens/Knowledge                          | Knowledge library                        | M1.4      |
| Session/SessionWorkspace, Session/QuitDialog | Agent workspace and quit warning       | M3        |
| Session/SessionWorkspace (role stories)     | Librarian, Engineer and consultation    | M5 design |
| Settings/SettingsDialog                    | Settings (config file)                   | M1.2      |
| Tags/TagChips                              | Tag chips and autocomplete               | M1.3      |
| Foundations/Colour, Foundations/Icons      | Tokens and icon set                      |           |
| not built yet                              | ⌘K launcher (M2), Comment Tool, Session record (M4) | see git history |

The roadmap that used to sit on the canvas as sticky notes (M1–M7 scope, MCP bridge, quality bar) is
[roadmap.md](roadmap.md).

## Working on the design

Design, prototypes and the production UI share one source: components in `ui/src`, with their
states drawn as Storybook stories next to them (`Foo.stories.tsx`). Nothing is a separate sketch to
port later: when a prototype is right, it already is the component, and you wire it into the app.

### Sample data

Every example and every piece of test data (stories, unit and e2e tests, fixtures, dev seeds, docs)
belongs to one hypothetical shop, so screens and tests read as a real product: **Lumen & Co.**, an
online store for home goods. Keep it consistent.

- **People:** Maya (merchandiser, owns product pages), Priya (warehouse operations), Tomás
  (support lead), Jun (storefront developer). Agents work for them: they draft product copy,
  summarise threads, check stock.
- **Boards:** Summer sale launch, Returns and exchanges flow, Checkout redesign, Peak season retro.
- **Documents:** Launch checklist, Returns policy, Checkout steps, Glossary, Product descriptions.
- **Tags:** `catalog`, `catalog/pricing`, `catalog/inventory`, `design`, `team`, `urgent`.
- **Workflows to draw from:** launching a sale, handling a return or an exchange, picking and
  packing an order, restocking a SKU, writing product copy, answering a support ticket.

The fake core's library (`ui/src/stories/fakeTransport.ts`) and the sample board
(`ui/src/stories/sampleBoard.ts`) are built from this list; extend them rather than inventing a
new world.

### Live preview

```sh
pnpm install
pnpm design        # Storybook at http://localhost:6006, live reload
pnpm design:build  # static build in ui/storybook-static (gitignored)
```

Screens run against an in-memory stand-in for the core (`ui/src/stories/fakeTransport.ts`, swapped
in for `ui/src/transport.ts` by `ui/.storybook/main.ts`). Home, Knowledge, Settings and tags are
interactive end to end; the Board edits locally and saves nothing. The preview needs no Tauri, SQLite
or agent connection, and resets to the sample library on every story. A command the fake does not
know rejects by name: add it to `fakeTransport.ts`.

### Authoring a prototype

- **Try something new** as a story, or as a new component plus story, in the folder of the feature
  it belongs to. Use the real tokens (`ui/src/board/board.css`, see Tokens above), icons and
  machines. The no-`useEffect` rule applies: a prototype that needs one needs an XState machine.
- **A state** (empty, error, loading, conflict, offline) is one named story of its component.
  Seed the fake core with `parameters: { core: { boards: [] } }`; give stateful components their
  machine's input, as `SessionWorkspace.stories.tsx` does with a scripted stream.
- **Keep it out of the app until you want it.** Stories are loaded only by Storybook; they are
  excluded from the production bundle and from the coverage gate. To ship, mount the component
  from `App.tsx` (or its parent) and add tests as for any UI.
- **Describe** new interaction states in this file before or when you ship them, and tag the
  matching story title in the table above.
- Static analysis covers stories too: `pnpm lint` and `pnpm typecheck`.

### Rules

- **New patterns** (a new node type, panel, or state) get a section under Components with sizes,
  colours by token name, and states (default, hover, focus, selected, empty, error).
- Design questions the owner must settle go into a `decision` issue with options and a
  recommendation, not into this file.
