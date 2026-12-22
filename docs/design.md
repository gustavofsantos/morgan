# Design

The product is drawn in the owner's canvas "Morgan — nova interface" (23 artboards). This file keeps
what the code needs from it: principles, tokens and the rules of each component. If this file and the
code disagree, fix whichever is wrong. `pnpm web` (`make web`) runs the real app in a browser with the
in-memory client, so it is the living reference.

UI text is English, as in the V3 canvas. The e2e scenarios stay in Portuguese.

## Principles

1. **One door.** ⌘K finds and runs anything. There is no other search.
2. **Write in place.** A note is edited where it is.
3. **Full screen.** The board takes the whole window; title, actions and side menu float over it.
4. **Minimal chrome.** No toolbar: double-click creates a note, dragging from a note's edge draws a line,
   Space pans.
5. **Colour instead of classification.** Colour is the only way to organize notes.
6. **Everything reversible.** Removing and agent changes have Undo or Revert.
7. **Snappy.** No spinners on local actions; writes are optimistic.
8. **Accessible as drawn.** Real buttons and inputs, `aria-label` on icon buttons, contrast ≥ 4.5:1.

## Tokens

| Token | Value | Use |
| --- | --- | --- |
| `bg` | `#FAFAF8` | Page ground |
| `ground` | `#F6F6F4` | Wall (board and Home) |
| `dot` | `#CFCFCA` | Dot grid, 28 px pitch, 1 px dots, over a fine grain |
| `surface` | `#FFFFFF` | Floating pills, menus, panels |
| `surface-active` | `#F1F1EE` | Pressed buttons, badges |
| `line` | `#EDEDE9` | Inner dividers |
| `border` | `#E4E4E0` | Borders |
| `connector` | `#A1A1A6` | Lines between notes (1.5 px), resize grip |
| `fg` | `#18181B` | Text; primary button fill |
| `fg-body` | `#3F3F46` | Body, icons |
| `fg-muted` | `#52525B` | Meta text |
| `fg-faint` | `#8A8A90` | Placeholders |
| `accent` | `#2F5BEA` | Selection, focus and resize snap guides |
| `accent-strong` | `#1E40AF` | Toast actions, the open "Create task" |
| `warn` | `#9A3412` | "Agent editing" text |
| `warn-dot` | `#C2410C` | Agent working dot |
| `warn-border` | `#F1C9B5` | Agent editing outline |
| `danger` | `#B42318` | Errors |

Note colours (seven, in colour-bar order; the last used is the default for the next note). White
(stored as `graphite` before V3, when it was a light grey) has a faint ring so it reads on the wall.

| Name | Fill | Text |
| --- | --- | --- |
| `yellow` | `#FFF0A8` | `fg` |
| `orange` | `#FDD9B5` | `fg` |
| `pink` | `#F4C6EC` | `fg` |
| `purple` | `#DCCFF8` | `fg` |
| `blue` | `#CBE2FA` | `fg` |
| `green` | `#CFEFC4` | `fg` |
| `white` | `#FFFFFF` | `fg` |

An agent's note is drawn in light blue `#D6E8FB` until a person edits it.

- **Radius:** 12 px on cards and panels; 8 px on whiteboard notes and controls; pills are fully round.
- **Shadows:** floating elements `0 4px 24px rgba(24,24,27,.07), 0 0 0 1px rgba(24,24,27,.04)`;
  notes `0 2px 8px rgba(24,24,27,.10)`; selected note `0 0 0 2px accent, 0 6px 18px rgba(24,24,27,.14)`.
- **Acrylic:** floating pills and taskboard columns are white at 80% with a backdrop blur.
- **Type:** Inter (400, 500, 600) for the interface and JetBrains Mono for zoom, key caps and code, both
  bundled. Note text 13 px / 1.5, its first line 14 px at 600; code in a note 12 px `var(--mono)`. Styles use only `var(--sans)` and `var(--mono)`;
  `--font-text` and `--font-mono` on `<html>` override them, which is what a font choice in Configurações sets.
  On Linux the app window asks WebKitGTK for slight hinting when the desktop says medium or full: stronger
  hinting snaps Inter's glyphs to whole pixels, which crowds the letters and widens titles.
