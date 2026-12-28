//! How a project is shown and chosen: its colour, its name and the menus to pick either.

use morgan_issues_model::{ProjectColor, ProjectSummary};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::{ActiveTheme, Selectable, Side, Sizable, StyledExt};
use morgan_ui::kit::prelude::FluentBuilder;
use morgan_ui::kit::{App, Div, Hsla, IntoElement, ParentElement, SharedString, Styled, div, px};
use morgan_ui::{layout::muted, tag_color};

const COLORS: [(ProjectColor, &str); 5] = [
    (ProjectColor::Blue, "Blue"),
    (ProjectColor::Pink, "Pink"),
    (ProjectColor::Amber, "Amber"),
    (ProjectColor::Green, "Green"),
    (ProjectColor::Gray, "Gray"),
];

/// The colour's square.
pub(crate) fn mark(color: ProjectColor) -> Div {
    let index = COLORS.iter().position(|(known, _)| *known == color);
    div()
        .size_2p5()
        .flex_none()
        .rounded(px(3.))
        .bg(tag_color(index.unwrap_or_default()))
}

/// The project of a row, in a column of its own.
pub(crate) fn project_column(
    project: Option<&str>,
    projects: &[ProjectSummary],
    cx: &App,
) -> Option<impl IntoElement + use<>> {
    let project = projects.iter().find(|p| Some(p.id.as_str()) == project)?;
    let name = muted(project.name.clone(), cx).text_xs().truncate();
    Some(div().w_24().flex_none().child(name))
}

/// A document's association with a project: its colour and name, on a soft ground.
pub(crate) fn tag(
    project: &str,
    projects: &[ProjectSummary],
    cx: &App,
) -> Option<impl IntoElement + use<>> {
    let project = projects.iter().find(|p| p.id == project)?;
    Some(
        div()
            .h_flex()
            .flex_none()
            .gap_1p5()
            .items_center()
            .px_2()
            .py_0p5()
            .rounded(cx.theme().radius)
            .bg(cx.theme().muted)
            .text_xs()
            .child(mark(project.color))
            .child(project.name.clone()),
    )
}

/// One button per colour, the chosen one marked.
pub(crate) fn color_buttons(
    chosen: ProjectColor,
    ring: Hsla,
    pick: impl Fn(ProjectColor, &mut App) + Clone + 'static,
) -> impl IntoElement {
    let buttons = COLORS.into_iter().map(|(color, name)| {
        let pick = pick.clone();
        Button::new(SharedString::from(format!("color-{}", name.to_lowercase())))
            .ghost()
            .small()
            .selected(color == chosen)
            .when(color == chosen, |button| {
                button.border_2().border_color(ring)
            })
            .accessibility_label(name)
            .tooltip(name)
            .child(mark(color).size_4())
            .on_click(move |_, _, cx| pick(color, cx))
    });
    div().h_flex().gap_1().children(buttons)
}

/// The words for the project an issue is about.
pub(crate) fn project_name(current: Option<&str>, projects: &[ProjectSummary]) -> SharedString {
    projects
        .iter()
        .find(|project| Some(project.id.as_str()) == current)
        .map_or_else(
            || "No project".into(),
            |project| project.name.clone().into(),
        )
}

/// Takes the button that says which project an issue is about. Picking `""` takes it out of any.
pub(crate) fn project_picker<P: Fn(String, &mut App) + Clone + 'static>(
    button: Button,
    current: &str,
    projects: &[ProjectSummary],
    pick: P,
) -> impl IntoElement + use<P> {
    let none = (String::new(), SharedString::from("No project"), None);
    let choices: Vec<_> = std::iter::once(none)
        .chain(projects.iter().map(|project| {
            let name = SharedString::from(project.name.clone());
            (project.id.clone(), name, Some(project.color))
        }))
        .collect();
    let current = current.to_owned();
    button.dropdown_menu(move |menu, _, _| {
        let menu = menu.check_side(Side::Right);
        choices.iter().fold(menu, |menu, (id, name, color)| {
            let (name, color) = (name.clone(), *color);
            let shown = PopupMenuItem::element(move |_, _| {
                let square = color.map(|color| mark(color).size_3p5());
                div().h_flex().gap_2().children(square).child(name.clone())
            });
            let item = shown.checked(*id == current);
            let (id, pick) = (id.clone(), pick.clone());
            menu.item(item.on_click(move |_, _, cx| pick(id.clone(), cx)))
        })
    })
}
