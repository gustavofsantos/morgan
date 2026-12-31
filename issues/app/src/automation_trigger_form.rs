//! The dialog that says what starts an automation.

use morgan_issues_model::{BoardView, Trigger, Weekday};
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{
    AppContext, Context, Entity, InteractiveElement, IntoElement, ParentElement, Render, Styled,
    TestSupportExt, WeakEntity, Window, div,
};
use morgan_ui::layout::danger;
use morgan_ui::segmented;

use crate::Workspace;
use crate::automation_losses::{keep_footer, warns_first};
use crate::automation_step_words::board_name;
use crate::picker::picker;

const DAYS: [Weekday; 7] = [
    Weekday::Mon,
    Weekday::Tue,
    Weekday::Wed,
    Weekday::Thu,
    Weekday::Fri,
    Weekday::Sat,
    Weekday::Sun,
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Manual,
    Column,
    Schedule,
}

struct TriggerForm {
    workspace: WeakEntity<Workspace>,
    kind: Kind,
    board: String,
    column: String,
    days: Vec<Weekday>,
    at: Entity<InputState>,
    boards: Vec<BoardView>,
    /// Why it was not saved.
    problem: Option<&'static str>,
    /// Whether the form says that saving removes the file's comments.
    warns: bool,
}

pub(crate) fn edit_trigger(
    workspace: &Workspace,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let Some(automation) = workspace.open_built() else {
        return;
    };
    let owner = cx.weak_entity();
    let (kind, board, column, days, time) = match automation.when {
        Trigger::Manual => (Kind::Manual, String::new(), String::new(), Vec::new(), None),
        Trigger::Column { board, column } => (Kind::Column, board, column, Vec::new(), None),
        Trigger::Schedule { days, at } => {
            (Kind::Schedule, String::new(), String::new(), days, Some(at))
        }
    };
    let at = cx.new(|cx| {
        let input = InputState::new(window, cx).placeholder("16:00");
        input.default_value(time.unwrap_or_default())
    });
    let boards = workspace.data.automations.boards.clone();
    let form = cx.new(|_| TriggerForm {
        workspace: owner,
        kind,
        board,
        column,
        days,
        at,
        boards,
        problem: None,
        warns: workspace.loses_comments(),
    });
    window.open_dialog(cx, move |dialog, _, _| {
        dialog.title("Starts").pb_0().child(form.clone())
    });
}

impl TriggerForm {
    fn trigger(&self, cx: &Context<Self>) -> Option<Trigger> {
        match self.kind {
            Kind::Manual => Some(Trigger::Manual),
            Kind::Column => (!self.column.is_empty()).then(|| Trigger::Column {
                board: self.board.clone(),
                column: self.column.clone(),
            }),
            Kind::Schedule => {
                let at = self.at.read(cx).value().trim().to_owned();
                (!at.is_empty()).then(|| Trigger::Schedule {
                    days: self.days.clone(),
                    at,
                })
            }
        }
    }

    fn keep(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(when) = self.trigger(cx) else {
            self.problem = Some(match self.kind {
                Kind::Column => "Choose a board and a column",
                Kind::Schedule | Kind::Manual => "Type a time, as 16:00",
            });
            cx.notify();
            return;
        };
        if warns_first(&self.workspace, &mut self.warns, cx) {
            return;
        }
        window.close_dialog(cx);
        // A form can outlive the window's content only while it closes.
        drop(self.workspace.update(cx, |workspace, cx| {
            if let Some(mut automation) = workspace.open_built() {
                automation.when = when;
                workspace.change_agreed(automation, window, cx);
            }
        }));
    }

    /// The board and column an issue has to enter.
    fn column_choices(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let form = cx.entity();
        let boards = self.boards.iter();
        let (names, ids): (Vec<_>, Vec<_>) = boards
            .map(|board| (board.name.clone(), board.id.clone()))
            .unzip();
        let shown = if self.board.is_empty() {
            "Which board".to_owned()
        } else {
            board_name(&self.boards, &self.board)
        };
        let board = picker("when-board", shown, names, move |place, _, cx| {
            form.update(cx, |form, cx| {
                if let Some(id) = ids.get(place) {
                    form.board.clone_from(id);
                    form.column.clear();
                    cx.notify();
                }
            });
        });
        let form = cx.entity();
        let columns = self.boards.iter().filter(|board| board.id == self.board);
        let (names, ids): (Vec<_>, Vec<_>) = columns
            .flat_map(|board| &board.columns)
            .map(|column| (column.name.clone(), column.id.clone()))
            .unzip();
        let chosen = ids.iter().position(|id| *id == self.column);
        let chosen = chosen.and_then(|place| names.get(place));
        let shown = chosen.map_or_else(|| "Which column".to_owned(), String::clone);
        let column = picker("when-column", shown, names, move |place, _, cx| {
            form.update(cx, |form, cx| {
                if let Some(id) = ids.get(place) {
                    form.column.clone_from(id);
                    cx.notify();
                }
            });
        });
        div().h_flex().gap_2().child(board).child(column)
    }

    /// A day pressed is one it runs on; none pressed is every day.
    fn schedule_choices(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let days: Vec<_> = DAYS
            .into_iter()
            .map(|day| {
                let name = format!("{day:?}");
                let button = Button::new(gpui_id(day)).label(name);
                let button = button.on_click(cx.listener(move |form, _, _, cx| {
                    if form.days.contains(&day) {
                        form.days.retain(|one| *one != day);
                    } else {
                        form.days.push(day);
                    }
                    cx.notify();
                }));
                (button, self.days.contains(&day))
            })
            .collect();
        div()
            .v_flex()
            .gap_2()
            .child(div().h_flex().child(segmented(days, cx)))
            .child(
                div()
                    .id("when-at")
                    .test_support()
                    .child(Input::new(&self.at)),
            )
    }
}

const fn gpui_id(day: Weekday) -> &'static str {
    match day {
        Weekday::Mon => "day-mon",
        Weekday::Tue => "day-tue",
        Weekday::Wed => "day-wed",
        Weekday::Thu => "day-thu",
        Weekday::Fri => "day-fri",
        Weekday::Sat => "day-sat",
        Weekday::Sun => "day-sun",
    }
}

impl Render for TriggerForm {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let kinds = [
            (Kind::Manual, "starts-manual", "When you run it"),
            (Kind::Column, "starts-column", "Issue enters a column"),
            (Kind::Schedule, "starts-schedule", "At a time"),
        ]
        .map(|(kind, id, label)| {
            let button = Button::new(id).label(label);
            let button = button.on_click(cx.listener(move |form, _, _, cx| {
                form.kind = kind;
                cx.notify();
            }));
            (button, self.kind == kind)
        });
        let column =
            (self.kind == Kind::Column).then(|| self.column_choices(cx).into_any_element());
        let schedule =
            (self.kind == Kind::Schedule).then(|| self.schedule_choices(cx).into_any_element());
        let save = ("keep-trigger", "Save");
        let end = keep_footer(self.warns, save, Self::keep, window, cx);
        div()
            .v_flex()
            .gap_3()
            .child(div().h_flex().child(segmented(kinds, cx)))
            .children(column)
            .children(schedule)
            .children(self.problem.map(|why| danger(why, cx)))
            .child(end)
    }
}
