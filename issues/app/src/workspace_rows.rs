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
    // An issue's workspace goes by its key.
    let title = checkout
        .issue
        .map_or_else(|| name.clone(), |key| key.to_string());
    let state = if checkout.running {
        muted("Running", cx).text_color(tone_color(Tone::Good))
    } else {
        muted("Stopped", cx)
    };
    let branches: Vec<_> = checkout
        .worktrees
        .iter()
        .map(|tree| {
            div()
                .h_flex()
                .gap_2()
                .font_family(cx.theme().mono_font_family.clone())
                .text_xs()
                .child(muted(tree.repo.clone(), cx))
                .child(tree.branch.clone())
        })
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
        .w_24()
        .flex_none()
        .child(div().font_semibold().child(title))
        .child(state.text_xs());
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
