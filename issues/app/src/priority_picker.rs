//! The button that chooses how urgent an issue is.

use morgan_issues_model::Priority;
use morgan_ui::kit::component::Side;
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::{App, IntoElement};

use crate::cards::priority_icon;
use crate::text::{PRIORITIES, priority_name};

/// Takes the button that already shows the current priority.
pub(crate) fn priority_picker(
    button: Button,
    current: Priority,
    pick: impl Fn(Priority, &mut App) + Clone + 'static,
) -> impl IntoElement {
    button.dropdown_menu(move |menu, _, cx| {
        let menu = menu.check_side(Side::Right);
        PRIORITIES.into_iter().fold(menu, |menu, priority| {
            let item = item(priority, pick.clone())
                .icon(priority_icon(priority, cx))
                .checked(priority == current);
            menu.item(item)
        })
    })
}

fn item(priority: Priority, pick: impl Fn(Priority, &mut App) + 'static) -> PopupMenuItem {
    PopupMenuItem::new(priority_name(priority)).on_click(move |_, _, cx| pick(priority, cx))
}
