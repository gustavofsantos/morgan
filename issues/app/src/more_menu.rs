//! The "⋯" menu: what can be done with the page that is not done all the time.

use morgan_issues_model::{DocumentId, IssueKey};
use morgan_ui::icon;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenu, PopupMenuItem};
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::component::{Side, WindowExt};
use morgan_ui::kit::{ClipboardItem, Context, Entity, IntoElement};
use morgan_ui::layout::danger;

use crate::Workspace;
use crate::chrome::tool;
use crate::delete_dialog::ask_delete;
use crate::document_delete::ask_delete_document;
use crate::workspace::{Layout, Screen};

impl Workspace {
    /// None where there is no board to act on.
    pub(crate) fn render_more(&self, cx: &mut Context<Self>) -> Option<impl IntoElement + use<>> {
        let board = self.data.board.as_ref()?.id.clone();
        let address = match self.screen {
            Screen::Issue(key) => format!("mi://issue/{key}"),
            Screen::Board | Screen::Settings => format!("mi://board/{board}"),
            Screen::Document(id) => format!("mi://document/{id}"),
            Screen::Project | Screen::Preferences | Screen::Archived | Screen::Documents => {
                return None;
            }
        };
        let (screen, layout, view) = (self.screen, self.layout, cx.entity());
        let button = tool("more", "More").icon(icon("ellipsis"));
        let open = self.data.issue.as_ref();
        let archived = open.map(|issue| issue.archived);
        Some(button.dropdown_menu(move |menu, _, _| {
            let menu = menu.check_side(Side::Right);
            let menu = match screen {
                Screen::Board => menu
                    .item(view_as(&view, "View as board", Layout::Board, layout))
                    .item(view_as(&view, "View as list", Layout::List, layout)),
                Screen::Issue(_)
                | Screen::Settings
                | Screen::Project
                | Screen::Preferences
                | Screen::Archived
                | Screen::Documents
                | Screen::Document(_) => menu,
            };
            let menu = settings_and_link(menu, &view, screen, address.clone());
            match (screen, archived) {
                (Screen::Issue(key), Some(archived)) => issue_entries(menu, &view, key, archived),
                (Screen::Board, _) => menu.item(archived_issues(&view)),
                (Screen::Document(id), _) => menu.item(delete_document(&view, id)),
                _ => menu,
            }
        }))
    }
}

fn view_as(
    view: &Entity<Workspace>,
    label: &'static str,
    wanted: Layout,
    current: Layout,
) -> PopupMenuItem {
    let view = view.clone();
    PopupMenuItem::new(label)
        .checked(wanted == current)
        .on_click(move |_, _, cx| {
            view.update(cx, |this, cx| {
                this.layout = wanted;
                cx.notify();
            });
        })
}

fn settings_and_link(
    menu: PopupMenu,
    view: &Entity<Workspace>,
    screen: Screen,
    address: String,
) -> PopupMenu {
    let view = view.clone();
    let menu = if matches!(screen, Screen::Settings | Screen::Document(_)) {
        menu
    } else {
        menu.item(
            PopupMenuItem::new("Board settings").on_click(move |_, window, cx| {
                view.update(cx, |this, cx| this.open(Screen::Settings, window, cx));
            }),
        )
    };
    menu.item(
        PopupMenuItem::new("Copy link for agents").on_click(move |_, window, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(address.clone()));
            window.push_notification(Notification::success(format!("Copied {address}")), cx);
        }),
    )
}

fn delete_document(view: &Entity<Workspace>, id: DocumentId) -> PopupMenuItem {
    let view = view.clone();
    PopupMenuItem::element(|_, cx| danger("Delete document…", cx)).on_click(move |_, window, cx| {
        view.update(cx, |_, cx| ask_delete_document(id, window, cx));
    })
}

fn archived_issues(view: &Entity<Workspace>) -> PopupMenuItem {
    let view = view.clone();
    PopupMenuItem::new("Archived issues").on_click(move |_, window, cx| {
        view.update(cx, |this, cx| this.open(Screen::Archived, window, cx));
    })
}

/// Setting the open issue aside, bringing it back, or removing it.
fn issue_entries(
    menu: PopupMenu,
    view: &Entity<Workspace>,
    key: IssueKey,
    archived: bool,
) -> PopupMenu {
    let (filing, removing) = (view.clone(), view.clone());
    let label = if archived {
        "Restore issue"
    } else {
        "Archive issue"
    };
    menu.item(PopupMenuItem::new(label).on_click(move |_, window, cx| {
        filing.update(cx, |this, cx| this.file_away(key, !archived, window, cx));
    }))
    .item(
        PopupMenuItem::element(|_, cx| danger("Delete issue…", cx)).on_click(
            move |_, window, cx| {
                removing.update(cx, |this, cx| ask_delete(this, key, window, cx));
            },
        ),
    )
}
