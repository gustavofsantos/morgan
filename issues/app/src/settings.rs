//! The state of a board's settings. Every field saves as the person leaves it.

use morgan_issues_model::{BoardPatch, BoardSummary, BoardView, ColumnPatch, ColumnView, Write};
use morgan_ui::field::{Field, line};
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::{Context, EventEmitter, Window};

/// Something being removed that holds issues: they need somewhere to go.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Removing {
    Column,
    Board,
}

pub(crate) struct SettingsPage {
    pub(crate) board: Option<BoardView>,
    pub(crate) boards: Vec<BoardSummary>,
    pub(crate) column: Option<String>,
    pub(crate) removing: Option<Removing>,
    pub(crate) name: Field<InputState>,
    pub(crate) purpose: Field<InputState>,
    pub(crate) create_when: Field<InputState>,
    pub(crate) column_name: Field<InputState>,
    pub(crate) column_purpose: Field<InputState>,
    pub(crate) enter_when: Field<InputState>,
    pub(crate) leave_when: Field<InputState>,
}

impl EventEmitter<Write> for SettingsPage {}
impl EventEmitter<OpenBoard> for SettingsPage {}

/// The page asks to see the board it is about.
pub(crate) struct OpenBoard;

impl SettingsPage {
    pub(crate) fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let page = Self {
            board: None,
            boards: Vec::new(),
            column: None,
            removing: None,
            name: line("Board name", window, cx),
            purpose: line("What goes on this board", window, cx),
            create_when: line("What makes an issue belong here", window, cx),
            column_name: line("Column name", window, cx),
            column_purpose: line("What waits here", window, cx),
            enter_when: line("What has to be true", window, cx),
            leave_when: line("What moves it on", window, cx),
        };
        let board = [&page.name, &page.purpose, &page.create_when];
        let column = [
            &page.column_name,
            &page.column_purpose,
            &page.enter_when,
            &page.leave_when,
        ];
        for field in board {
            field
                .on_commit(window, cx, |this, _, cx| this.save_board(cx))
                .detach();
        }
        for field in column {
            field
                .on_commit(window, cx, |this, _, cx| this.save_column(cx))
                .detach();
        }
        page
    }

    pub(crate) fn selected(&self) -> Option<&ColumnView> {
        let board = self.board.as_ref()?;
        let chosen = self.column.as_ref();
        board
            .columns
            .iter()
            .find(|column| Some(&column.id) == chosen)
    }

    pub(crate) fn load(
        &mut self,
        board: BoardView,
        boards: Vec<BoardSummary>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let same = self.board.as_ref().is_some_and(|old| old.id == board.id);
        if same {
            self.name.load(&board.name, window, cx);
            self.purpose.load(&board.purpose, window, cx);
            self.create_when.load(&board.create_when, window, cx);
        } else {
            self.name.reset(&board.name, window, cx);
            self.purpose.reset(&board.purpose, window, cx);
            self.create_when.reset(&board.create_when, window, cx);
            self.removing = None;
        }
        let kept = same
            && board
                .columns
                .iter()
                .any(|c| Some(&c.id) == self.column.as_ref());
        let first = board.columns.first().map(|column| column.id.clone());
        self.board = Some(board);
        self.boards = boards;
        if kept {
            self.load_column(false, window, cx);
        } else if let Some(first) = first {
            self.select(first, window, cx);
        }
        cx.notify();
    }

    /// Saves what was typed and not yet saved.
    pub(crate) fn save(&mut self, cx: &mut Context<Self>) {
        self.save_board(cx);
        self.save_column(cx);
    }

    /// Turns to another column.
    pub(crate) fn choose(&mut self, column: String, window: &mut Window, cx: &mut Context<Self>) {
        self.save_column(cx);
        self.select(column, window, cx);
    }

    fn select(&mut self, column: String, window: &mut Window, cx: &mut Context<Self>) {
        self.column = Some(column);
        self.removing = None;
        self.load_column(true, window, cx);
        cx.notify();
    }

    fn load_column(&mut self, another: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(column) = self.selected().cloned() else {
            return;
        };
        let fields = [
            (&mut self.column_name, column.name),
            (&mut self.column_purpose, column.purpose),
            (&mut self.enter_when, column.enter_when),
            (&mut self.leave_when, column.leave_when),
        ];
        for (field, value) in fields {
            if another {
                field.reset(&value, window, cx);
            } else {
                field.load(&value, window, cx);
            }
        }
    }

    fn save_board(&mut self, cx: &mut Context<Self>) {
        let Some(board) = self.board.as_ref().map(|board| board.id.clone()) else {
            return;
        };
        let patch = BoardPatch {
            name: self.name.edited(cx),
            purpose: self.purpose.edited(cx),
            create_when: self.create_when.edited(cx),
            intake: None,
            done: None,
        };
        if patch != BoardPatch::default() {
            cx.emit(Write::EditBoard { board, patch });
        }
    }

    fn save_column(&mut self, cx: &mut Context<Self>) {
        let patch = ColumnPatch {
            name: self.column_name.edited(cx),
            purpose: self.column_purpose.edited(cx),
            enter_when: self.enter_when.edited(cx),
            leave_when: self.leave_when.edited(cx),
            ..ColumnPatch::default()
        };
        if patch != ColumnPatch::default() {
            self.change_column(patch, cx);
        }
    }

    /// Changes the selected column.
    pub(crate) fn change_column(&mut self, patch: ColumnPatch, cx: &mut Context<Self>) {
        let (Some(board), Some(column)) = (&self.board, &self.column) else {
            return;
        };
        cx.emit(Write::EditColumn {
            board: board.id.clone(),
            column: column.clone(),
            patch,
        });
    }
}
