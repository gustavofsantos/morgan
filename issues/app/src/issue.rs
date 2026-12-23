//! The state of one issue's page: what is being typed, and the writes it asks for.

use morgan_issues_model::{
    BoardSummary, BoardView, IssueKey, IssuePatch, IssueView, NewComment, ProjectSummary,
    Workspace as Checkout, WorkspaceOp, Write,
};
use morgan_ui::field::{Field, area, composer, line};
use morgan_ui::kit::component::input::{InputEvent, InputState, TextareaState};
use morgan_ui::kit::{AppContext, Context, Entity, EventEmitter, Subscription, Window};

use crate::data::Data;

pub(crate) struct IssuePage {
    pub(crate) issue: Option<IssueView>,
    pub(crate) board: Option<BoardView>,
    pub(crate) projects: Vec<ProjectSummary>,
    pub(crate) boards: Vec<BoardSummary>,
    /// Those of the open issue.
    pub(crate) workspaces: Vec<Checkout>,
    pub(crate) title: Field<InputState>,
    pub(crate) description: Field<TextareaState>,
    pub(crate) comment: Field<TextareaState>,
    pub(crate) editing: bool,
    /// Whether some type of relation makes subtasks.
    pub(crate) can_nest: bool,
    /// The title of the subtask being added.
    pub(crate) part: NewSubtask,
    pub(crate) folded: Folded,
    /// What of the activity is listed.
    pub(crate) shown: Shown,
    pub(crate) properties_hidden: bool,
    _subscriptions: [Subscription; 3],
}

impl EventEmitter<Write> for IssuePage {}
impl EventEmitter<WorkspaceOp> for IssuePage {}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum Shown {
    #[default]
    Comments,
    History,
    All,
}

/// The field a subtask is typed in, and whether it shows.
pub(crate) struct NewSubtask {
    pub(crate) title: Entity<InputState>,
    pub(crate) open: bool,
}

/// The sections kept closed, whatever issue is open.
#[derive(Clone, Copy, Default)]
pub(crate) struct Folded {
    pub(crate) subtasks: bool,
    pub(crate) relations: bool,
    pub(crate) activity: bool,
}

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
        let comment = composer("Add a comment…", window, cx);
        let part = cx.new(|cx| InputState::new(window, cx).placeholder("Subtask title"));
        let added = cx.subscribe_in(&part, window, |this, _, event, window, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) {
                this.add_part(window, cx);
            }
        });
        let subscriptions = [
            title.on_commit(window, cx, |this, _, cx| this.save(cx)),
            description.on_commit(window, cx, |this, _, cx| {
                this.finish_description(cx);
            }),
            added,
        ];
        Self {
            issue: None,
            board: None,
            projects: Vec::new(),
            boards: Vec::new(),
            workspaces: Vec::new(),
            title,
            description,
            comment,
            editing: false,
            can_nest: false,
            part: NewSubtask {
                title: part,
                open: false,
            },
            folded: Folded::default(),
            shown: Shown::default(),
            properties_hidden: false,
            _subscriptions: subscriptions,
        }
    }

    pub(crate) fn toggle_properties(&mut self, cx: &mut Context<Self>) {
        self.properties_hidden = !self.properties_hidden;
        cx.notify();
    }

    pub(crate) fn key(&self) -> Option<IssueKey> {
        self.issue.as_ref().map(|issue| issue.key)
    }

    /// Takes what was read about the open issue; does nothing when none was.
    pub(crate) fn load(&mut self, data: &Data, window: &mut Window, cx: &mut Context<Self>) {
        let Some(issue) = data.issue.clone() else {
            return;
        };
        if self.key() == Some(issue.key) {
            self.title.load(&issue.title, window, cx);
            self.description.load(&issue.description, window, cx);
        } else {
            self.title.reset(&issue.title, window, cx);
            self.description.reset(&issue.description, window, cx);
            self.comment.reset("", window, cx);
            self.editing = false;
            self.part.open = false;
        }
        self.issue = Some(issue);
        self.can_nest = data.relation_types.iter().any(|kind| kind.nests);
        self.board.clone_from(&data.board);
        self.projects.clone_from(&data.projects);
        self.boards.clone_from(&data.boards);
        self.workspaces = data
            .workspaces
            .iter()
            .filter(|checkout| checkout.issue == self.key())
            .cloned()
            .collect();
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
            project: None,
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
