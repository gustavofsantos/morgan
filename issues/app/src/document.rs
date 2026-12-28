//! The state of one document's page: what is being typed, and the writes it asks for.

use std::time::Duration;

use morgan_issues_model::{
    Card, DocumentId, DocumentView, DocumentWrite, IssueKey, ProjectSummary, Write,
};
use morgan_ui::field::{Field, line};
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::{AppContext, Context, Entity, EventEmitter, Subscription, Task, Window};
use morgan_ui::manuscript::{Manuscript, ManuscriptEvent, Passage};

use crate::data::Data;
use crate::document_assist::title_of;

/// How long the typing rests before the text is saved.
const REST: Duration = Duration::from_millis(800);

pub(crate) struct DocumentPage {
    pub(crate) view: Option<DocumentView>,
    pub(crate) projects: Vec<ProjectSummary>,
    /// Every issue, to be mentioned.
    pub(crate) everything: Vec<Card>,
    pub(crate) title: Field<InputState>,
    pub(crate) body: Entity<Manuscript>,
    /// The row of the mention list that Enter takes.
    pub(crate) picked: usize,
    /// The board a new issue goes to.
    pub(crate) board: Option<String>,
    /// The text sent with a passage, until it comes back with the issue's key.
    awaited: Option<String>,
    autosave: Option<Task<()>>,
    _subscriptions: [Subscription; 3],
}

impl EventEmitter<Write> for DocumentPage {}
impl EventEmitter<OpenIssue> for DocumentPage {}

/// The page asks for an issue to be shown.
pub(crate) struct OpenIssue(pub(crate) IssueKey);

impl DocumentPage {
    pub(crate) fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let title = line("Title", window, cx);
        let body = cx.new(|cx| Manuscript::new(window, cx));
        let subscriptions = [
            title.on_commit(window, cx, |this, _, cx| this.save(cx)),
            cx.subscribe_in(&body, window, |this, _, event, window, cx| {
                this.told(event, window, cx);
            }),
            cx.observe(&body, |_, _, cx| cx.notify()),
        ];
        Self {
            view: None,
            projects: Vec::new(),
            everything: Vec::new(),
            title,
            body,
            picked: 0,
            board: None,
            awaited: None,
            autosave: None,
            _subscriptions: subscriptions,
        }
    }

    fn told(&mut self, event: &ManuscriptEvent, window: &mut Window, cx: &mut Context<Self>) {
        match event {
            ManuscriptEvent::Typed => {
                self.picked = 0;
                self.save_soon(window, cx);
            }
            ManuscriptEvent::Left => self.save(cx),
            ManuscriptEvent::Followed(link) => match link.parse::<IssueKey>() {
                Ok(key) => cx.emit(OpenIssue(key)),
                Err(_) => cx.open_url(link),
            },
        }
        // What is offered beside the caret follows it.
        cx.notify();
    }

    pub(crate) fn id(&self) -> Option<DocumentId> {
        self.view.as_ref().map(|view| view.document.id)
    }

    /// Takes what was read about the open document. What is being typed is the typist's.
    pub(crate) fn load(&mut self, data: &Data, window: &mut Window, cx: &mut Context<Self>) {
        let Some(view) = data.document.clone() else {
            return;
        };
        let document = &view.document;
        if self.id() == Some(document.id) {
            self.title.load(&document.title, window, cx);
            let answered = self
                .awaited
                .as_ref()
                .is_some_and(|sent| sent.trim() != document.body);
            if answered {
                self.awaited = None;
                self.body
                    .update(cx, |body, cx| body.reset(&document.body, window, cx));
            } else {
                self.body
                    .update(cx, |body, cx| body.load(&document.body, window, cx));
            }
        } else {
            self.title.reset(&document.title, window, cx);
            self.awaited = None;
            self.body.update(cx, |body, cx| {
                body.reset(&document.body, window, cx);
                if document.body.is_empty() {
                    body.focus(window, cx);
                }
            });
        }
        self.view = Some(view);
        self.projects.clone_from(&data.projects);
        self.everything.clone_from(&data.everything);
        self.board = data.board.as_ref().map(|board| board.id.clone());
        cx.notify();
    }

    fn save_soon(&mut self, window: &Window, cx: &mut Context<Self>) {
        self.autosave = Some(cx.spawn_in(window, async move |this, cx| {
            cx.background_executor().timer(REST).await;
            // The page can be gone before the typing rests.
            drop(this.update(cx, Self::save));
        }));
    }

    /// Saves what was typed and not yet saved.
    pub(crate) fn save(&mut self, cx: &mut Context<Self>) {
        let Some(document) = self.id() else {
            return;
        };
        let title = self.title.take(cx);
        let body = self.body.update(cx, |body, cx| body.take(cx));
        if title.is_some() || body.is_some() {
            cx.emit(Write::Document(DocumentWrite::Edit {
                document,
                title,
                body,
                projects: None,
            }));
        }
    }

    /// Associates the document with the project, or ends that.
    pub(crate) fn toggle_project(&mut self, project: &str, cx: &mut Context<Self>) {
        let Some(view) = &mut self.view else {
            return;
        };
        let projects = &mut view.document.projects;
        match projects.iter().position(|id| id == project) {
            Some(index) => drop(projects.remove(index)),
            None => projects.push(project.to_owned()),
        }
        cx.emit(Write::Document(DocumentWrite::Edit {
            document: view.document.id,
            title: None,
            body: None,
            projects: Some(projects.clone()),
        }));
        cx.notify();
    }

    /// Files an issue for a passage of the text.
    pub(crate) fn file_passage(&mut self, passage: &Passage, cx: &mut Context<Self>) {
        let Some(document) = self.id() else {
            return;
        };
        let split = self
            .body
            .update(cx, |body, cx| body.split_after(passage, cx));
        let Some((body, at)) = split else {
            return;
        };
        // Stored by the same write that files the issue: saving it apart would undo the key.
        self.body.update(cx, |body, cx| drop(body.take(cx)));
        self.autosave = None;
        self.awaited = Some(body.clone());
        cx.emit(Write::Document(DocumentWrite::IssueFromPassage {
            document,
            board: self.board.clone(),
            title: title_of(&passage.text),
            body,
            at,
        }));
        cx.notify();
    }
}
