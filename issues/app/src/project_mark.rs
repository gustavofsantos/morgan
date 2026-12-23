//! How a project is shown and chosen: its colour, its name and the menus to pick either.

use morgan_issues_model::{ProjectColor, ProjectSummary};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::{ActiveTheme, Selectable, Sizable, StyledExt};
use morgan_ui::kit::{App, Div, IntoElement, ParentElement, SharedString, Styled, div, px};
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

/// The project of a card or a row, when it has one.
pub(crate) fn chip(
    project: Option<&str>,
    projects: &[ProjectSummary],
    cx: &App,
) -> Option<impl IntoElement + use<>> {
    let project = projects.iter().find(|p| Some(p.id.as_str()) == project)?;
    Some(
        div()
            .flex_none()
            .px_2p5()
            .py_0p5()
            .rounded_full()
            .border_1()
            .border_color(cx.theme().border)
            .child(muted(project.name.clone(), cx)),
    )
}

/// One button per colour, the chosen one marked.
pub(crate) fn color_buttons(
    chosen: ProjectColor,
    pick: impl Fn(ProjectColor, &mut App) + Clone + 'static,
) -> impl IntoElement {
    let buttons = COLORS.into_iter().map(|(color, name)| {
        let pick = pick.clone();
        Button::new(SharedString::from(format!("color-{}", name.to_lowercase())))
            .ghost()
            .small()
            .selected(color == chosen)
            .accessibility_label(name)
            .tooltip(name)
            .child(mark(color).size_4())
            .on_click(move |_, _, cx| pick(color, cx))
    });
    div().h_flex().gap_1().children(buttons)
}

/// Takes the button that says which project an issue is about. Picking `""` takes it out of any.
pub(crate) fn project_picker<P: Fn(String, &mut App) + Clone + 'static>(
    button: Button,
    current: Option<&str>,
    projects: &[ProjectSummary],
    pick: P,
) -> impl IntoElement + use<P> {
    let choices: Vec<(String, SharedString)> =
        std::iter::once((String::new(), "No project".into()))
            .chain(
                projects
                    .iter()
                    .map(|project| (project.id.clone(), project.name.clone().into())),
            )
            .collect();
    let label = choices
        .iter()
        .find(|(id, _)| id == current.unwrap_or_default())
        .map_or_else(SharedString::default, |(_, name)| name.clone());
    button.label(label).dropdown_menu(move |menu, _, _| {
        choices.iter().fold(menu, |menu, (id, name)| {
            let (id, pick) = (id.clone(), pick.clone());
            let item = PopupMenuItem::new(name.clone());
            menu.item(item.on_click(move |_, _, cx| pick(id.clone(), cx)))
        })
    })
}