- **Icons:** [Phosphor](https://phosphoricons.com), regular weight, 16 px (12 px for carets and the resize
  grip), `currentColor`, one component each in `frontend/app/src/ui/icons.tsx`. Never draw one by hand: copy
  the path from the Phosphor set.

## Components

- **Select** (`frontend/app/src/ui/Select.tsx`): one choice from a short list. It serves the taskboard's
  Display options and the arrow of a connection type. The browser's `<select>` is not used: its menu is the platform's and
  cannot take this look. Built on [Base UI](https://base-ui.com) (`@base-ui/react`, MIT), which is headless, so
  the keyboard and the ARIA come from it and the look from `ui/select.css`.
  - Trigger: 30 px high, 8 px radius, a 1 px `border` and a `surface` fill; the caret is `fg-muted`. Hovered or
    open, it takes `surface-active`.
  - Menu: `surface`, 12 px radius, the floating shadow, 6 px padding, drawn in a portal. A row is 32 px high
    and takes `surface-active` when highlighted; the current choice has a check in `accent`.
  - Esc closes the menu and keeps what is open around it.

## Screens

- **Layout (V3):** a fixed side menu on the left (256 px, `#F4F4F1`): "Morgan" with ⌘K and the menu toggle,
  Home, Inbox (with the count of threads that need you), the agents under "Agents" (+ adds one; an orange dot
  marks a mailbox with a thread that needs you, a blue one an agent running now), Projects, the boards under
  "Whiteboards" and "Kanbans", then "New board", "Connect an agent" and Settings. A white
  bar runs across the top of every screen: the title, the kind of board as a tag, and the screen's actions on
  the right. With the menu hidden the bar starts at the window's edge and shows the toggle and ⌘K itself.
  A window under 980 px (it goes down to 720 × 480) keeps everything on screen: the menu is 208 px, "Copy
  address" and "Connect an agent" keep only their icons, the board's kind tag and the mailbox's agent status
  text hide, and titles end with an ellipsis. Panes and dialogs shrink or scroll; no button leaves the window.
- **Home:** the board list, most recent first, with a real thumbnail, "New board" in the top bar and ⌘K. Removing a
  board shows "Board removed · Undo" for 8 s. An orange dot marks a board an agent is writing to.
- **Quadro (whiteboard):** full screen wall under the menu and the top bar. The bar holds the title (click to
  rename), the "Whiteboard" or "Kanban" tag, a blue tag for each project that links the board, "Copy address", "Connect an agent" (whiteboard only) and the
  board's own actions: "+ Diagram" and "+ Note" on a whiteboard; Filter, Board or List, Display and
  "New task" on a kanban.
- **Note:** double-click on the empty wall creates one where you clicked; "+ Note" or the N key creates one in the
  middle of the visible area without covering another. It opens in edit mode with the colour bar above.
  Width 260 px; it grows with its text up to 320 px high (560 px when it holds a diagram), then scrolls. Dragging any of its four corners resizes it (the opposite corner stays put),
  and each side snaps to the width or height of a note near the screen (nearest first) or to a new note's
  260 × 64 when it comes within 8 screen px; an `accent` measure over the matching sides of both notes
  shows what it matched. Holding Alt/Option while dragging resizes freely. Esc or clicking outside ends editing, and the text is saved then; an empty note
  disappears. ⌘Enter ends it too and opens a new note right below, in the same colour. Enter adds a line break. A note with several lines shows its first line in bold and
  6 px between lines; it keeps that height while it is edited, though the text inside the field is evenly
  spaced. Enter on a selected note edits it; Delete removes it with Undo.
- **Markdown na nota:** the text is stored plain and drawn as Markdown (CommonMark and GFM): bold, italics,
  strikethrough, inline code, lists, checklists (drawn, not clickable), quotes, tables, code blocks in
  `var(--mono)` without syntax colours. Headings read as bold lines and a `#` before the first line changes
  nothing; every line stays its own line and blank lines keep their room, so a note written before reads the
  same. HTML shows as written. Links: http(s) open in the system browser, shown without the scheme when bare;
  `morgan://` goes to the item in Morgan, and a bare address shows the item's title; other schemes are text.
  A ```mermaid block is a diagram in the note's colours, fitted to the note's width; hovering it shows
  "Expand", a panel over the app with the diagram at full size ("{title}", "Mermaid · {type}", the zoom,
  Close), dragging to move, ⌘ + wheel to zoom and Esc to close. A ```math block is a displayed equation
  (KaTeX); there is no math outside the block, and a `$` is just text. Until KaTeX or Mermaid loads, the block
  shows its source in grey mono, or "Diagram · {type}". A block that fails shows a short message in
  plain words and its source with the line in question marked; the original message is on hover. A diagram
  over 20,000 characters, or taking over 3 s, shows its source with a notice. Writing shows the source in
  place, with no preview.
- **Wall gestures:** dragging the empty wall or holding Space pans; the wheel pans and ⌘/pinch zooms
  around the pointer, 25% to 200%. ⌘= / ⌘- / ⌘0 zoom and reset. A floating control at the wall's bottom left has Zoom out, the level
  (a click resets to 100%), Zoom in and Fit (every note on screen, at 100% or less). Each
  board keeps its camera (local to this computer). The dot grid doubles its pitch when zoomed out so the
  dots stay at least 14 px apart. ⌘Z / ⇧⌘Z undo and redo. ⌘C / ⌘X / ⌘V copy, cut and paste notes as
  plain text (the Markdown source). Only the notes on screen are drawn.
- **Colour bar:** 20 px above the note: the seven colours, "Add addendum" (Phosphor Stack icon),
  "Create task" (a 290 px menu of the taskboards and "New kanban") and "Remove". The task takes the
  note's first line as its title and the rest as its description; the note stays.
- **Adendos:** dated text added to a note, collapsed by default. Collapsed, up to three sheets peek out
  under the note, one per addendum and three at most however many there are; each deeper sheet is 6 px
  narrower per side and shows 7 px, in the note's colour faded, with a light shadow. They change neither the
  note's height nor its text, and snapping measures only the note's box. Hovering the sheets says
  "N addenda · last by {author}, {when}"; a click opens the stack. Open, the sheets become readable strips
  under the note, in order of arrival with the newest at the bottom; each shows its author (an agent with
  the `#C2410C` dot, "You" in grey) and date, and Copy and Delete on hover (Delete has the 8 s Undo
  and goes on ⌘Z). Only http:// and https:// become links, shown without the scheme and opened in the
  system browser; a branch name stays plain text. The foot has "+ Add addendum" and "Collapse"; Esc
  also closes. "+ Add addendum" and the colour bar's button open a strip for writing with the cursor in
  it: Enter adds, Shift+Enter breaks the line, Esc gives up, an empty strip disappears. When an agent adds
  one, a toast "{agent} added 1 addendum to {title}" has Undo, and the bottom sheet gets an
  orange outline until the stack opens; the stack stays closed. Dragging the note carries the stack.
- **Right-click menu:** a right-click on a note of the whiteboard opens a small
  menu at the pointer with "Copy address" (its `morgan://note/<id>`, toast "Address copied"); anywhere
  else, and in a note being written, the system's own menu shows.
- **Toast:** a dark pill at the bottom, next to the menu when it is open; with Undo it counts the 8 s down.
- **Hints:** a white 12 px box with a `#E7E7E2` ring, next to what is happening: under the note being written
  ("Editing the Markdown source in place · Esc to finish · ⌘↵ new note below"), at the corner being dragged
  (the size in mono, "· snapped · ⌥ to resize freely" while a side snaps), and by a line being drawn.
- **Empty whiteboard:** a dashed 240 × 120 box, "Double-click to add a note · N", in the middle of the wall, while the board has no note and no diagram.
- **Diagrama:** a frame of 1.5 px `connector` colour and a white half-transparent fill, drawn under the lines and
  notes. "+ Diagram" in the actions corner opens "New diagram", a floating form centred over the wall: the name
  (empty becomes "Untitled"), the purpose (optional) and one of three templates, Architecture, Flow or Blank,
  each with a line on what it holds. "Create diagram" (Enter) makes it, "Cancel" or Esc closes it. The frame goes
  at the centre of the view (of the part the open menu leaves, so the menu never hides its title), or else beside
  the nearest frame or note, where its title is on screen; a frame placed out of sight brings the view to it. The header is the grip: dragging it moves the frame with its members, as one
  change that Undo takes back; the frame does not resize by hand. Its title and purpose sit at the top left; its legend at the bottom left lists only the node types in
  use, with their counts; "Notation" sits at the bottom right and opens the notation panel (floating, 320 px,
  top right): the diagram's name, its node types (name, colour swatches, members that use each, and "Remove",
  disabled while in use) with "+ New type", and its connection types with their arrow. A member is 180 px
  wide, grows to three lines and then ends with an ellipsis; it shows its type's name in capitals and a 6 px
  stripe of the type's colour; its text shows inline marks only, and a ```mermaid or ```math block in it
  becomes a chip ("Diagram · {type}", "Equation"). Its own colour, when set, replaces the type's background. Its colour bar shows
  the type, the colours, "Connect to…" and "Take out of the diagram". "Connect to…" lists the members of the diagram
  and then its connection types, from the keyboard (arrows, Enter, Esc). Delete on a member asks first, in a
  floating panel: "Delete this member and its connections?" with Cancelar and Excluir (Enter excludes, Esc
  cancels); then the member and its connections go, with "Member deleted · Undo" for 8 s. A typed connection is solid, with its
  arrow and its verb (and label) at the middle. The blue ring means selection only; no connection is dashed. The panels that ask (a type, a target, a connection
  type) open beside their point, below it, or above it when the point is low on the wall, so they stay on screen.
