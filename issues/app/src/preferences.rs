//! The app's settings: how this computer keeps repositories and workspaces.

use morgan_issues_model::{Settings, Write};
use morgan_ui::field::{Field, line};
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::checkbox::Checkbox;
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::component::{ActiveTheme, StyledExt};
use morgan_ui::kit::{
    AppContext, Context, Entity, EventEmitter, IntoElement, ParentElement, Render, Styled,
    WeakEntity, Window, div,
};
use morgan_ui::layout::{code_input, field_row, muted, page, section};

use crate::Workspace;
use crate::relation_types::TypeEditor;

pub(crate) struct Preferences {
    settings: Option<Settings>,
    clone_dir: Field<InputState>,
    workspace_dir: Field<InputState>,
    branch: Field<InputState>,
    types: Entity<TypeEditor>,
}

impl EventEmitter<Write> for Preferences {}

impl Preferences {
    pub(crate) fn new(
        workspace: WeakEntity<Workspace>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let page = Self {
            settings: None,
            clone_dir: line("Folder", window, cx),
            workspace_dir: line("Folder", window, cx),
            branch: line("mi/{workspace}", window, cx),
            types: cx.new(|cx| TypeEditor::new(workspace, window, cx)),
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
        let fetch = Checkbox::new("fetch-first")
            .label("Fetch before creating a workspace")
            .checked(settings.fetch_first)
            .on_change(cx.listener(|this, value: &bool, _, cx| {
                let value = *value;
                this.change(|settings| settings.fetch_first = value, cx);
            }));
        let kept = div()
            .h_flex()
            .items_stretch()
            .gap_3()
            .child(kept_as(&CHECKOUT, settings.bare, cx))
            .child(kept_as(&BARE, settings.bare, cx));
        let repositories = div()
            .v_flex()
            .gap_3()
            .child(
                div()
                    .child(div().text_2xl().font_semibold().child("Repositories"))
                    .child(muted(
                        "How every project keeps its code on this computer.",
                        cx,
                    )),
            )
            .child(field_row(
                "Clone into",
                code_input(self.clone_dir.input(), cx),
                cx,
            ))
            .child(div().font_semibold().child("How a repository is kept"))
            .child(kept);
        let workspaces = section(
            "Workspaces",
            "A workspace is a folder with a checkout of each repository of a project.",
            cx,
        )
        .child(field_row(
            "Folder",
            code_input(self.workspace_dir.input(), cx),
            cx,
        ))
        .child(field_row(
            "Branch name",
            code_input(self.branch.input(), cx),
            cx,
        ))
        .child(fetch);
        let types = section(
            "Relation types",
            "How one issue can be tied to another, read from either side.",
            cx,
        )
        .child(self.types.clone());
        let content = div().child(repositories).child(workspaces).child(types);
        page("preferences", content)
    }
}

/// One of the two ways to keep a clone.
struct Kept {
    id: &'static str,
    name: &'static str,
    about: &'static str,
    bare: bool,
}

const CHECKOUT: Kept = Kept {
    id: "clone-main",
    name: "Clone of the main branch",
    about: "A normal checkout you can open and work in. Workspaces hold worktrees of it.",
    bare: false,
};

const BARE: Kept = Kept {
    id: "bare-clones",
    name: "Bare repository",
    about: "History only, no files. Every branch you touch is a worktree, main included.",
    bare: true,
};

/// The way as a card that says what it means, marked when it is the one in use.
fn kept_as(kept: &'static Kept, chosen: bool, cx: &mut Context<Preferences>) -> Button {
    let content = div()
        .v_flex()
        .w_full()
        .gap_1()
        .whitespace_normal()
        .child(div().font_semibold().child(kept.name))
        .child(muted(kept.about, cx));
    let border = if kept.bare == chosen {
        cx.theme().ring
    } else {
        cx.theme().border
    };
    Button::new(kept.id)
        .outline()
        .flex_1()
        .min_w_0()
        .h_auto()
        .p_3()
        .border_2()
        .border_color(border)
        .accessibility_label(kept.name)
        .child(content)
        .on_click(cx.listener(move |this, _, _, cx| {
            this.change(|settings| settings.bare = kept.bare, cx);
        }))
}
