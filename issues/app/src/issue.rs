//! The state of one issue's page: what is being typed, and the writes it asks for.

use morgan_issues_model::{BoardView, IssueKey, IssuePatch, IssueView, NewComment, Write};
use morgan_ui::field::{Field, area, line};
use morgan_ui::kit::component::input::{InputState, TextareaState};
use morgan_ui::kit::{Context, EventEmitter, Subscription, Window};

pub(crate) struct IssuePage {
    pub(crate) issue: Option<IssueView>,
    pub(crate) board: Option<BoardView>,
    pub(crate) title: Field<InputState>,
    pub(crate) description: Field<TextareaState>,
    pub(crate) comment: Field<TextareaState>,
    pub(crate) editing: bool,
    _subscriptions: [Subscription; 2],
}

impl EventEmitter<Write> for IssuePage {}

/// What the page asks of the window that is not a write.
pub(crate) enum PageRequest {
    Open(IssueKey),
    AddRelation,
}

impl EventEmitter<PageRequest> for IssuePage {}

impl IssuePage {
    pub(crate) fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let title = line("Title", window, cx);
        let description = area("Describe it, in Markdown", window, cx);
        let comment = area("Add a comment…", window, cx);
        let subscriptions = [
            title.on_commit(window, cx, |this, _, cx| this.save(cx)),
            description.on_commit(window, cx, |this, _, cx| {
                this.finish_description(cx);
            }),
        ];
        Self {
            issue: None,
            board: None,
            title,
            description,
            comment,
            editing: false,
            _subscriptions: subscriptions,
        }
    }

    pub(crate) fn key(&self) -> Option<IssueKey> {
        self.issue.as_ref().map(|issue| issue.key)
    }

    pub(crate) fn load(
        &mut self,
        issue: IssueView,
        board: Option<BoardView>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.key() == Some(issue.key) {
            self.title.load(&issue.title, window, cx);
            self.description.load(&issue.description, window, cx);
        } else {
            self.title.reset(&issue.title, window, cx);
            self.description.reset(&issue.description, window, cx);
            self.comment.reset("", window, cx);
            self.editing = false;
        }
        self.issue = Some(issue);
        self.board = board;
        cx.notify();
    }

    /// Saves what was typed and not yet saved. A click that takes no focus leaves no other chance.
    pub(crate) fn save(&mut self, cx: &mut Context<Self>) {
        let Some(issue) = self.key() else {
            return;
        };
        let patch = IssuePatch {
            title: self.title.edited(cx),
            description: self.description.edited(cx),
            priority: None,
        };
        if patch != IssuePatch::default() {
            cx.emit(Write::EditIssue { issue, patch });
        }
    }

    pub(crate) fn finish_description(&mut self, cx: &mut Context<Self>) {
        self.save(cx);
        self.editing = false;
        cx.notify();
    }

    pub(crate) fn send_comment(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(issue) = self.key() else {
            return;
        };
        let Some(body) = self.comment.edited(cx) else {
            return;
        };
        self.comment.reset("", window, cx);
        let comment = NewComment {
            body,
            answers: Vec::new(),
        };
        cx.emit(Write::Comment { issue, comment });
    }
}
