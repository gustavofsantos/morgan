//! Removing the chosen item or arrow, with a way back offered at once.

use morgan_issues_model::{WhiteboardItem, WhiteboardLink, WhiteboardWrite};
use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::{Context, Window};

use crate::whiteboard_page::{Chosen, WhiteboardPage};

/// What one removal took away.
#[derive(Clone)]
enum Removed {
    Item(WhiteboardItem, Vec<WhiteboardLink>),
    Arrow(WhiteboardLink),
}

impl WhiteboardPage {
    pub(crate) fn remove_chosen(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let whiteboard = self.board.id.clone();
        let (write, removed, said) = match self.chosen.take() {
            Some(Chosen::Item(item)) => {
                let Some(at) = self.board.items.iter().position(|one| one.id == item) else {
                    return;
                };
                let gone = self.board.items.remove(at);
                let mut arrows = self.board.links.clone();
                arrows.retain(|link| link.from == item || link.to == item);
                self.board.links.retain(|link| !arrows.contains(link));
                let said = format!("{} deleted", named(&gone));
                let write = WhiteboardWrite::RemoveItem {
                    whiteboard: whiteboard.clone(),
                    item,
                };
                (write, Removed::Item(gone, arrows), said)
            }
            Some(Chosen::Link(link)) => {
                self.board.links.retain(|one| *one != link);
                let write = WhiteboardWrite::Disconnect {
                    whiteboard: whiteboard.clone(),
                    from: link.from.clone(),
                    to: link.to.clone(),
                };
                (write, Removed::Arrow(link), "Arrow deleted".to_owned())
            }
            None => return,
        };
        Self::send(write, cx);
        let page = cx.weak_entity();
        // One offer at a time, of the last thing removed; it leaves by itself or once used.
        let note = Notification::success(said)
            .id::<Removed>()
            .action(move |_, _, cx| {
                let (page, removed) = (page.clone(), removed.clone());
                let whiteboard = whiteboard.clone();
                Button::new("undo-delete")
                    .link()
                    .label("Undo")
                    .on_click(cx.listener(move |note, _, window, cx| {
                        let (removed, whiteboard) = (removed.clone(), whiteboard.clone());
                        // The window can be gone only while it closes.
                        drop(page.update(cx, |page, cx| page.put_back(whiteboard, removed, cx)));
                        note.dismiss(window, cx);
                    }))
            })
            .autohide(true);
        window.push_notification(note, cx);
    }

    fn put_back(&mut self, whiteboard: String, removed: Removed, cx: &mut Context<Self>) {
        let shown = self.board.id == whiteboard;
        let write = match removed {
            Removed::Item(item, links) => {
                if shown && self.board.items.iter().all(|one| one.id != item.id) {
                    self.board.items.push(item.clone());
                    self.board.links.extend(links.iter().cloned());
                }
                WhiteboardWrite::RestoreItem {
                    whiteboard,
                    item,
                    links,
                }
            }
            Removed::Arrow(link) => {
                if shown && !self.board.links.contains(&link) {
                    self.board.links.push(link.clone());
                }
                WhiteboardWrite::Connect {
                    whiteboard,
                    from: link.from,
                    to: link.to,
                }
            }
        };
        Self::send(write, cx);
    }
}

fn named(item: &WhiteboardItem) -> &'static str {
    match item.kind {
        morgan_issues_model::ItemKind::Box => "Box",
        morgan_issues_model::ItemKind::Note => "Note",
        morgan_issues_model::ItemKind::Text => "Text",
    }
}
