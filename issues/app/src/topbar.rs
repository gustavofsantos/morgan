//! The top of the page: where you are, and the few things done from there. No bar is drawn.

use morgan_ui::button::primary;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt, TitleBar};
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, SharedString, Styled, Window, div,
};
use morgan_ui::{Side, icon, layout::muted, window_buttons};

use crate::Workspace;
use crate::chrome::{new_issue_icon, toggle_and_search, tool};
use crate::issue::IssuePage;
use crate::workspace::Screen;

impl Workspace {
    pub(crate) fn render_topbar(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let hidden = self.sidebar_hidden;
        let controls = hidden.then(|| {
            div()
                .h_flex()
                .gap_0p5()
                .child(toggle_and_search(cx))
                .child(self.render_back_and_forward(cx))
                .children(self.data.board.is_some().then(|| new_issue_icon(cx)))
        });
        let row = div()
            .h_flex()
            .w_full()
            .items_center()
            .gap_2()
            .pr_3()
            // The sidebar holds the left side of the window while it is shown.
            .children(
                hidden
                    .then(|| window_buttons(Side::Left, window, cx))
                    .flatten(),
            )
            .children(controls)
            .child(self.render_crumbs(cx))
            .children((self.screen == Screen::Board).then(|| self.render_filter_button(cx)))
            .children(
                (self.screen == Screen::Documents)
                    .then(|| primary("new-document").label("New document"))
                    .map(|button| {
                        button.on_click(
                            cx.listener(|this, _, window, cx| this.new_document(window, cx)),
                        )
                    }),
            )
            .children(self.render_more(cx))
            .children(matches!(self.screen, Screen::Issue(_)).then(|| properties_toggle(cx)))
            .children(window_buttons(Side::Right, window, cx));
        let bar = TitleBar::new()
            .window_controls(false)
            .h_12()
            .border_b_0()
            .bg(cx.theme().background)
            .child(row);
        // Without the sidebar the bar keeps its own room for the traffic lights.
        let bar = if hidden { bar } else { bar.pl_3() };
        div().id("topbar").flex_none().child(bar)
    }

    /// The pages above this one, then this one in a chip.
    fn render_crumbs(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let board = self.data.board.as_ref().map(|board| board.name.clone());
        let row = div().h_flex().flex_1().min_w_0().gap_2().items_center();
        let (above, here): (Option<String>, Option<String>) = match self.screen {
            Screen::Board => (None, board),
            Screen::Issue(key) => (board, Some(key.to_string())),
            Screen::Settings => (board, Some("Settings".to_owned())),
            Screen::Archived => (board, Some("Archived".to_owned())),
            Screen::Preferences => (None, Some("Settings".to_owned())),
            Screen::Documents => (None, Some("Documents".to_owned())),
            Screen::Document(_) => {
                let view = self.data.document.as_ref();
                let title = view.map(|view| view.document.title.clone());
                (Some("Documents".to_owned()), title)
            }
            Screen::Project => {
                let selected = self.selected_project.as_ref();
                let project = self.data.projects.iter().find(|p| Some(&p.id) == selected);
                let name = project.map(|project| project.name.clone());
                (name, Some("Settings".to_owned()))
            }
        };
        // A project has no page of its own above its settings.
        let above = above.map(|name| {
            if self.screen == Screen::Project {
                muted(name, cx).into_any_element()
            } else {
                let to = if matches!(self.screen, Screen::Document(_)) {
                    Screen::Documents
                } else {
                    Screen::Board
                };
                Button::new("crumb-board")
                    .ghost()
                    .small()
                    .label(SharedString::from(name))
                    .on_click(cx.listener(move |this, _, window, cx| this.open(to, window, cx)))
                    .into_any_element()
            }
        });
        let separator = above.is_some().then(|| muted("›", cx));
        let chip = here.map(|here| {
            div()
                .px_2()
                .py_1()
                .rounded(cx.theme().radius)
                .bg(cx.theme().muted)
                .font_semibold()
                .child(here)
        });
        row.children(above).children(separator).children(chip)
    }
}

fn properties_toggle(cx: &mut Context<Workspace>) -> Button {
    tool("toggle-properties", "Toggle properties")
        .icon(icon("panel-right"))
        .on_click(cx.listener(|this, _, _, cx| {
            this.issue_page.update(cx, IssuePage::toggle_properties);
        }))
}