- **Linha:** straight, 1.5 px, `connector` colour, drawn from one of the four handles of a selected note to
  another note. It starts and ends at the notes' edges. Click selects it, Delete removes it. Two notes
  have at most one line.
- **Kanban (taskboard):** as Linear's board (canvas V3, section 8). The statuses are the columns, in the
  order of their categories (Backlog, Unstarted, Started, Completed, Canceled); Canceled shows only while it
  holds tasks. A new kanban has Backlog, Todo, In Progress, Done and Canceled. Columns are 300 px, flat on
  the page, with the status's mark (dashed, empty, half, done, crossed out), its name, the count and a faint +
  that darkens on hover. A task is a compact white card, 8 px radius: its key (`LOJ-14`) and who has it (a
  round avatar for you, a rounded square for an agent, a dashed ring for nobody), the title in two lines
  at most, then its priority (bars, or a warning for Urgent; none for No priority) and, with an agent,
  where its run stands: Queued, Working (spinning), Needs you (orange), Ready for review (green) or Run
  failed (red). Dragging a task (with the pointer, not the browser's drag and drop, which the app's WebView
  keeps for files) starts after 4 px, so a click still opens it; a 2 px line shows where it lands, before
  or after the task under the pointer by its half; letting go outside a column, where it was, or Esc
  writes nothing. "New task" or C opens the composer at the top of the first backlog status, a column's +
  in that status: a title and an optional description; Enter creates, Shift+Enter creates and opens the
  next, Esc cancels, leaving it creates what was written.
  - **List (⌘B):** the same tasks as 38 px rows (priority, key, status, title, run, created date,
    assignee) under the heads of their groups. Display (a popover) switches Board and List, groups the
    list by status, assignee or priority, and orders by manual order, priority or last updated; its last
    row opens the statuses.
  - **Keys:** J and K move the cursor down and up, H and L to the next column; Enter or O opens the task,
    Esc closes it; S, P and A open the status, priority and assignee menus of the task under the cursor
    (or the open one), I takes it; C writes one, F filters by key or title, ⌘⌫ deletes, ⌘B switches the
    view. A menu is Linear's: a filter on top, the choices with their digits, ↑↓ and Enter, Esc.
  - **Task page:** in the content area, right of the menu (or from the window's edge when it is hidden)
    and under the top bar, up to 1040 px wide, with the board dimmed behind it; it and the task menus are
    drawn in a layer of the app over the menu and the top bar (never inside the board's own layer, which
    they would cover) and under the notice at the bottom, ⌘K and the panels.
    The board and the key on top with "Copy task address",
    the note it came from, Delete and Close; the title (22 px) and the description, drawn as Markdown like
    a note (a click shows its source); with an agent, its thread under them (the brief, the answers, a
    reply box that wakes it). On the right the properties: Status, Priority and Assignee (each opens its
    menu), the created date and the lifetime: days alive (frozen when the task closes) and days in its
    status. The lifetime shows only here. Under the thread, Comments, as Linear's: oldest first, each with
    its author's avatar and name, when, "edited" and its Markdown; Edit on the person's own, Delete on any
    (with Undo); at the end "Leave a comment…", sent with ⌘Enter or Comment. An agent's comment shows with
    its name when the board changes.
  - **Agents:** giving a task to an agent holds it for 8 s with "{key} goes to {agent}'s mailbox", Undo
    and "Send now"; then it goes to the agent's mailbox as a thread of its own. Giving it to you, or to
    nobody, is at once.
  - **Statuses:** a dialog by category: rename in place, move up or down inside the category, delete (its
    tasks go to the next status of the category, 8 s Undo), + adds one to a category (not to Canceled, which
    has one); every category keeps one status. The key prefix is edited here too.
- **⌘K:** a 640 px translucent panel. When empty: the four boards and notes touched last
  (a board when opened, a note when you write it; an agent's writing does not count) and three commands (Novo quadro, Nova nota
  neste quadro, Configurações); `>` lists every command. Otherwise groups On this board, Boards, Notes and
  Tasks, three results each; a task reads as its key and title and says its status. A row shows where the result lives and its kind at the right; a note whose
  match is further down shows that line. The search reads the Markdown source; a row shows the words
  without marks and without the source of diagrams and equations.
- **Inbox and mailboxes (V3, lean):** under the top bar, a 392 px white list pane and the thread on the right.
  Inbox has the tabs "Needs you" (with its count) and "All", which groups by Today, Yesterday and the date; a
  mailbox ("#name" in the bar, "{agent} · idle" or "running", "New thread" and the settings gear) has "Open"
  and "All". A row shows only who wrote last (with "· #mailbox" in Inbox), the time, the subject and a one-line
  preview; an orange dot marks one that needs you, the open one is `#F4F4F1`. A thread needs you while it is open
  and the last message is not yours. The thread: Forward (F) and Mark as resolved / Reopen (R) on top, the
  subject at 22 px with its mailbox tag, a folded "Forwarded from #x" when it carries another thread, the
  messages (32 px letter avatar, who, "#mailbox · to you", the time, the body as Markdown) and the reply box
  (⌘↵ sends). Forward opens inline in place of the reply box: "Forward to" another mailbox, a note, "The
  thread and its messages go along.", Send and Discard (Esc). No archive, snooze or links list.
- **Agent settings (4.2):** in the thread pane: Cancel and Save (Create for a new agent), the status with "New
  session" (the next message starts a fresh `claude` session), Name, Mailbox (the # is added for you),
  Repositories (one folder a line; it runs in the first), Model (empty uses the command's default),
  Instructions (sent once, when the session starts), Message template (Minijinja: subject, messages, note,
  mailbox, repos, project), Advanced (the command) and "Remove agent" with the 8 s Undo.
- **Projects (5.1):** the 392 px list (name, "3 repos · 2 agents · 5 linked items") and "New project" in the bar;
  on the right the name and description, Rename and "Archive project" (8 s Undo), then three sections of cards
  with Unlink: REPOSITORIES (a folder by its path, named by its last part), AGENTS AND CHANNELS (opens the
  mailbox) and LINKED ITEMS (whiteboards and kanbans, opens the board). Each card says "also in X" when another
  project links it too. "Link …" opens an inline box: a folder path, or a pick from what is not linked yet.
  Nothing lives inside a project, so archiving one touches nothing it links. No Documents.
- **Configurações (⌘,):** Dados (where the file is, export) and Agentes conectados.
- **Conectar um agente:** the ready command for each MCP client, such as
  `claude mcp add morgan -- morgan mcp`.
