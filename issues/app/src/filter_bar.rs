//! The button that opens the filter's choices, and the chips of what is filtered.

use morgan_issues_model::ColumnView;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::popover::Popover;
use morgan_ui::kit::component::{ActiveTheme, IconName, Selectable, Sizable, StyledExt};
use morgan_ui::kit::prelude::FluentBuilder;
use morgan_ui::kit::{
    AnyElement, App, Context, Entity, IntoElement, ParentElement, SharedString, Styled, div,
};
use morgan_ui::{icon, layout::muted};

use crate::Workspace;
use crate::chrome::tool;
use crate::filter::{Criterion, Filter};
use crate::text::{PRIORITIES, priority_name};

/// Its choices: a heading per kind, each with what can be picked.
type Choices = Vec<(&'static str, Vec<(Criterion, SharedString)>)>;

impl Workspace {
    /// The columns of the board on screen, as the filter leaves them.
    pub(crate) fn shown_columns(&self) -> Vec<ColumnView> {
        let columns = self.data.board.as_ref().map(|board| &board.columns);
        columns.map_or_else(Vec::new, |columns| self.filter.apply(columns))
    }

    fn choices(&self) -> Choices {
        let columns = self.data.board.iter().flat_map(|board| &board.columns);
        let columns = columns.map(|column| {
            (
                Criterion::Column(column.id.clone()),
                column.name.clone().into(),
            )
        });
        let priorities = PRIORITIES.into_iter().map(|priority| {
            (
                Criterion::Priority(priority),
                priority_name(priority).into(),
            )
        });
        let projects = self.data.projects.iter().map(|project| {
            let name = project.name.clone().into();
            (Criterion::Project(project.id.clone()), name)
        });
        vec![
            ("Status", columns.collect()),
            ("Priority", priorities.collect()),
            ("Project", projects.collect()),
        ]
    }

    pub(crate) fn render_filter_button(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let workspace = cx.entity();
        let trigger = tool("filter", "Filter")
            .icon(icon("funnel"))
            .selected(!self.filter.criteria().is_empty());
        Popover::new("filter-choices")
            .trigger(trigger)
            .content(move |_, _, cx| render_choices(&workspace, cx))
    }

    /// A chip per thing filtered, each removing itself; nothing when nothing is filtered.
    pub(crate) fn render_filtered(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let criteria = self.filter.criteria();
        if criteria.is_empty() {
            return None;
        }
        let names: Vec<(&str, Criterion, SharedString)> = self
            .choices()
            .into_iter()
            .flat_map(|(kind, choices)| choices.into_iter().map(move |(c, name)| (kind, c, name)))
            .collect();
        let chips: Vec<_> = criteria
            .into_iter()
            .enumerate()
            .filter_map(|(ix, wanted)| {
                let (kind, _, name) = names.iter().find(|(_, c, _)| *c == wanted)?;
                Some(
                    Button::new(("chip", ix))
                        .outline()
                        .xsmall()
                        .label(format!("{kind} is {name}"))
                        .icon(IconName::Close)
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.filter.toggle(&wanted);
                            cx.notify();
                        })),
                )
            })
            .collect();
        let row = div()
            .h_flex()
            .flex_wrap()
            .gap_2()
            .px_3()
            .py_2()
            .border_b_1()
            .border_color(cx.theme().border)
            .children(chips)
            .child(
                Button::new("clear-filter")
                    .ghost()
                    .xsmall()
                    .label("Clear")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.filter = Filter::default();
                        cx.notify();
                    })),
            );
        Some(row.into_any_element())
    }
}

fn render_choices(workspace: &Entity<Workspace>, cx: &mut App) -> AnyElement {
    let (choices, filter) = {
        let this = workspace.read(cx);
        (this.choices(), this.filter.clone())
    };
    let parts: Vec<_> = choices
        .into_iter()
        .filter(|(_, choices)| !choices.is_empty())
        .map(|(kind, choices)| {
            let buttons: Vec<_> = choices
                .into_iter()
                .enumerate()
                .map(|(ix, (criterion, name))| {
                    let workspace = workspace.clone();
                    Button::new(SharedString::from(
                        format!("only-{kind}-{ix}").to_lowercase(),
                    ))
                    .xsmall()
                    .map(|chip| {
                        if filter.has(&criterion) {
                            chip.info()
                        } else {
                            chip.outline()
                        }
                    })
                    .label(name)
                    .on_click(move |_, _, cx| {
                        workspace.update(cx, |this, cx| {
                            this.filter.toggle(&criterion);
                            cx.notify();
                        });
                    })
                })
                .collect();
            div()
                .v_flex()
                .gap_1()
                .child(muted(kind, cx))
                .child(div().h_flex().flex_wrap().gap_1().children(buttons))
        })
        .collect();
    div()
        .v_flex()
        .w_64()
        .gap_3()
        .children(parts)
        .into_any_element()
}
