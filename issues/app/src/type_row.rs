//! One type of relation: its two names, typed where they are read.

use morgan_issues_model::{RelationType, Write};
use morgan_ui::field::{Field, line};
use morgan_ui::icon;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::component::{ActiveTheme, IconName, Sizable, StyledExt};
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, Render, SharedString, Styled,
    Subscription, TestSupportExt, WeakEntity, Window, div,
};

use crate::Workspace;
use crate::dialogs::send;

pub(crate) struct TypeRow {
    workspace: WeakEntity<Workspace>,
    pub(crate) kind: RelationType,
    name: Field<InputState>,
    inverse: Field<InputState>,
    _subscriptions: [Subscription; 2],
}

impl TypeRow {
    pub(crate) fn new(
        workspace: WeakEntity<Workspace>,
        kind: RelationType,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let mut bound = |text: &str, cx: &mut Context<Self>| {
            let mut field = line("", window, cx);
            field.reset(text, window, cx);
            let subscription = field.on_commit(window, cx, |this, window, cx| {
                this.commit(window, cx);
            });
            (field, subscription)
        };
        let (name, first) = bound(&kind.name, cx);
        let (inverse, second) = bound(&kind.inverse, cx);
        Self {
            workspace,
            kind,
            name,
            inverse,
            _subscriptions: [first, second],
        }
    }

    pub(crate) fn load(&mut self, kind: RelationType, window: &mut Window, cx: &mut Context<Self>) {
        self.name.load(&kind.name, window, cx);
        self.inverse.load(&kind.inverse, window, cx);
        self.kind = kind;
        cx.notify();
    }

    fn commit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let (name, inverse) = (self.name.edited(cx), self.inverse.edited(cx));
        if name.is_none() && inverse.is_none() {
            return;
        }
        // A type that reads the same from both sides has one name, typed in either field.
        let alike = self.kind.id == self.kind.inverse_id;
        let same = name.clone().or_else(|| inverse.clone()).filter(|_| alike);
        let write = Write::RenameRelationType {
            id: self.kind.id.clone(),
            name: same
                .clone()
                .or(name)
                .unwrap_or_else(|| self.kind.name.clone()),
            inverse: same
                .or(inverse)
                .unwrap_or_else(|| self.kind.inverse.clone()),
        };
        send(&self.workspace, write, window, cx);
    }
}

impl Render for TypeRow {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let id = self.kind.id.clone();
        // The type that makes subtasks stays.
        let kept = if self.kind.nests {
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
                    let write = Write::RemoveRelationType(id.clone());
                    send(&this.workspace, write, window, cx);
                }))
                .into_any_element()
        };
        let field = |side: &str, input: &Field<InputState>| {
            div()
                .id(SharedString::from(format!("{side}-{}", self.kind.id)))
                .test_support()
                .flex_1()
                .min_w_0()
                .child(Input::new(input.input()))
        };
        div()
            .h_flex()
            .gap_2()
            .items_center()
            .child(field("type-name", &self.name))
            .child(field("type-inverse", &self.inverse))
            .child(div().w_8().h_flex().justify_center().child(kept))
    }
}
