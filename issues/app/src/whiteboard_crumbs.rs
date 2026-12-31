//! Beside a whiteboard's name: the projects it is about, chosen from a menu.

use morgan_issues_model::{WhiteboardWrite, Write};
use morgan_ui::icon;
use morgan_ui::kit::component::menu::{DropdownMenu, PopupMenuItem};
use morgan_ui::kit::component::{Side, StyledExt};
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, Styled, div};

use crate::Workspace;
use crate::chrome::tool;
use crate::project_mark::project_name;

impl Workspace {
    pub(crate) fn render_whiteboard_projects(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let open = self.data.whiteboard.as_ref()?;
        let chips = open
            .projects
            .iter()
            .map(|id| project_name(Some(id), &self.data.projects).into_any_element());
        let (view, id, about) = (cx.entity(), open.id.clone(), open.projects.clone());
        let projects = self.data.projects.clone();
        let add = tool("whiteboard-projects", "Projects")
            .icon(icon("plus"))
            .dropdown_menu(move |menu, _, _| {
                let mut menu = menu.check_side(Side::Right);
                if projects.is_empty() {
                    return menu.item(PopupMenuItem::new("No projects yet").disabled(true));
                }
                for project in &projects {
                    let on = about.contains(&project.id);
                    let mut now = about.clone();
                    if on {
                        now.retain(|one| *one != project.id);
                    } else {
                        now.push(project.id.clone());
                    }
                    let (view, id) = (view.clone(), id.clone());
                    let item = PopupMenuItem::new(project.name.clone())
                        .checked(on)
                        .on_click(move |_, window, cx| {
                            let write = Write::Whiteboard(WhiteboardWrite::Edit {
                                whiteboard: id.clone(),
                                name: None,
                                projects: Some(now.clone()),
                            });
                            view.update(cx, |this, cx| this.write(write, window, cx));
                        });
                    menu = menu.item(item);
                }
                menu
            });
        let row = div().h_flex().gap_2().items_center().children(chips);
        Some(row.child(add).into_any_element())
    }
}
