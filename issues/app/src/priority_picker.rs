//! The button that chooses how urgent an issue is.

use morgan_issues_model::Priority;
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::{App, IntoElement};

use crate::text::{PRIORITIES, priority_name};

pub(crate) fn priority_picker(
    id: &'static str,
    current: Priority,
    pick: impl Fn(Priority, &mut App) + Clone + 'static,
) -> impl IntoElement {
    Button::new(id)
        .outline()
        .label(priority_name(current))
        .dropdown_caret(true)
        .dropdown_menu(move |menu, _, _| {
            PRIORITIES.into_iter().fold(menu, |menu, priority| {
                menu.item(item(priority, pick.clone()))
            })
        })
}

fn item(priority: Priority, pick: impl Fn(Priority, &mut App) + 'static) -> PopupMenuItem {
    PopupMenuItem::new(priority_name(priority)).on_click(move |_, _, cx| pick(priority, cx))
}
