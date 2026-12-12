# Design

The product is drawn in the owner's canvas "Morgan — nova interface" (23 artboards). This file keeps
what the code needs from it: principles, tokens and the rules of each component. If this file and the
code disagree, fix whichever is wrong. `pnpm web` (`mise run web`) runs the real app in a browser with the
in-memory client, so it is the living reference.

UI text is Brazilian Portuguese, as in the canvas.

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
| `bg` | `#FAFAF8` | Wall (board and Home ground) |
| `dot` | `#CFCFCA` | Dot grid, 24 px pitch, 1 px dots, over a fine grain |
| `surface` | `#FFFFFF` | Floating pills, menus, panels |
| `surface-active` | `#F1F1EE` | Pressed buttons, badges |
| `line` | `#EDEDE9` | Inner dividers |
| `border` | `#E4E4E0` | Borders |
| `connector` | `#A1A1A6` | Lines between notes (1.5 px), resize grip |
| `fg` | `#18181B` | Text; primary button fill |
| `fg-body` | `#3F3F46` | Body, icons |
| `fg-muted` | `#52525B` | Meta text |
| `fg-faint` | `#8A8A90` | Placeholders |
| `accent` | `#2F5BEA` | Selection and focus only |
| `accent-strong` | `#1E40AF` | Link hover |
| `warn` | `#9A3412` | "Agente editando" text |
| `warn-dot` | `#C2410C` | Agent working dot |
| `warn-border` | `#F1C9B5` | Agent editing outline |
| `danger` | `#B42318` | Errors |

Note colours (seven, the last used is the default for the next note):

| Name | Fill | Text |
| --- | --- | --- |
| `yellow` | `#FFF0A8` | `fg` |
| `orange` | `#FDD9B5` | `fg` |
| `pink` | `#F4C6EC` | `fg` |
| `purple` | `#DCCFF8` | `fg` |
| `blue` | `#CBE2FA` | `fg` |
| `green` | `#CFEFC4` | `fg` |
| `graphite` | `#2B2B2B` | `#F6F6F4` |

An agent's note is drawn in light blue `#D6E8FB` until a person edits it.

- **Radius:** 12 px on cards, notes and panels; 8 px on controls; pills are fully round.
- **Shadows:** floating elements `0 4px 24px rgba(24,24,27,.07), 0 0 0 1px rgba(24,24,27,.04)`;
  notes `0 2px 8px rgba(24,24,27,.10)`; selected note `0 0 0 2px accent, 0 6px 18px rgba(24,24,27,.14)`.
- **Acrylic:** floating pills and taskboard columns are white at 80% with a backdrop blur.
- **Type:** Inter (400, 500, 600), bundled; JetBrains Mono for zoom and key caps. Note text 14 px / 1.45.
- **Icons:** the canvas's own 16 px line icons (stroke 1.4, `currentColor`), one component each in
  `frontend/app/src/ui/icons.tsx`. Where the canvas has none, draw one in the same style.

## Screens

- **Início:** the board list, most recent first, with a real thumbnail, "+ Novo quadro" and ⌘K. Removing a
  board shows "Quadro removido · Desfazer" for 8 s. An orange dot marks a board an agent is writing to.
- **Quadro (whiteboard):** full screen wall. Floating: title with a menu (top left), actions corner
  (⌘K, zoom, "+ Nota", top right), collapsible side menu with the boards. The title menu has
  "Copiar endereço".
- **Nota:** double-click on the empty wall creates one where you clicked; "+ Nota" creates one in the
  middle of the visible area without covering another. It opens in edit mode with the colour bar above.
  Width 260 px; it grows with its text up to 320 px high, then scrolls; dragging the corner resizes
  freely. Esc or clicking outside ends editing; an empty note disappears. Enter adds a line break.
- **Linha:** straight, 1.5 px, `connector` colour, drawn from a note's edge to another note.
- **Taskboard:** columns Talvez, Fazendo, Feito and Depois (renamable, Depois folds), cards are notes.
  Enter saves a card, Shift+Enter breaks the line, Esc cancels; the first line is the title.
- **⌘K:** recents and three commands when empty; groups Quadros, Notas and Cartões, three results each.
- **Configurações (⌘,):** Dados (where the file is, export) and Agentes conectados.
- **Conectar um agente:** the ready command for each MCP client, such as
  `claude mcp add morgan -- morgan mcp`.
