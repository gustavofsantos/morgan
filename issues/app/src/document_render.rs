//! The document's page: its title, its projects, its text and the issues the text names.

use morgan_issues_model::DocumentView;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::{IconName, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, Render, SharedString,
    StatefulInteractiveElement, Styled, TestSupportExt, Window, div, prelude::FluentBuilder, rems,
};
use morgan_ui::layout::{muted, title_input};
use morgan_ui::manuscript::PICKING;

use crate::column_mark::mark_icon;
use crate::document::{DocumentPage, OpenIssue};
use crate::project_mark::tag;

impl Render for DocumentPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(view) = self.view.clone() else {
            return div().flex_1();
        };
        let head = div()
            .v_flex()
            .flex_none()
            .gap_2()
            .child(title_input(self.title.input()).flex_none())
            .child(self.render_projects_of(&view, cx));
        let text = self.render_text(window, cx);
        let issues = render_named(&view, cx);
        let column = div()
            .v_flex()
            .w_full()
            .h_full()
            .max_w(rems(44.))
            .gap_3()
            .p_6()
            .pt_4()
            .child(head)
            .child(text)
            .children(issues);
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

    fn render_text(&self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let picking = self.offered(cx).is_some();
        let hint = self.body.read(cx).source(cx).is_empty().then(|| {
            div()
                .absolute()
                .top_0()
                .left_0()
                .child(muted("Write, or type @ to link an issue", cx))
        });
        let field = div()
            .id("manuscript")
            .test_support()
            .relative()
            .v_flex()
            .flex_1()
            .min_h_0()
            .when(picking, |field| field.key_context(PICKING))
            .on_action(cx.listener(Self::take_mention))
            .on_action(cx.listener(Self::mention_above))
            .on_action(cx.listener(Self::mention_below))
            .children(hint)
            .child(self.body.clone());
        div()
            .v_flex()
            .flex_1()
            .min_h_0()
            .pt_2()
            .child(field)
            .children(self.render_mentions(window, cx))
            .children(self.render_selection(window, cx))
            .into_any_element()
    }
}

/// The issues the text names, each with its title and where it stands.
fn render_named(
    view: &DocumentView,
    cx: &mut Context<DocumentPage>,
) -> Option<impl IntoElement + use<>> {
    let rows: Vec<_> = view
        .issues
        .iter()
        .map(|named| {
            let key = named.card.key;
            let content = div()
                .h_flex()
                .w_full()
                .gap_2()
                .items_center()
                .child(mark_icon(named.card.mark))
                .child(div().w_16().child(muted(key.to_string(), cx)))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .child(named.card.title.clone()),
                )
                .child(muted(named.column.clone(), cx));
            Button::new(SharedString::from(format!("named-{}", key.0)))
                .ghost()
                .small()
                .w_full()
                .accessibility_label(format!("{key} {}", named.card.title))
                .child(content)
                .on_click(cx.listener(move |_, _, _, cx| cx.emit(OpenIssue(key))))
        })
        .collect();
    (!rows.is_empty()).then(|| {
        div()
            .id("named-issues")
            .v_flex()
            .flex_none()
            .max_h(rems(10.))
            .overflow_y_scroll()
            .gap_1()
            .child(muted("Issues", cx).font_semibold())
            .children(rows)
    })
}
