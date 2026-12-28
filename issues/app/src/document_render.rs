//! The document's page: its title, its projects and its text, to read or to write.

use morgan_issues_model::{DocumentView, IssueKey};
use morgan_ui::button::{quiet, secondary};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::Textarea;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::text::TextView;
use morgan_ui::kit::component::{IconName, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, App, Context, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, TestSupportExt, Window, div, rems,
};
use morgan_ui::{icon, layout::title_input};

use crate::document::{DocumentPage, OpenIssue};
use crate::document_links::linked;
use crate::project_mark::tag;

impl Render for DocumentPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(view) = self.view.clone() else {
            return div().flex_1();
        };
        let head = div()
            .v_flex()
            .flex_none()
            .gap_2()
            .child(title_input(self.title.input()).flex_none())
            .child(self.render_projects_of(&view, cx));
        let text = if self.writing {
            self.render_manuscript(cx)
        } else {
            render_reading(&view, cx)
        };
        let column = div()
            .v_flex()
            .w_full()
            .h_full()
            .max_w(rems(44.))
            .gap_3()
            .p_6()
            .pt_4()
            .child(head)
            .child(text);
        div()
            .h_flex()
            .justify_center()
            .items_stretch()
            .flex_1()
            .min_h_0()
            .child(column)
    }
}

impl DocumentPage {
    fn render_projects_of(
        &self,
        view: &DocumentView,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let chosen = view.document.projects.clone();
        let chips: Vec<_> = chosen
            .iter()
            .filter_map(|project| tag(project, &self.projects, cx))
            .collect();
        let choices = self.projects.clone();
        let page = cx.entity();
        let add = Button::new("document-projects")
            .ghost()
            .small()
            .icon(IconName::Plus)
            .accessibility_label("Projects")
            .tooltip("Projects")
            .dropdown_menu(move |menu, _, _| {
                choices.iter().fold(menu, |menu, project| {
                    let (page, id) = (page.clone(), project.id.clone());
                    let checked = chosen.contains(&id);
                    let item = PopupMenuItem::new(project.name.clone()).checked(checked);
                    menu.item(item.on_click(move |_, _, cx| {
                        page.update(cx, |page, cx| page.toggle_project(&id, cx));
                    }))
                })
            });
        div()
            .h_flex()
            .gap_2()
            .items_center()
            .children(chips)
            .child(add)
    }

    fn render_manuscript(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let done = secondary("done-writing")
            .label("Done")
            .on_click(cx.listener(|this, _, window, cx| this.write_or_read(window, cx)));
        let field = div()
            .id("manuscript")
            .test_support()
            .flex_1()
            .min_h_0()
            .capture_action(cx.listener(Self::take_mention))
            .capture_action(cx.listener(Self::mention_above))
            .capture_action(cx.listener(Self::mention_below))
            .child(Textarea::new(self.body.input()).h_full());
        div()
            .v_flex()
            .flex_1()
            .min_h_0()
            .gap_2()
            .child(field)
            .child(div().h_flex().justify_end().child(done))
            .children(self.render_mentions(cx))
            .children(self.render_selection(cx))
            .into_any_element()
    }
}

fn render_reading(view: &DocumentView, cx: &mut Context<DocumentPage>) -> AnyElement {
    let page = cx.entity().downgrade();
    let body = linked(&view.document.body, &view.issues);
    let text =
        TextView::markdown("document-text", body).on_link_click(move |link, _, _, cx: &mut App| {
            match link.parse::<IssueKey>() {
                // The page can be gone only while the window closes.
                Ok(key) => drop(page.update(cx, |_, cx| cx.emit(OpenIssue(key)))),
                Err(_) => cx.open_url(link),
            }
        });
    let edit = quiet("write-document", cx)
        .mx_neg_2p5()
        .icon(icon("pencil-simple"))
        .label("Edit")
        .on_click(cx.listener(|this, _, window, cx| this.write_or_read(window, cx)));
    div()
        .id("document-reading")
        .v_flex()
        .flex_1()
        .min_h_0()
        .overflow_y_scroll()
        .gap_3()
        .items_start()
        .child(text)
        .child(edit)
        .into_any_element()
}
