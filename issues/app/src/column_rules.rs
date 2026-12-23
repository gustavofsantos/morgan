//! The rules of a column, as agents read them, behind the mark in its header.

use morgan_issues_model::ColumnView;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::popover::Popover;
use morgan_ui::kit::component::{IconName, Sizable, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::workspace::Screen;

pub(crate) fn column_rules(
    column: &ColumnView,
    cx: &mut Context<Workspace>,
) -> impl IntoElement + use<> {
    let written = [
        ("What this column is for", &column.purpose),
        ("An issue enters when", &column.enter_when),
        ("It leaves when", &column.leave_when),
    ];
    let mut rules: Vec<(&str, String)> = written
        .into_iter()
        .filter(|(_, text)| !text.is_empty())
        .map(|(title, text)| (title, text.clone()))
        .collect();
    let mut enforced = Vec::new();
    enforced.push(if column.agents_can_move_here {
        "Agents can move issues here"
    } else {
        "Agents cannot move issues here"
    });
    if column.requires_comment {
        enforced.push("Moving here requires a comment");
    }
    if rules.is_empty() {
        rules.push(("Rules", "None written.".to_owned()));
    }
    let name = SharedString::from(column.name.clone());
    let trigger = Button::new(SharedString::from(format!("rules-{}", column.id)))
        .ghost()
        .xsmall()
        .icon(IconName::Info)
        .accessibility_label(format!("Rules of {name}"));
    let (id, workspace) = (column.id.clone(), cx.entity());
    Popover::new(SharedString::from(format!("rules-of-{}", column.id)))
        .trigger(trigger)
        .content(move |_, _, cx| {
            let lines: Vec<_> = rules
                .iter()
                .map(|(title, text)| {
                    div()
                        .v_flex()
                        .child(muted(*title, cx).font_semibold())
                        .child(div().whitespace_normal().child(text.clone()))
                })
                .collect();
            let flags: Vec<_> = enforced.iter().map(|flag| muted(*flag, cx)).collect();
            let (id, workspace) = (id.clone(), workspace.clone());
            let edit = Button::new("edit-rules")
                .small()
                .outline()
                .w_full()
                .label("Edit column rules")
                .on_click(move |_, window, cx| {
                    let id = id.clone();
                    workspace.update(cx, |this, cx| {
                        this.settings_page
                            .update(cx, |page, cx| page.choose(id, window, cx));
                        this.open(Screen::Settings, window, cx);
                    });
                });
            div()
                .v_flex()
                .w_64()
                .gap_2()
                .child(div().font_semibold().child(name.clone()))
                .children(lines)
                .child(div().v_flex().children(flags))
                .child(edit)
        })
}
