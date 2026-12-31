//! Finding an issue by anything written in it, on any board, and a whiteboard or an automation by
//! its name.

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
use crate::search_named::{Named, a_few, named, named_result};
use crate::workspace::Screen;
use crate::{Backend, Workspace};

/// The most results listed; typing more narrows them.
const SHOWN: usize = 10;
/// The most of each kind that is found by name, listed first.
const NAMED: usize = 3;

/// What was found: the issue asked for by its key or number, what has the name, and the rest.
#[derive(Clone, Default)]
struct Found {
    exact: Option<Card>,
    names: Vec<Named>,
    cards: Vec<Card>,
}

impl Found {
    fn new(asked: &str, names: Vec<Named>, mut cards: Vec<Card>) -> Self {
        let asked = asked.trim();
        let place = cards.iter().position(|card| {
            let key = card.key.to_string();
            let number = key.rsplit('-').next();
            key.eq_ignore_ascii_case(asked) || number == Some(asked)
        });
        Self {
            exact: place.map(|place| cards.remove(place)),
            names: a_few(names, NAMED),
            cards,
        }
    }
}

struct SearchForm {
    workspace: WeakEntity<Workspace>,
    backend: Arc<dyn Backend>,
    input: Entity<InputState>,
    /// What was found for the text in the field; `None` while the field is empty.
    found: Option<Found>,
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
                let Some(found) = &self.found else {
                    return;
                };
                if let Some(key) = found.exact.as_ref().map(|card| card.key) {
                    self.open(key, window, cx);
                } else if let Some(one) = found.names.first().cloned() {
                    self.open_named(one, window, cx);
                } else if let Some(key) = found.cards.first().map(|card| card.key) {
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
            let wanted = text.clone();
            let (names, reply) = cx
                .background_spawn(async move { (named(&*backend, &wanted), backend.send(command)) })
                .await;
            // The dialog may be closed by now.
            drop(this.update(cx, |this, cx| {
                // An answer to older text is dropped.
                if let Ok(Reply::Issues(cards)) = reply
                    && this.input.read(cx).value() == text.as_str()
                {
                    this.found = Some(Found::new(&text, names, cards));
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

    fn open_named(&self, one: Named, window: &mut Window, cx: &mut Context<Self>) {
        window.close_dialog(cx);
        drop(self.workspace.update(cx, |workspace, cx| {
            if one.screen == Screen::Whiteboard {
                workspace.open_whiteboard(one.id, window, cx);
            } else {
                workspace.open_automation(one.id, window, cx);
            }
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
        let Found {
            exact,
            names,
            cards,
        } = self.found.clone().unwrap_or_default();
        let none = self.found.is_some() && exact.is_none() && names.is_empty() && cards.is_empty();
        let exact = exact.map(|card| {
            let board = self.board_name(&card.board, cx);
            Self::result(&card, board, cx)
        });
        let names: Vec<_> = names
            .into_iter()
            .map(|one| {
                named_result(&one, cx).on_click(cx.listener(move |this, _, window, cx| {
                    this.open_named(one.clone(), window, cx);
                }))
            })
            .collect();
        let shown = SHOWN.saturating_sub(names.len() + usize::from(exact.is_some()));
        let results: Vec<_> = cards
            .iter()
            .take(shown)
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
            .children(none.then(|| muted("Nothing has that.", cx)))
            .children(exact)
            .children(names)
            .children(results)
    }
}
