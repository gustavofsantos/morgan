//! The projects in the sidebar, under the boards.

use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{IconName, Selectable, Sizable, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::project_dialog::new_project;
use crate::project_mark::mark;
use crate::sidebar::heading;
use crate::workspace::Screen;

impl Workspace {
    pub(crate) fn render_projects(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let add = Button::new("new-project")
            .ghost()
            .xsmall()
            .icon(IconName::Plus)
            .accessibility_label("New project")
            .tooltip("New project…")
            .on_click(cx.listener(|_, _, window, cx| new_project(window, cx)));
        let rows: Vec<_> = self
            .data
            .projects
            .iter()
            .map(|project| {
                let id = project.id.clone();
                let here = self.screen == Screen::Project
                    && self.selected_project.as_ref() == Some(&project.id);
                let content = div()
                    .h_flex()
                    .w_full()
                    .gap_2()
                    .items_center()
                    .child(mark(project.color))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .child(project.name.clone()),
                    )
                    .child(muted(project.issue_count.to_string(), cx));
                Button::new(SharedString::from(format!("project-{id}")))
                    .ghost()
                    .selected(here)
                    .w_full()
                    .child(content)
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.selected_project = Some(id.clone());
                        this.open(Screen::Project, window, cx);
                    }))
            })
            .collect();
        div()
            .v_flex()
            .gap_1()
            .pt_3()
            .child(heading("Projects", add, cx))
            .children(rows)
    }
}
