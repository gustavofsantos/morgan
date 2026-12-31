//! Opening a dialog that holds a form, and what the keyboard does in it.

use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::dialog::Dialog;
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::{Context, Entity, ParentElement, Render, Styled, Window};

/// A form in a dialog, which says what Enter does in it. Left to the dialog, Enter would close it
/// and lose what was typed.
pub(crate) trait Enter: Render {
    /// Does what the primary button does. Never something that cannot be undone: that waits for a
    /// click, after its pause.
    fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>);
}

/// Keeps Enter in the dialog for the form.
pub(crate) fn entered<F: Enter>(dialog: Dialog, form: &Entity<F>) -> Dialog {
    let form = form.clone();
    dialog.on_ok(move |_, window, cx| {
        form.update(cx, |form, cx| form.enter(window, cx));
        false
    })
}

/// Opens a dialog holding the form, with the cursor in its first field.
pub(crate) fn open_form<F: Enter, T>(
    title: Option<&'static str>,
    form: Entity<F>,
    first: &Entity<InputState>,
    window: &mut Window,
    cx: &mut Context<T>,
) {
    window.open_dialog(cx, move |dialog, _, _| {
        let dialog = match title {
            Some(title) => dialog.title(title),
            None => dialog,
        };
        // The form ends in its own buttons, with their own room.
        entered(dialog, &form).pb_0().child(form.clone())
    });
    first.update(cx, |first, cx| first.focus(window, cx));
}

/// Closes the dialog and gives the name typed in it; with none, the dialog stays.
pub(crate) fn submit<T>(
    name: &Entity<InputState>,
    window: &mut Window,
    cx: &mut Context<T>,
) -> Option<String> {
    let name = name.read(cx).value().trim().to_owned();
    if name.is_empty() {
        return None;
    }
    window.close_dialog(cx);
    Some(name)
}
