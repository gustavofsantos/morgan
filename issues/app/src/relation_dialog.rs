//! Tying an issue to another: say how, then pick which.

use morgan_issues_model::{Card, IssueKey, RelationType, Write};
use morgan_ui::button::quiet;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, InputEvent, InputState};
use morgan_ui::kit::component::{Selectable, Sizable, StyledExt, WindowExt};
use morgan_ui::kit::{
    AnyElement, AppContext, Context, Entity, InteractiveElement, IntoElement, ParentElement,
    Render, SharedString, StatefulInteractiveElement, Styled, Subscription, WeakEntity, Window,
    div, px, rems,
};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::column_mark::mark_icon;
use crate::dialogs::send;
use crate::relation_types::TypeEditor;

/// The matches listed at first, and added by "Show more"; typing narrows them.
const SHOWN: usize = 6;

struct RelationForm {
    workspace: WeakEntity<Workspace>,
    issue: IssueKey,
    /// The word picked; the first type's until one is.
    word: Option<String>,
    find: Entity<InputState>,
    types: Entity<TypeEditor>,
    editing_types: bool,
    shown: usize,
    _subscriptions: [Subscription; 2],
}

pub(crate) fn add_relation(
    workspace: &Workspace,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let Some(issue) = workspace.data.issue.as_ref().map(|issue| issue.key) else {
        return;
    };
    let owner = cx.entity();
    let find = cx.new(|cx| InputState::new(window, cx).placeholder("Find by title or number"));
    let types = cx.new(|cx| TypeEditor::new(owner.downgrade(), window, cx));
    let form = cx.new(|cx| RelationForm {
        workspace: owner.downgrade(),
        issue,
        word: None,
        find: find.clone(),
        types,
        editing_types: false,
        shown: SHOWN,
        _subscriptions: [
            cx.observe(&owner, |_, _, cx| cx.notify()),
            cx.subscribe(&find, |_, _, _: &InputEvent, cx| cx.notify()),
        ],
    });
    let title = format!("Add relation to {issue}");
    window.open_dialog(cx, move |dialog, _, _| {
        let dialog = dialog.on_ok(|_, _, _| false);
        dialog.title(title.clone()).w(px(560.)).child(form.clone())
    });
    find.update(cx, |find, cx| find.focus(window, cx));
}

impl Render for RelationForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(workspace) = self.workspace.upgrade() else {
            return div();
        };
        let data = &workspace.read(cx).data;
        let (kinds, cards) = (data.relation_types.clone(), data.everything.clone());
        let words = self.render_words(&kinds, cx);
        let form = div()
            .v_flex()
            .gap_3()
            .pb_1()
            .child(muted("This issue…", cx))
            .child(words);
        if self.editing_types {
            return form.child(self.types.clone());
        }
        form.child(Input::new(&self.find))
            .child(self.render_matches(&kinds, &cards, cx))
    }
}

impl RelationForm {
    fn chosen(&self, kinds: &[RelationType]) -> Option<String> {
        self.word
            .clone()
            .or_else(|| kinds.first().map(|kind| kind.id.clone()))
    }

    fn render_words(&self, kinds: &[RelationType], cx: &mut Context<Self>) -> AnyElement {
        let chosen = self.chosen(kinds);
        let words = kinds.iter().flat_map(|kind| {
            let inverse = (kind.id != kind.inverse_id)
                .then(|| (kind.inverse_id.clone(), kind.inverse.clone()));
            std::iter::once((kind.id.clone(), kind.name.clone())).chain(inverse)
        });
        let buttons: Vec<_> = words
            .map(|(word, name)| {
                let on = !self.editing_types && chosen.as_ref() == Some(&word);
                let button = Button::new(SharedString::from(format!("tie-{word}"))).small();
                let button = if on {
                    button.info()
                } else {
                    button.secondary()
                };
                button
                    .label(name)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.word = Some(word.clone());
                        this.editing_types = false;
                        cx.notify();
                    }))
            })
            .collect();
        div()
            .h_flex()
            .flex_wrap()
            .gap_2()
            .children(buttons)
            .child(
                Button::new("edit-types")
                    .outline()
                    .border_dashed()
                    .small()
                    .selected(self.editing_types)
                    .label("New type…")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.editing_types = !this.editing_types;
                        cx.notify();
                    })),
            )
            .into_any_element()
    }

    fn render_matches(
        &self,
        kinds: &[RelationType],
        cards: &[Card],
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let Some(word) = self.chosen(kinds) else {
            return muted("There is no type of relation. Add one in New type….", cx)
                .into_any_element();
        };
        let wanted = self.find.read(cx).value().to_lowercase();
        let issue = self.issue;
        let matches: Vec<&Card> = cards
            .iter()
            .filter(|card| card.key != issue)
            .filter(|card| {
                let text = format!("{} {}", card.key, card.title).to_lowercase();
                text.contains(wanted.trim())
            })
            .collect();
        let more = (matches.len() > self.shown).then(|| {
            quiet("more-matches", cx)
                .label("Show more")
                .on_click(cx.listener(|this, _, _, cx| {
                    this.shown += SHOWN;
                    cx.notify();
                }))
        });
        let rows: Vec<_> = matches
            .into_iter()
            .take(self.shown)
            .map(|card| {
                let (other, word) = (card.key, word.clone());
                Button::new(SharedString::from(format!("found-{other}")))
                    .ghost()
                    .small()
                    .accessibility_label(format!("{other} {}", card.title))
                    .child(
                        div()
                            .h_flex()
                            .gap_3()
                            .items_center()
                            .child(mark_icon(card.mark))
                            .child(div().w_16().child(muted(other.to_string(), cx)))
                            .child(card.title.clone()),
                    )
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.tie(word.clone(), other, window, cx);
                    }))
            })
            .collect();
        div()
            .id("matches")
            .v_flex()
            .items_start()
            .max_h(rems(20.))
            .overflow_y_scroll()
            .children(rows)
            .children(more)
            .into_any_element()
    }

    fn tie(&self, word: String, other: IssueKey, window: &mut Window, cx: &mut Context<Self>) {
        window.close_dialog(cx);
        let write = Write::Relate {
            issue: self.issue,
            relation: word,
            other,
        };
        send(&self.workspace, write, window, cx);
    }
}
