//! The rules of a column, as agents read them, behind the mark in its header.

use morgan_issues_model::ColumnView;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::popover::Popover;
use morgan_ui::kit::component::{IconName, Sizable, StyledExt};
use morgan_ui::kit::{IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::muted;

pub(crate) fn column_rules(column: &ColumnView) -> impl IntoElement + use<> {
    let written = [
        ("What it is for", &column.purpose),
        ("Enters when", &column.enter_when),
        ("Leaves when", &column.leave_when),
    ];
    let mut rules: Vec<(&str, String)> = written
        .into_iter()
        .filter(|(_, text)| !text.is_empty())
        .map(|(title, text)| (title, text.clone()))
        .collect();
    if column.requires_comment {
        rules.push((
            "Agents",
            "must say why when they move an issue here".to_owned(),
        ));
    }
    if !column.agents_can_move_here {
        rules.push(("Agents", "cannot move issues here".to_owned()));
    }
    let name = SharedString::from(column.name.clone());
    let trigger = Button::new(SharedString::from(format!("rules-{}", column.id)))
        .ghost()
        .xsmall()
        .icon(IconName::Info)
        .accessibility_label(format!("Rules of {name}"));
    Popover::new(SharedString::from(format!("rules-of-{}", column.id)))
        .trigger(trigger)
        .content(move |_, _, cx| {
            let lines: Vec<_> = rules
                .iter()
                .map(|(title, text)| {
                    div()
                        .v_flex()
                        .child(muted(*title, cx))
                        .child(div().whitespace_normal().child(text.clone()))
                })
                .collect();
            let none = rules.is_empty().then(|| muted("No rules written.", cx));
            div()
                .v_flex()
                .w_64()
                .gap_2()
                .child(div().font_semibold().child(name.clone()))
                .children(none)
                .children(lines)
        })
}
