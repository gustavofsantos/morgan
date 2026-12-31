//! The dialog a step is written in.

use morgan_issues_model::{Access, AgentKind, BoardView};
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::input::{Input, InputState, Textarea, TextareaState};
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{
    AnyElement, AppContext, Context, Entity, InteractiveElement, IntoElement, ParentElement,
    Render, Styled, TestSupportExt, WeakEntity, Window, div,
};
use morgan_ui::segmented;

use crate::Workspace;
use crate::automation_edit::{ListPath, agent_names, put};
use crate::automation_step_draft::{Draft, KINDS, Kind};
use crate::automation_step_words::{access_name, agent_name, board_name, column_name};
use crate::dialog_footer::footer;
use crate::dialogs::{chip, create_button};
use crate::picker::picker;
use crate::priority_picker::priority_picker;
use crate::text::priority_name;

const ACCESS: [Access; 3] = [Access::ReadCode, Access::EditCode, Access::RunCommands];

/// Where the step goes: a list, and the place in it when one is being changed.
pub(crate) struct Slot {
    pub path: ListPath,
    pub place: Option<usize>,
}

struct StepForm {
    workspace: WeakEntity<Workspace>,
    slot: Slot,
    draft: Draft,
    name: Entity<InputState>,
    text: Entity<TextareaState>,
    boards: Vec<BoardView>,
    agents: Vec<String>,
}

pub(crate) fn edit_step(
    workspace: &Workspace,
    slot: Slot,
    draft: Draft,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let owner = cx.weak_entity();
    let steps = workspace.open_built().map(|one| one.steps);
    let agents = agent_names(steps.as_deref().unwrap_or_default());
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
        agents,
    });
    window.open_dialog(cx, move |dialog, _, _| {
        let dialog = match title {
            Some(title) => dialog.title(title),
            None => dialog,
        };
        dialog.pb_0().child(form.clone())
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
    fn keep(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.draft.kind == Kind::Agent {
            self.draft.name = self.name.read(cx).value().to_string();
        }
        if !matches!(self.draft.kind, Kind::Move) {
            self.draft.text = self.text.read(cx).value().to_string();
        }
        let Some(step) = self.draft.step() else {
            return;
        };
        window.close_dialog(cx);
        let (path, place) = (self.slot.path.clone(), self.slot.place);
        // A form can outlive the window's content only while it closes.
        drop(self.workspace.update(cx, |workspace, cx| {
            if let Some(mut automation) = workspace.open_built() {
                put(&mut automation.steps, &path, place, step);
                workspace.change_automation(automation, window, cx);
            }
        }));
    }

    fn agent_choices(&self, cx: &mut Context<Self>) -> AnyElement {
        let by = [AgentKind::Claude, AgentKind::Cursor].map(|by| {
            let button = Button::new(agent_name(by)).label(agent_name(by));
            let button = button.on_click(cx.listener(move |form, _, _, cx| {
                form.draft.by = by;
                cx.notify();
            }));
            (button, self.draft.by == by)
        });
        let access = ACCESS.map(|access| (access_name(access).to_owned(), access));
        let access = choice(
            "step-access",
            access_name(self.draft.access).to_owned(),
            (|draft, access| draft.access = access, access.to_vec()),
            cx,
        );
        div()
            .h_flex()
            .gap_2()
            .child(segmented(by, cx))
            .child(access)
            .into_any_element()
    }

    /// The choices a kind makes besides its words.
    fn choices(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let draft = &self.draft;
        match draft.kind {
            Kind::Agent => Some(self.agent_choices(cx)),
            Kind::If => {
                let agents = self.agents.iter().map(|name| (name.clone(), name.clone()));
                let current = chosen(&draft.name, "Which answer");
                let set = |draft: &mut Draft, name| draft.name = name;
                Some(choice("step-answer", current, (set, agents.collect()), cx))
            }
            Kind::Move => {
                let columns = self.boards.iter().flat_map(|board| {
                    board.columns.iter().map(|column| {
                        let label = format!("{} on {}", column.name, board.name);
                        (label, column.id.clone())
                    })
                });
                let current = column_name(&self.boards, &draft.target);
                let current = chosen(&current, "Which column");
                let set = |draft: &mut Draft, column| draft.target = column;
                Some(choice("step-column", current, (set, columns.collect()), cx))
            }
            Kind::File => {
                let boards = self.boards.iter();
                let boards = boards.map(|board| (board.name.clone(), board.id.clone()));
                let current = board_name(&self.boards, &draft.target);
                let current = chosen(&current, "Which board");
                let set = |draft: &mut Draft, board| draft.target = board;
                let board = choice("step-board", current, (set, boards.collect()), cx);
                let form = cx.entity();
                let urgency = chip("step-priority").label(priority_name(draft.priority));
                let priority = priority_picker(urgency, draft.priority, move |priority, cx| {
                    form.update(cx, |form, cx| {
                        form.draft.priority = priority;
                        cx.notify();
                    });
                });
                let both = div().h_flex().gap_2().child(board).child(priority);
                Some(both.into_any_element())
            }
            Kind::Parallel | Kind::Ask | Kind::Comment | Kind::Run => None,
        }
    }
}

/// What a chip offers, and what choosing one of them sets in the draft.
type Offer<T> = (fn(&mut Draft, T), Vec<(String, T)>);
fn choice<T: Clone + 'static>(
    id: &'static str,
    current: String,
    (set, choices): Offer<T>,
    cx: &mut Context<StepForm>,
) -> AnyElement {
    let form = cx.entity();
    let (labels, values): (Vec<_>, Vec<T>) = choices.into_iter().unzip();
    let chosen = picker(id, current, labels, move |place, _, cx| {
        if let Some(value) = values.get(place).cloned() {
            form.update(cx, |form, cx| {
                set(&mut form.draft, value);
                cx.notify();
            });
        }
    });
    div().child(chosen).into_any_element()
}

fn chosen(current: &str, otherwise: &str) -> String {
    let current = if current.is_empty() {
        otherwise
    } else {
        current
    };
    current.to_owned()
}

impl Render for StepForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let kind = self.draft.kind;
        let name = (kind == Kind::Agent).then(|| div().child(Input::new(&self.name)));
        let text = (kind != Kind::Move).then(|| {
            div()
                .id("step-text")
                .test_support()
                .child(Textarea::new(&self.text))
        });
        let choices = self.choices(cx);
        let keep = create_button("keep-step", "Save step", cx, Self::keep);
        div()
            .v_flex()
            .gap_3()
            .children(name)
            .children(choices)
            .children(text)
            .child(footer(keep, cx))
    }
}
