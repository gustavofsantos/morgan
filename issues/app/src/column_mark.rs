//! The sign beside a column's name, and the menu that chooses it.

use morgan_issues_model::{ColumnMark, ColumnPatch};
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::{Icon, Sizable};
use morgan_ui::kit::{Context, IntoElement, Styled};
use morgan_ui::{Tone, icon, tone_color};

use crate::settings::SettingsPage;

/// Finished is not here: the board's done column has it, and no other.
const MARKS: [ColumnMark; 7] = [
    ColumnMark::Auto,
    ColumnMark::Backlog,
    ColumnMark::Todo,
    ColumnMark::Started,
    ColumnMark::Waiting,
    ColumnMark::Review,
    ColumnMark::Stopped,
];

/// A resolved mark is never automatic; one still unresolved is drawn as to do.
pub(crate) fn mark_icon(mark: ColumnMark) -> Icon {
    let (name, tone) = match mark {
        ColumnMark::Backlog => ("circle-dashed", Tone::Faint),
        ColumnMark::Auto | ColumnMark::Todo => ("circle", Tone::Idle),
        ColumnMark::Started => ("circle-half", Tone::Active),
        ColumnMark::Waiting => ("chat-circle-dots", Tone::Waiting),
        ColumnMark::Review => ("eye", Tone::Good),
        ColumnMark::Done => ("circle-check", Tone::Finished),
        ColumnMark::Stopped => ("circle-x", Tone::Faint),
    };
    icon(name).small().text_color(tone_color(tone))
}

fn mark_name(mark: ColumnMark) -> &'static str {
    match mark {
        ColumnMark::Auto => "Automatic",
        ColumnMark::Backlog => "Backlog",
        ColumnMark::Todo => "To do",
        ColumnMark::Started => "Started",
        ColumnMark::Waiting => "Waiting",
        ColumnMark::Review => "Review",
        ColumnMark::Done => "Done",
        ColumnMark::Stopped => "Stopped",
    }
}

pub(crate) fn mark_picker(
    shown: ColumnMark,
    chosen: ColumnMark,
    cx: &mut Context<SettingsPage>,
) -> impl IntoElement + use<> {
    let page = cx.entity();
    Button::new("column-mark")
        .outline()
        .small()
        .icon(mark_icon(shown))
        .label(mark_name(chosen))
        .dropdown_caret(true)
        .dropdown_menu(move |menu, _, _| {
            MARKS.into_iter().fold(menu, |menu, mark| {
                let page = page.clone();
                let item = PopupMenuItem::new(mark_name(mark)).checked(mark == chosen);
                menu.item(item.on_click(move |_, _, cx| {
                    let patch = ColumnPatch {
                        mark: Some(mark),
                        ..ColumnPatch::default()
                    };
                    page.update(cx, |page, cx| page.change_column(patch, cx));
                }))
            })
        })
}
