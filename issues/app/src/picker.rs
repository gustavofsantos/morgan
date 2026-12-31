//! A button that shows the current choice and opens the others.

use std::rc::Rc;

use morgan_ui::kit::component::Disableable;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenu, PopupMenuItem};
use morgan_ui::kit::{App, IntoElement, Window};

use crate::dialogs::chip;

/// `pick` is told the place chosen among `choices`.
pub(crate) fn picker(
    id: &'static str,
    current: impl Into<String>,
    choices: Vec<String>,
    pick: impl Fn(usize, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    // With nothing to choose, it would open an empty menu.
    let button = chip(id).label(current.into()).disabled(choices.is_empty());
    menu(button, choices, pick)
}

/// The same on a button of the caller's look.
pub(crate) fn menu(
    button: Button,
    choices: Vec<String>,
    pick: impl Fn(usize, &mut Window, &mut App) + 'static,
) -> impl IntoElement {
    let pick = Rc::new(pick);
    button.dropdown_menu(move |menu, _, _| {
        let items = choices.iter().enumerate().map(|(place, label)| {
            let pick = Rc::clone(&pick);
            PopupMenuItem::new(label.clone()).on_click(move |_, window, cx| pick(place, window, cx))
        });
        items.fold(menu, PopupMenu::item).scrollable(true)
    })
}

/// A button that reads as words until pointed at.
pub(crate) fn words(id: &'static str) -> Button {
    Button::new(id).ghost()
}
