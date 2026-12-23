//! The "⋯" menu: what can be done with the page that is not done all the time.

use morgan_ui::icon;
use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenu, PopupMenuItem};
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::{ClipboardItem, Context, Entity, IntoElement};

use crate::Workspace;
use crate::chrome::tool;
use crate::workspace::{Layout, Screen};

impl Workspace {
    /// None where there is no board to act on.
    pub(crate) fn render_more(&self, cx: &mut Context<Self>) -> Option<impl IntoElement + use<>> {
        let board = self.data.board.as_ref()?.id.clone();
        let address = match self.screen {
            Screen::Issue(key) => format!("mi://issue/{key}"),
            Screen::Board | Screen::Settings => format!("mi://board/{board}"),
            Screen::Project | Screen::Preferences => return None,
        };
        let (screen, layout, view) = (self.screen, self.layout, cx.entity());
        let button = tool("more", "More").icon(icon("ellipsis"));
        Some(button.dropdown_menu(move |menu, _, _| {
            let menu = match screen {
                Screen::Board => menu
                    .item(view_as(&view, "View as board", Layout::Board, layout))
                    .item(view_as(&view, "View as list", Layout::List, layout)),
                Screen::Issue(_) | Screen::Settings | Screen::Project | Screen::Preferences => menu,
            };
            settings_and_link(menu, &view, screen, address.clone())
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
    let menu = if screen == Screen::Settings {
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
