//! The dialog a step is written in.

use morgan_issues_model::{BoardView, Step, Trigger};
use morgan_ui::kit::component::input::{Input, InputState, Textarea, TextareaState};
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{
    App, AppContext, Context, Entity, InteractiveElement, IntoElement, ParentElement, Render,
    Styled, TestSupportExt, WeakEntity, Window, div,
};
use morgan_ui::layout::danger;

use crate::Workspace;
use crate::automation_edit::{ListPath, agent_names, put};
use crate::automation_losses::{keep_footer, warns_first};
use crate::automation_step_draft::{Draft, KINDS, Kind};
use crate::dialogs::{Enter, entered};

/// Where the step goes: a list, and the place in it when one is being changed.
pub(crate) struct Slot {
    pub path: ListPath,
    pub place: Option<usize>,
}

pub(crate) struct StepForm {
    workspace: WeakEntity<Workspace>,
    slot: Slot,
    pub(crate) draft: Draft,
    name: Entity<InputState>,
    text: Entity<TextareaState>,
    pub(crate) boards: Vec<BoardView>,
    pub(crate) trigger: Trigger,
    pub(crate) agents: Vec<String>,
    /// The automation's steps as the dialog opened: the step's place is one among them.
    seen: Vec<Step>,
    /// What the dialog opened with in its fields.
    typed: (String, String),
    /// Why it was not saved.
    problem: Option<&'static str>,
    /// Whether the form says that saving removes the file's comments.
    warns: bool,
}

pub(crate) fn edit_step(
    workspace: &Workspace,
    slot: Slot,
    draft: Draft,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let owner = cx.weak_entity();
    let Some(automation) = workspace.open_built() else {
        return;
    };
    let agents = agent_names(&automation.steps);
    let typed = (draft.name.clone(), draft.text.clone());
    let boards = workspace.data.automations.boards.clone();
    let name = cx.new(|cx| {
        let input = InputState::new(window, cx).placeholder("Name of its answer");
        input.default_value(draft.name.clone())
    });
    let asks = placeholder(draft.kind);
    let text = cx.new(|cx| {
        let input = TextareaState::new(window, cx)
            .auto_grow(2, 12)
            .placeholder(asks);
        input.default_value(draft.text.clone())
    });
    let title = KINDS.iter().find(|(kind, _)| *kind == draft.kind);
    let title = title.map(|(_, title)| *title);
    let form = cx.new(|_| StepForm {
        workspace: owner,
        slot,
        draft,
        name: name.clone(),
        text,
        boards,
        trigger: automation.when,
        agents,
        seen: automation.steps,
        typed,
        problem: None,
        warns: workspace.loses_comments(),
    });
    window.open_dialog(cx, move |dialog, _, cx| {
        // What was typed is not lost to Escape or a click outside.
        let kept = form.read(cx).changed(cx);
        let dialog = dialog.keyboard(!kept).overlay_closable(!kept);
        let dialog = match title {
            Some(title) => dialog.title(title),
            None => dialog,
        };
        entered(dialog, &form).pb_0().child(form.clone())
    });
}

const fn placeholder(kind: Kind) -> &'static str {
    match kind {
        Kind::Agent => "What should it do?",
        Kind::If => "Words the answer has",
        Kind::Ask => "Question",
        Kind::Comment => "Comment",
        Kind::File => "Title",
        Kind::Run => "Command",
        Kind::Parallel | Kind::Move => "",
    }
}

impl StepForm {
    /// Whether a field no longer holds what it opened with.
    fn changed(&self, cx: &App) -> bool {
        let (name, text) = &self.typed;
        self.name.read(cx).value() != name.as_str() || self.text.read(cx).value() != text.as_str()
    }

    fn keep(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.draft.kind == Kind::Agent {
            self.draft.name = self.name.read(cx).value().to_string();
        }
        if !matches!(self.draft.kind, Kind::Move) {
            self.draft.text = self.text.read(cx).value().to_string();
        }
        let Some(step) = self.draft.step() else {
            self.refuse("Fill in every field", cx);
            return;
        };
        let current = self.workspace.upgrade();
        let current = current.and_then(|workspace| workspace.read(cx).open_built());
        let Some(mut automation) = current.filter(|one| one.steps == self.seen) else {
            self.refuse(
                "The steps changed while you were writing. Copy your text and open the step again",
                cx,
            );
            return;
        };
        if warns_first(&self.workspace, &mut self.warns, cx) {
            return;
        }
        window.close_dialog(cx);
        put(
            &mut automation.steps,
            &self.slot.path,
            self.slot.place,
            step,
        );
        // A form can outlive the window's content only while it closes.
        drop(self.workspace.update(cx, |workspace, cx| {
            workspace.change_agreed(automation, window, cx);
        }));
    }

    fn refuse(&mut self, why: &'static str, cx: &mut Context<Self>) {
        self.problem = Some(why);
        cx.notify();
    }
}

impl Enter for StepForm {
    fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // One that removes comments is not undone: it takes its button.
        if !self.warns {
            self.keep(window, cx);
        }
    }
}

impl Render for StepForm {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let kind = self.draft.kind;
        let name = (kind == Kind::Agent).then(|| div().child(Input::new(&self.name)));
        let text = (kind != Kind::Move).then(|| {
            div()
                .id("step-text")
                .test_support()
                .child(Textarea::new(&self.text))
        });
        let choices = self.choices(cx);
        let save = ("keep-step", "Save step");
        let end = keep_footer(self.warns, save, Self::keep, window, cx);
        div()
            .v_flex()
            .gap_3()
            .children(name)
            .children(choices)
            .children(text)
            .children(self.problem.map(|why| danger(why, cx)))
            .child(end)
    }
}
