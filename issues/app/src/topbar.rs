use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::button::{Button, ButtonGroup, ButtonVariants};
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::component::{ActiveTheme, IconName, Selectable, Sizable, StyledExt};
use morgan_ui::kit::{ClipboardItem, Context, IntoElement, ParentElement, Styled, div};
use morgan_ui::{icon, layout::muted};

use crate::search::search;
use crate::workspace::{Layout, Screen};
use crate::{Workspace, dialogs};

impl Workspace {
    pub(crate) fn render_topbar(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let name = self.data.board.as_ref().map(|board| board.name.clone());
        let title = div().h_flex().flex_1().min_w_0().gap_2().items_center();
        let title = match (self.screen, name) {
            (Screen::Board, Some(name)) => title.child(div().font_semibold().child(name)).child(
                Button::new("board-settings")
                    .ghost()
                    .small()
                    .icon(icon("sliders-horizontal"))
                    .accessibility_label("Board settings")
                    .tooltip("Board settings")
                    .on_click(cx.listener(|this, _, window, cx| {
                        this.open(Screen::Settings, window, cx);
                    })),
            ),
            (Screen::Project, _) => {
                let selected = self.selected_project.as_ref();
                let project = self.data.projects.iter().find(|p| Some(&p.id) == selected);
                title
                    .children(project.map(|p| div().font_semibold().child(p.name.clone())))
                    .child(muted("›", cx))
                    .child("Settings")
            }
            (screen, Some(name)) => {
                let here = match screen {
                    Screen::Issue(key) => key.to_string(),
                    Screen::Board | Screen::Settings | Screen::Project => "Settings".to_owned(),
                };
                title
                    .child(Button::new("back").ghost().small().label(name).on_click(
                        cx.listener(|this, _, window, cx| this.open(Screen::Board, window, cx)),
                    ))
                    .child(muted("›", cx))
                    .child(div().font_semibold().child(here))
                    .children(match screen {
                        Screen::Issue(key) => Some(copy_link(format!("mi://issue/{key}"))),
                        Screen::Board | Screen::Settings | Screen::Project => None,
                    })
            }
            (_, None) => title,
        };
        div()
            .h_flex()
            .h_12()
            .flex_none()
            .items_center()
            .gap_3()
            .px_3()
            .border_b_1()
            .border_color(cx.theme().border)
            .child(title)
            .children((self.screen == Screen::Board).then(|| self.render_layouts(cx)))
            .children((self.screen == Screen::Board).then(|| self.render_filter_button(cx)))
            .child(
                Button::new("search")
                    .ghost()
                    .small()
                    .icon(IconName::Search)
                    .accessibility_label("Search")
                    .tooltip("Search")
                    .on_click(cx.listener(|this, _, window, cx| search(this, window, cx))),
            )
            .children(self.data.board.is_some().then(|| {
                Button::new("new-issue")
                    .small()
                    .icon(icon("note-pencil"))
                    .label("New issue")
                    .on_click(cx.listener(|this, _, window, cx| {
                        dialogs::new_issue(this, window, cx);
                    }))
            }))
    }

    fn render_layouts(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let button = |id: &'static str, label: &'static str, layout| {
            Button::new(id)
                .small()
                .label(label)
                .selected(self.layout == layout)
        };
        let view = cx.entity();
        ButtonGroup::new("layout")
            .outline()
            .small()
            .child(button("as-board", "Board", Layout::Board))
            .child(button("as-list", "List", Layout::List))
            .on_click(move |chosen, _, cx| {
                let layout = if chosen.contains(&1) {
                    Layout::List
                } else {
                    Layout::Board
                };
                view.update(cx, |this, cx| {
                    this.layout = layout;
                    cx.notify();
                });
            })
    }
}

/// Copies the address an agent is given.
fn copy_link(address: String) -> Button {
    Button::new("copy-link")
        .ghost()
        .small()
        .icon(icon("link"))
        .accessibility_label("Copy link")
        .tooltip("Copy link for an agent")
        .on_click(move |_, window, cx| {
            cx.write_to_clipboard(ClipboardItem::new_string(address.clone()));
            window.push_notification(Notification::success(format!("Copied {address}")), cx);
        })
}
