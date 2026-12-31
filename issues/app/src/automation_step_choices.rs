//! What a step's dialog offers to choose, by its kind.

use morgan_issues_model::{Access, AgentKind};
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, Styled, div};
use morgan_ui::segmented;

use crate::automation_step_draft::{Draft, Kind};
use crate::automation_step_form::StepForm;
use crate::automation_step_words::{
    access_name, agent_name, board_name, column_name, move_choices,
};
use crate::dialogs::chip;
use crate::picker::picker;
use crate::priority_picker::priority_picker;
use crate::text::priority_name;

const ACCESS: [Access; 3] = [Access::ReadCode, Access::EditCode, Access::RunCommands];

impl StepForm {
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
    pub(crate) fn choices(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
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
                let columns = move_choices(&self.boards, &self.trigger);
                let current = if draft.target.is_empty() {
                    String::new()
                } else {
                    column_name(&self.boards, &self.trigger, &draft.target)
                };
                let current = chosen(&current, "Which column");
                let set = |draft: &mut Draft, column| draft.target = column;
                Some(choice("step-column", current, (set, columns), cx))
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
