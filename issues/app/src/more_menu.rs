//! The "⋯" menu: what can be done with the page that is not done all the time.

use morgan_issues_model::IssueKey;
use morgan_ui::icon;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenu, PopupMenuItem};
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::component::{Side, WindowExt};
use morgan_ui::kit::{AnyElement, ClipboardItem, Context, Entity, IntoElement};
use morgan_ui::layout::danger;

use crate::Workspace;
use crate::automation_losses::ask_delete_automation;
use crate::chrome::tool;
use crate::delete_dialog::ask_delete;
use crate::whiteboard_dialogs::{ask_delete_whiteboard, rename_whiteboard};
use crate::workspace::{Layout, Screen};

impl Workspace {
    /// None where there is no board to act on.
    pub(crate) fn render_more(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        if self.screen == Screen::Whiteboard {
            return self.render_whiteboard_more(cx);
        }
        if self.screen == Screen::Automation {
            return self.render_automation_more(cx);
        }
        let board = self.data.board.as_ref()?.id.clone();
        let address = match self.screen {
            Screen::Issue(key) => format!("mi://issue/{key}"),
            Screen::Board | Screen::Settings => format!("mi://board/{board}"),
            Screen::Project
            | Screen::Preferences
            | Screen::Archived
            | Screen::Whiteboards
            | Screen::Whiteboard
            | Screen::Automations
            | Screen::Automation => return None,
        };
        let (screen, layout, view) = (self.screen, self.layout, cx.entity());
        let button = tool("more", "More").icon(icon("ellipsis"));
        let open = self.data.issue.as_ref();
        let archived = open.map(|issue| issue.archived);
        let menu = button.dropdown_menu(move |menu, _, _| {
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
                | Screen::Whiteboards
                | Screen::Whiteboard
                | Screen::Automations
                | Screen::Automation => menu,
            };
            let menu = settings_and_link(menu, &view, screen, address.clone());
            match (screen, archived) {
                (Screen::Issue(key), Some(archived)) => issue_entries(menu, &view, key, archived),
                (Screen::Board, _) => menu.item(archived_issues(&view)),
                _ => menu,
            }
        });
        Some(menu.into_any_element())
    }

    fn render_automation_more(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        self.data.automations.open.as_ref()?;
        let view = cx.entity();
        let button = tool("more", "More").icon(icon("ellipsis"));
        let menu = button.dropdown_menu(move |menu, _, _| {
            let view = view.clone();
            menu.item(
                PopupMenuItem::element(|_, cx| danger("Delete automation…", cx)).on_click(
                    move |_, window, cx| {
                        view.update(cx, |this, cx| ask_delete_automation(this, window, cx));
                    },
                ),
            )
        });
        Some(menu.into_any_element())
    }

    fn render_whiteboard_more(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let id = &self.data.whiteboard.as_ref()?.id;
        let address = format!("mi://whiteboard/{id}");
        let view = cx.entity();
        let button = tool("more", "More").icon(icon("ellipsis"));
        let menu = button.dropdown_menu(move |menu, _, _| {
            let (renaming, removing) = (view.clone(), view.clone());
            let menu = menu.item(
                PopupMenuItem::new("Rename…").on_click(move |_, window, cx| {
                    renaming.update(cx, |this, cx| rename_whiteboard(this, window, cx));
                }),
            );
            let menu = copy_link(menu, address.clone());
            menu.item(
                PopupMenuItem::element(|_, cx| danger("Delete whiteboard…", cx)).on_click(
                    move |_, window, cx| {
                        removing.update(cx, |this, cx| ask_delete_whiteboard(this, window, cx));
                    },
                ),
            )
        });
        Some(menu.into_any_element())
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
    copy_link(menu, address)
}

fn copy_link(menu: PopupMenu, address: String) -> PopupMenu {
    menu.item(
        PopupMenuItem::new("Copy link for agents").on_click(move |_, window, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(address.clone()));
            window.push_notification(Notification::success(format!("Copied {address}")), cx);
        }),
    )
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
