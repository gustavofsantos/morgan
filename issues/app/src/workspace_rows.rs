//! A project's or an issue's workspaces, one row each.

use morgan_issues_model::{Workspace as Checkout, WorkspaceOp};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{
    ClipboardItem, Context, EventEmitter, IntoElement, ParentElement, SharedString, Styled, div,
};
use morgan_ui::layout::muted;
use morgan_ui::{Tone, tone_color};

/// `runs` says whether the project has a command that starts an environment.
pub(crate) fn workspace_row<V: EventEmitter<WorkspaceOp> + 'static>(
    checkout: &Checkout,
    runs: bool,
    cx: &mut Context<V>,
) -> impl IntoElement + use<V> {
    let name = checkout.name.clone();
    let issue = checkout.issue.map(|key| muted(key.to_string(), cx));
    let state = if checkout.running {
        muted("Running", cx).text_color(tone_color(Tone::Good))
    } else {
        muted("Stopped", cx)
    };
    let branches: Vec<_> = checkout
        .worktrees
        .iter()
        .map(|tree| muted(format!("{}  {}", tree.repo, tree.branch), cx))
        .collect();
    let toggle = runs.then(|| {
        let (label, op) = if checkout.running {
            ("Stop", WorkspaceOp::Stop(name.clone()))
        } else {
            ("Start", WorkspaceOp::Start(name.clone()))
        };
        action(&label.to_lowercase(), label, &name, op, cx)
    });
    let remove = WorkspaceOp::Remove(name.clone());
    let path = checkout.path.clone();
    let copy = Button::new(SharedString::from(format!("path-{name}")))
        .ghost()
        .xsmall()
        .label("Copy path")
        .on_click(cx.listener(move |_, _, _, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(path.clone()));
        }));
    let who = div()
        .v_flex()
        .w_32()
        .flex_none()
        .child(div().font_semibold().child(name.clone()))
        .children(issue)
        .child(state);
    div()
        .h_flex()
        .gap_3()
        .items_center()
        .py_2()
        .border_b_1()
        .border_color(cx.theme().border)
        .child(who)
        .child(div().v_flex().flex_1().min_w_0().children(branches))
        .child(copy)
        .children(toggle)
        .child(action("remove-workspace", "Remove", &name, remove, cx))
}

fn action<V: EventEmitter<WorkspaceOp> + 'static>(
    id: &str,
    label: &'static str,
    name: &str,
    op: WorkspaceOp,
    cx: &mut Context<V>,
) -> Button {
    Button::new(SharedString::from(format!("{id}-{name}")))
        .outline()
        .small()
        .label(label)
        .on_click(cx.listener(move |_, _, _, cx| cx.emit(op.clone())))
}
