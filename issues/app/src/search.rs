//! Finding an issue by anything written in it, on any board.

use std::sync::Arc;

use morgan_issues_model::{Card, Command, IssueKey, Read, Reply};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, InputEvent, InputState};
use morgan_ui::kit::component::{Sizable, StyledExt, WindowExt};
use morgan_ui::kit::{
    AppContext, Context, Entity, IntoElement, ParentElement, Render, SharedString, Styled,
    Subscription, WeakEntity, Window, div,
};
use morgan_ui::layout::muted;

use crate::dialogs::{Enter, open_form};
use crate::workspace::Screen;
use crate::{Backend, Workspace};

/// The most results listed; typing more narrows them.
const SHOWN: usize = 10;

struct SearchForm {
    workspace: WeakEntity<Workspace>,
    backend: Arc<dyn Backend>,
    input: Entity<InputState>,
    /// What was found for the text in the field; `None` while the field is empty.
    found: Option<Vec<Card>>,
    _subscription: Subscription,
}

pub(crate) fn search(workspace: &Workspace, window: &mut Window, cx: &mut Context<Workspace>) {
    if window.has_active_dialog(cx) {
        return;
    }
    let (owner, backend) = (cx.weak_entity(), Arc::clone(&workspace.backend));
    let input = cx.new(|cx| InputState::new(window, cx).placeholder("Words or a number"));
    let form = cx.new(|cx| SearchForm {
        workspace: owner,
        backend,
        input: input.clone(),
        found: None,
        _subscription: cx.subscribe_in(&input, window, SearchForm::typed),
    });
    open_form(Some("Search"), form, &input, window, cx);
}

impl SearchForm {
    fn typed(
        &mut self,
        _: &Entity<InputState>,
        event: &InputEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            InputEvent::Change => self.look(window, cx),
            InputEvent::PressEnter { .. } => {
                let first = self.found.iter().flatten().next().map(|card| card.key);
                if let Some(key) = first {
                    self.open(key, window, cx);
                }
            }
            InputEvent::Focus | InputEvent::Blur => {}
        }
    }

    fn look(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.input.read(cx).value().to_string();
        if text.trim().is_empty() {
            self.found = None;
            cx.notify();
            return;
        }
        let backend = Arc::clone(&self.backend);
        cx.spawn_in(window, async move |this, cx| {
            let command = Command::Read(Read::Search(text.clone()));
            let reply = cx
                .background_spawn(async move { backend.send(command) })
                .await;
            // The dialog may be closed by now.
            drop(this.update(cx, |this, cx| {
                // An answer to older text is dropped.
                if let Ok(Reply::Issues(cards)) = reply
                    && this.input.read(cx).value() == text.as_str()
                {
                    this.found = Some(cards);
                    cx.notify();
                }
            }));
        })
        .detach();
    }

    fn open(&self, key: IssueKey, window: &mut Window, cx: &mut Context<Self>) {
        window.close_dialog(cx);
        drop(self.workspace.update(cx, |workspace, cx| {
            workspace.open(Screen::Issue(key), window, cx);
        }));
    }

    fn board_name(&self, id: &str, cx: &Context<Self>) -> String {
        let workspace = self.workspace.upgrade();
        let boards = workspace.iter().flat_map(|w| &w.read(cx).data.boards);
        let name = boards
            .filter(|board| board.id == id)
            .map(|board| &board.name);
        let mut name = name;
        name.next().cloned().unwrap_or_else(|| id.to_owned())
    }

    fn result(card: &Card, board: String, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let key = card.key;
        Button::new(SharedString::from(format!("hit-{key}")))
            .ghost()
            .small()
            .w_full()
            .child(
                div()
                    .h_flex()
                    .w_full()
                    .gap_2()
                    .child(muted(key.to_string(), cx))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .child(card.title.clone()),
                    )
                    .child(muted(board, cx)),
            )
            .on_click(cx.listener(move |this, _, window, cx| this.open(key, window, cx)))
    }
}

/// The field itself says Enter was pressed, and the first result opens.
impl Enter for SearchForm {
    fn enter(&mut self, _: &mut Window, _: &mut Context<Self>) {}
}

impl Render for SearchForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let found = self.found.clone();
        let none = found.as_ref().is_some_and(Vec::is_empty);
        let results: Vec<_> = found
            .iter()
            .flatten()
            .take(SHOWN)
            .map(|card| {
                let board = self.board_name(&card.board, cx);
                Self::result(card, board, cx)
            })
            .collect();
        div()
            .v_flex()
            .pb_4()
            .gap_2()
            .child(Input::new(&self.input))
            .children(none.then(|| muted("No issue has that.", cx)))
            .children(results)
    }
}
