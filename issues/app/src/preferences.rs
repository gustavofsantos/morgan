//! The app's settings: how this computer keeps repositories and workspaces.

use morgan_issues_model::{Settings, Write};
use morgan_ui::field::{Field, line};
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::component::checkbox::Checkbox;
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::{
    Context, EventEmitter, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Window, div,
};
use morgan_ui::layout::{field_row, section};

pub(crate) struct Preferences {
    settings: Option<Settings>,
    clone_dir: Field<InputState>,
    workspace_dir: Field<InputState>,
    branch: Field<InputState>,
}

impl EventEmitter<Write> for Preferences {}

impl Preferences {
    pub(crate) fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let page = Self {
            settings: None,
            clone_dir: line("Folder", window, cx),
            workspace_dir: line("Folder", window, cx),
            branch: line("mi/{workspace}", window, cx),
        };
        for field in [&page.clone_dir, &page.workspace_dir, &page.branch] {
            field
                .on_commit(window, cx, |this, _, cx| this.save(cx))
                .detach();
        }
        page
    }

    pub(crate) fn load(&mut self, settings: Settings, window: &mut Window, cx: &mut Context<Self>) {
        self.clone_dir.load(&settings.clone_dir, window, cx);
        self.workspace_dir.load(&settings.workspace_dir, window, cx);
        self.branch.load(&settings.branch, window, cx);
        self.settings = Some(settings);
        cx.notify();
    }

    /// Saves what was typed and not yet saved.
    pub(crate) fn save(&mut self, cx: &mut Context<Self>) {
        self.change(|_| {}, cx);
    }

    /// Saves the settings as typed, with one more change.
    fn change(&mut self, more: impl FnOnce(&mut Settings), cx: &mut Context<Self>) {
        let Some(stored) = &self.settings else {
            return;
        };
        let mut settings = stored.clone();
        let typed = |field: &Field<InputState>| field.input().read(cx).value().trim().to_owned();
        settings.clone_dir = typed(&self.clone_dir);
        settings.workspace_dir = typed(&self.workspace_dir);
        settings.branch = typed(&self.branch);
        more(&mut settings);
        if settings != *stored {
            cx.emit(Write::SaveSettings(settings));
        }
    }
}

impl Render for Preferences {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(settings) = self.settings.clone() else {
            return div().flex_1().into_any_element();
        };
        let bare = Checkbox::new("bare-clones")
            .label("Keep clones bare, without a checkout")
            .checked(settings.bare)
            .on_change(cx.listener(|this, value: &bool, _, cx| {
                let value = *value;
                this.change(|settings| settings.bare = value, cx);
            }));
        let fetch = Checkbox::new("fetch-first")
            .label("Fetch before creating a workspace")
            .checked(settings.fetch_first)
            .on_change(cx.listener(|this, value: &bool, _, cx| {
                let value = *value;
                this.change(|settings| settings.fetch_first = value, cx);
            }));
        let repositories = section(
            "Repositories",
            "How every project keeps its code on this computer.",
            cx,
        )
        .border_t_0()
        .pt_0()
        .child(field_row(
            "Clone into",
            Input::new(self.clone_dir.input()),
            cx,
        ))
        .child(bare);
        let workspaces = section(
            "Workspaces",
            "A workspace is a folder with a checkout of each repository of a project.",
            cx,
        )
        .child(field_row(
            "Folder",
            Input::new(self.workspace_dir.input()),
            cx,
        ))
        .child(field_row(
            "Branch name",
            Input::new(self.branch.input()),
            cx,
        ))
        .child(fetch);
        let page = div()
            .v_flex()
            .w_full()
            .max_w_128()
            .gap_6()
            .p_6()
            .child(repositories)
            .child(workspaces);
        div()
            .id("preferences")
            .h_flex()
            .items_start()
            .justify_center()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .child(page)
            .into_any_element()
    }
}
