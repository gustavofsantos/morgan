//! The types of relation the owner keeps: add one, or remove one with its relations.

use morgan_issues_model::{RelationType, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, AppContext, Context, Entity, IntoElement, ParentElement, Render, SharedString,
    Styled, Subscription, WeakEntity, Window, div,
};
use morgan_ui::layout::muted;

use crate::Workspace;

pub(crate) struct TypeEditor {
    workspace: WeakEntity<Workspace>,
    name: Entity<InputState>,
    inverse: Entity<InputState>,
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
        self.send(Write::AddRelationType { name, inverse }, window, cx);
    }

    fn send(&self, write: Write, window: &mut Window, cx: &mut Context<Self>) {
        drop(
            self.workspace
                .update(cx, |workspace, cx| workspace.write(write, window, cx)),
        );
    }

    fn row(kind: &RelationType, cx: &mut Context<Self>) -> AnyElement {
        let id = kind.id.clone();
        let words = if kind.id == kind.inverse_id {
            kind.name.clone()
        } else {
            format!("{} / {}", kind.name, kind.inverse)
        };
        div()
            .h_flex()
            .justify_between()
            .child(words)
            .child(
                Button::new(SharedString::from(format!("remove-type-{id}")))
                    .ghost()
                    .small()
                    .label("Remove type and its relations")
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.send(Write::RemoveRelationType(id.clone()), window, cx);
                    })),
            )
            .into_any_element()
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
                div().h_flex().justify_end().child(
                    Button::new("add-type")
                        .label("Add type")
                        .on_click(cx.listener(|this, _, window, cx| this.add(window, cx))),
                ),
            )
    }
}
