//! The types of relation the owner keeps: add one, rename one, or remove one with its relations.

use morgan_issues_model::{RelationType, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::component::{ActiveTheme, IconName, Sizable, StyledExt};
use morgan_ui::kit::{
    AppContext, Context, Entity, IntoElement, ParentElement, Render, SharedString, Styled,
    Subscription, WeakEntity, Window, div,
};
use morgan_ui::{icon, layout::muted};

use crate::Workspace;
use crate::dialogs::send;

pub(crate) struct TypeEditor {
    workspace: WeakEntity<Workspace>,
    name: Entity<InputState>,
    inverse: Entity<InputState>,
    /// The type whose names are in the fields, when one is being renamed.
    renaming: Option<String>,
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
            renaming: None,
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
        let write = match self.renaming.take() {
            Some(id) => Write::RenameRelationType { id, name, inverse },
            None => Write::AddRelationType { name, inverse },
        };
        self.send(write, window, cx);
    }

    fn rename(&mut self, kind: &RelationType, window: &mut Window, cx: &mut Context<Self>) {
        self.renaming = Some(kind.id.clone());
        for (input, text) in [(&self.name, &kind.name), (&self.inverse, &kind.inverse)] {
            let text = text.clone();
            input.update(cx, |input, cx| input.set_value(text, window, cx));
        }
        cx.notify();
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
        let renamed = kind.clone();
        let rename = Button::new(SharedString::from(format!("rename-type-{id}")))
            .ghost()
            .small()
            .label("Rename")
            .on_click(cx.listener(move |this, _, window, cx| this.rename(&renamed, window, cx)));
        // The type that makes subtasks stays.
        let kept = if kind.nests {
            icon("lock-simple")
                .small()
                .text_color(cx.theme().muted_foreground)
                .into_any_element()
        } else {
            Button::new(SharedString::from(format!("remove-type-{id}")))
                .ghost()
                .small()
                .icon(IconName::Close)
                .tooltip("Remove this type and its relations")
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.send(Write::RemoveRelationType(id.clone()), window, cx);
                }))
                .into_any_element()
        };
        div()
            .h_flex()
            .gap_1()
            .items_center()
            .child(div().flex_1().min_w_0().truncate().child(words))
            .child(rename)
            .child(div().w_8().h_flex().justify_center().child(kept))
    }
}

impl Render for TypeEditor {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let kinds = self
            .workspace
            .upgrade()
            .map_or_else(Vec::new, |owner| owner.read(cx).data.relation_types.clone());
        let rows: Vec<_> = kinds.iter().map(|kind| Self::row(kind, cx)).collect();
        let (heading, button) = if self.renaming.is_some() {
            ("Rename type", "Save names")
        } else {
            ("New type", "Add type")
        };
        div()
            .v_flex()
            .gap_2()
            .children(rows)
            .child(muted(heading, cx))
            .child(Input::new(&self.name))
            .child(Input::new(&self.inverse))
            .child(
                div().h_flex().justify_end().child(
                    Button::new("add-type")
                        .label(button)
                        .on_click(cx.listener(|this, _, window, cx| this.add(window, cx))),
                ),
            )
    }
}
