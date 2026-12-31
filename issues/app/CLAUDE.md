# morgan-issues-app

The window. It draws and sends commands; it holds no rules. Colours and fonts come from the theme
(`cx.theme()`); a test refuses colour values here.

## How it moves

- `Workspace` (`workspace.rs`) is the window's state. Every second, and after each write, it reads
  everything the screen shows (`data.rs`) and hands it to the pages (`applying.rs`).
- A page is an entity with its own typing state. It never writes: it emits a `Write` or a
  `WorkspaceOp`, `wiring.rs` subscribes, and `writing.rs` or `operate.rs` sends it to the `Backend`.
- What a person typed is saved on leaving its field and on leaving its page.
- How the window was left (layout, filter, page, folds, frame) comes back on the next run: a new
  choice of view goes in `remembered.rs`.

## Where things are

- Frame: `shell.rs` (picks the page), `sidebar.rs`, `topbar.rs`, `chrome.rs`, `more_menu.rs`,
  `history.rs` (back and forward), `search.rs` (which reads by itself) with `search_named.rs`.
- Board: `board.rs`, `list.rs`, `cards.rs`, `column_fold.rs`, `column_rules.rs`, `filter.rs`,
  `filter_bar.rs`, `empty_board.rs` with `sea.rs`.
- Issue: `issue.rs` (state), `issue_render.rs`, `issue_side.rs`, `activity.rs`, `subtasks.rs`,
  `relations_section.rs`, `issue_workspaces.rs`.
- Settings of a board: `settings.rs` and `column_editor.rs`; of a project: `project_page.rs` and
  `project_code.rs`; of the app: `preferences.rs`.
- Whiteboards: `whiteboards_page.rs` (the list), `whiteboard_page.rs` (the open one's state), drawn
  by `whiteboard_canvas.rs`, `whiteboard_item.rs`, `whiteboard_paint.rs` and `whiteboard_bars.rs`;
  `whiteboard_removal.rs` deletes with an Undo,
  `whiteboard_gesture.rs` is the pointer (holding what `whiteboard_held.rs` says), `whiteboard_zoom.rs` how near it is seen, `whiteboard_text.rs` the typing (`whiteboard_refused.rs` when a text is not kept), `whiteboard_geometry.rs`
  the arithmetic, `whiteboard_dialogs.rs` and `whiteboard_crumbs.rs` the owner's commands. The page
  shows a change at once and the next read confirms it.
- Automations: `automations_page.rs` (the list), `automation_page.rs` (the open one, laid out as an
  issue), `automation_runs.rs`, `automation_switch.rs`, `automation_words.rs`, `automation_data.rs` and
  `automation_commands.rs`; `automation_side.rs` is what starts it and what it can change,
  `automation_losses.rs` asks before its file or comments are lost; building one:
  `automation_builder.rs` (the steps), `automation_step_form.rs` with `automation_step_choices.rs` and
  `automation_step_draft.rs`, `automation_trigger_form.rs`, `automation_edit.rs`,
  `automation_saving.rs` and `automation_preview.rs`; `run_question.rs` is a waiting run's question, there and on its issue.
- `closing.rs` writes what is being typed on a whiteboard before the window closes or the app quits.
  A window closes only through `morgan_ui::before_close` and `close_window`, never `remove_window`.
- A card and a row say when the owner's answer is waited for, by a run or by an agent's question
  (`cards.rs`).
- Dialogs: `dialogs.rs` (`open_form`, `one_field` and `submit` build most of them), `delete_dialog.rs`,
  `relation_dialog.rs`; `dialog_footer.rs` is the bottom of one.

To add a page: a variant of `Screen` in `workspace.rs`, what it reads in `data.rs`, and its drawing in
`shell.rs`. The compiler points at the other matches.

## Decided about the look

- English, no keyboard hints. No top bar: controls sit in the sidebar and rarer actions in "⋯".
- One primary button per screen or dialog, from `morgan_ui::button`. Colour only where it means
  something. Creating asks for the minimum; the rest is edited where the thing lives.
- Little text: an explanation waits in a tooltip instead of a sublabel, words are not joined with
  "·", a count shows only where what it counts is out of sight, and a button names its action.
- Few borders, never one inside another. Room sets parts of a page apart, not lines.
- Drawn larger than the canvas. Every board column has the same width, folded ones too, and the
  board scrolls sideways. The side of an issue is plain rows, without boxes.
- A confirmation of something that cannot be undone waits a moment before it can be pressed
  (`morgan_ui::cooldown`). Nothing that can be undone waits.
- `tools/judge/BRIEFING.md` lists what "polished" means and what must not be undone.

## Working here

- Read both `gpui-kit` skills first, and `shared/ui/CLAUDE.md` for its components and GPUI traps.
- A view is one file. A UI change comes with a test that clicks and types as a person does, and a
  `make screenshot` you looked at.
- Tests are one binary, `issues/app/tests/ui/main.rs`, over the real rules and a database in memory.
  Give elements a test can find an `.id(..)` and `.test_support()`.
