//! Every document, and the way to start one.

use std::sync::Arc;

use morgan_issues_model::{
    Auth, Command, DocumentId, DocumentSummary, DocumentWrite, Reply, Write,
};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::component::{ActiveTheme, StyledExt, WindowExt};
use morgan_ui::kit::{
    AnyElement, AppContext, Context, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, Window, div,
};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::documents_section::document_line;
use crate::project_mark::tag;
use crate::workspace::Screen;

impl Workspace {
    pub(crate) fn render_documents(&self, cx: &mut Context<Self>) -> AnyElement {
        let rows: Vec<_> = self
            .data
            .documents
            .iter()
            .map(|document| self.document_row(document, cx))
            .collect();
        let empty = rows
            .is_empty()
            .then(|| div().p_4().child(muted("No documents yet.", cx)));
        div()
            .id("documents-list")
            .v_flex()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .px_3()
            .children(rows)
            .children(empty)
            .into_any_element()
    }

    fn document_row(
        &self,
        document: &DocumentSummary,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let id = document.id;
        let projects = document
            .projects
            .iter()
            .filter_map(|project| tag(project, &self.data.projects, cx));
        let content = document_line(&document.title).children(projects);
        let row = Button::new(SharedString::from(format!("document-{}", id.0)))
            .ghost()
            .w_full()
            .h_10()
            .accessibility_label(document.title.clone())
            .child(content)
            .on_click(cx.listener(move |this, _, window, cx| {
                this.open(Screen::Document(id), window, cx);
            }));
        div()
            .border_b_1()
            .border_color(cx.theme().border)
            .child(row)
    }

    /// Creates an empty document and opens it.
    pub(crate) fn new_document(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let backend = Arc::clone(&self.backend);
        let new = Write::Document(DocumentWrite::Create {
            title: "Untitled".to_owned(),
            body: String::new(),
            projects: Vec::new(),
        });
        let command = Command::Write(Auth::Owner, new);
        cx.spawn_in(window, async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.send(command) })
                .await;
            drop(this.update_in(cx, |this, window, cx| {
                let created = match reply {
                    Ok(Reply::Done(id)) => id.parse::<DocumentId>(),
                    Ok(Reply::Failed(failure)) => Err(failure.message),
                    Ok(_) => Err("Unexpected reply".to_owned()),
                    Err(message) => Err(message),
                };
                match created {
                    Ok(id) => this.open(Screen::Document(id), window, cx),
                    Err(message) => window.push_notification(Notification::error(message), cx),
                }
            }));
        })
        .detach();
    }
}
