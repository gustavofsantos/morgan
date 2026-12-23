//! The types of relation the owner keeps: add one, or remove one with its relations.

use morgan_issues_model::{RelationType, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::checkbox::Checkbox;
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{
    AppContext, Context, Entity, IntoElement, ParentElement, Render, SharedString, Styled,
    Subscription, WeakEntity, Window, div,
};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::dialogs::send;

pub(crate) struct TypeEditor {
    workspace: WeakEntity<Workspace>,
    name: Entity<InputState>,
    inverse: Entity<InputState>,
    /// Whether the new type makes subtasks.
    nests: bool,
    _subscription: Option<Subscription>,
}

impl TypeEditor {
    pub(crate) fn new(
        workspace: WeakEntity<Workspace>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let name = cx.new(|cx| InputState::new(window, cx).placeholder("Led to"));
        let inverse = cx
            .new(|cx| InputState::new(window, cx).placeholder("Other side reads, e.g. Came from"));
        let subscription = workspace
            .upgrade()
            .map(|owner| cx.observe(&owner, |_, _, cx| cx.notify()));
        Self {
            workspace,
            name,
            inverse,
            nests: false,
            _subscription: subscription,
        }
    }

    fn add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let name = self.name.read(cx).value().trim().to_owned();
        if name.is_empty() {
            return;
        }
        let inverse = self.inverse.read(cx).value().to_string();
        for input in [&self.name, &self.inverse] {
            input.update(cx, |input, cx| input.set_value("", window, cx));
        }
        let write = Write::AddRelationType {
            name,
            inverse,
            nests: std::mem::take(&mut self.nests),
        };
        self.send(write, window, cx);
    }

    fn send(&self, write: Write, window: &mut Window, cx: &mut Context<Self>) {
        send(&self.workspace, write, window, cx);
    }

    fn row(kind: &RelationType, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let id = kind.id.clone();
        let words = if kind.id == kind.inverse_id {
            kind.name.clone()
        } else {
            format!("{} / {}", kind.name, kind.inverse)
        };
        div().h_flex().justify_between().child(words).child(
            Button::new(SharedString::from(format!("remove-type-{id}")))
                .ghost()
                .small()
                .label("Remove type and its relations")
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.send(Write::RemoveRelationType(id.clone()), window, cx);
                })),
        )
    }
}

impl Render for TypeEditor {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let kinds = self
            .workspace
            .upgrade()
            .map_or_else(Vec::new, |owner| owner.read(cx).data.relation_types.clone());
        let rows: Vec<_> = kinds.iter().map(|kind| Self::row(kind, cx)).collect();
        div()
            .v_flex()
            .gap_2()
            .children(rows)
            .child(muted("New type", cx))
            .child(Input::new(&self.name))
            .child(Input::new(&self.inverse))
            .child(
                Checkbox::new("type-nests")
                    .label("The first side is a subtask of the other")
                    .checked(self.nests)
                    .on_click(cx.listener(|this, checked: &bool, _, cx| {
                        this.nests = *checked;
                        cx.notify();
                    })),
            )
            .child(
                div().h_flex().justify_end().child(
                    Button::new("add-type")
                        .label("Add type")
                        .on_click(cx.listener(|this, _, window, cx| this.add(window, cx))),
                ),
            )
    }
}
