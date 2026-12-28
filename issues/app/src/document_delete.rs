//! Asking before a document is removed for good.

use morgan_issues_model::{DocumentId, DocumentWrite, Write};
use morgan_ui::button::danger;
use morgan_ui::cooldown::cooled;
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{Context, ParentElement, Styled, Window, div};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::dialog_footer::cancel;
use crate::workspace::Screen;

pub(crate) fn ask_delete_document(
    id: DocumentId,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let owner = cx.weak_entity();
    window.open_dialog(cx, move |dialog, window, cx| {
        let owner = owner.clone();
        let delete =
            danger("delete-document")
                .label("Delete document")
                .on_click(move |_, window, cx| {
                    window.close_dialog(cx);
                    // The window can be gone only while it closes.
                    drop(owner.update(cx, |this, cx| {
                        this.write(Write::Document(DocumentWrite::Delete(id)), window, cx);
                        this.open(Screen::Documents, window, cx);
                    }));
                });
        let buttons = div()
            .h_flex()
            .justify_end()
            .gap_2()
            .pt_3()
            .child(cancel("cancel-delete", cx))
            .child(cooled(delete, "cool-delete-document", window, cx));
        let body = div()
            .v_flex()
            .text_sm()
            .child(muted(
                "The issues it names stay. This cannot be undone.",
                cx,
            ))
            .child(buttons);
        dialog.title(format!("Delete {id}?")).child(body)
    });
}
