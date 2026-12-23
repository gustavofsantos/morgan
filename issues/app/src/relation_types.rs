//! The types of relation the owner keeps: a row to rename or remove each, and one to add.

use morgan_issues_model::{RelationType, Write};
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{
    AppContext, Context, Entity, IntoElement, ParentElement, Render, Styled, Subscription,
    WeakEntity, Window, div,
};

use crate::Workspace;
use crate::dialogs::send;
use crate::type_row::TypeRow;

pub(crate) struct TypeEditor {
    workspace: WeakEntity<Workspace>,
    rows: Vec<Entity<TypeRow>>,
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
        let subscription = workspace.upgrade().map(|owner| {
            cx.observe_in(&owner, window, |this, _, window, cx| this.sync(window, cx))
        });
        // The window that opens this is still being changed, so the types are read after.
        cx.defer_in(window, Self::sync);
        Self {
            workspace,
            rows: Vec::new(),
            name,
            inverse,
            _subscription: subscription,
        }
    }

    fn sync(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(owner) = self.workspace.upgrade() {
            let kinds = owner.read(cx).data.relation_types.clone();
            self.show(kinds, window, cx);
        }
    }

    /// A row per type, keeping the ones already there so what is being typed stays.
    fn show(&mut self, kinds: Vec<RelationType>, window: &mut Window, cx: &mut Context<Self>) {
        let mut old = std::mem::take(&mut self.rows);
        for kind in kinds {
            let kept = old.iter().position(|row| row.read(cx).kind.id == kind.id);
            let row = if let Some(at) = kept {
                let row = old.swap_remove(at);
                row.update(cx, |row, cx| row.load(kind, window, cx));
                row
            } else {
                let workspace = self.workspace.clone();
                cx.new(|cx| TypeRow::new(workspace, kind, window, cx))
            };
            self.rows.push(row);
        }
        cx.notify();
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
        let write = Write::AddRelationType { name, inverse };
        send(&self.workspace, write, window, cx);
    }
}

impl Render for TypeEditor {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let add = Button::new("add-type")
            .outline()
            .label("Add")
            .on_click(cx.listener(|this, _, window, cx| this.add(window, cx)));
        let new = div()
            .h_flex()
            .gap_2()
            .items_center()
            .pt_2()
            .child(div().flex_1().min_w_0().child(Input::new(&self.name)))
            .child(div().flex_1().min_w_0().child(Input::new(&self.inverse)))
            .child(div().w_8().h_flex().justify_center().child(add.small()));
        div()
            .v_flex()
            .gap_2()
            .children(self.rows.clone())
            .child(new)
    }
}
