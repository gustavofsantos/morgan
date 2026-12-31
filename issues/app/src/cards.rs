//! An issue as a card on the board or a row in the list.

use morgan_issues_model::{Card, IssueKey, Priority, ProjectSummary};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Icon, StyledExt};
use morgan_ui::kit::{
    AppContext, Context, Div, InteractiveElement, IntoElement, ParentElement, Render, SharedString,
    Styled, TestSupportExt, Window, div, px, rems,
};
use morgan_ui::{icon, layout::muted};

use crate::Workspace;
use crate::column_mark::mark_icon;
use crate::project_mark::project_column;
use crate::text::priority_name;
use crate::workspace::Screen;

/// The mark of a priority, for a menu entry. Only urgent has a colour.
pub(crate) fn priority_icon(priority: Priority, cx: &morgan_ui::kit::App) -> Icon {
    let name = match priority {
        Priority::Urgent => "warning-diamond",
        Priority::High => "cell-signal-high",
        Priority::Medium => "cell-signal-medium",
        Priority::Low => "cell-signal-low",
        Priority::None => "ellipsis",
    };
    let color = if priority == Priority::Urgent {
        cx.theme().danger
    } else {
        cx.theme().muted_foreground
    };
    icon(name).size_4().text_color(color)
}

/// The mark on a card, a row or the side of an issue. Signal bars stand on the full set drawn
/// faintly, so that how many are missing is read too.
pub(crate) fn priority_sign(priority: Priority, cx: &morgan_ui::kit::App) -> Div {
    let bars = matches!(priority, Priority::High | Priority::Medium | Priority::Low);
    let faint = cx.theme().muted_foreground.opacity(0.25);
    let track = bars.then(|| {
        let full = icon("cell-signal-full").size_4().text_color(faint);
        div().absolute().top_0().left_0().child(full)
    });
    div().relative().size_4().flex_none().children(track).child(
        div()
            .absolute()
            .top_0()
            .left_0()
            .child(priority_icon(priority, cx)),
    )
}

/// What travels with the pointer while a card is dragged.
#[derive(Clone)]
pub(crate) struct DraggedCard {
    pub key: IssueKey,
    pub title: SharedString,
}

impl Render for DraggedCard {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .w_64()
            .p_3()
            .rounded(cx.theme().radius)
            .border_1()
            .border_color(cx.theme().border)
            .bg(cx.theme().popover)
            .shadow_md()
            .text_sm()
            .child(self.title.clone())
    }
}

fn open_button(id: String, key: IssueKey, cx: &mut Context<Workspace>) -> Button {
    Button::new(SharedString::from(id)).on_click(cx.listener(move |this, _, window, cx| {
        this.open(Screen::Issue(key), window, cx);
    }))
}

/// Says that an automation waits for the owner's answer about the issue.
fn waiting_note(key: IssueKey, cx: &morgan_ui::kit::App) -> impl IntoElement + use<> {
    let color = cx.theme().warning;
    div()
        .id(SharedString::from(format!("waiting-{key}")))
        .test_support()
        .h_flex()
        .flex_none()
        .items_center()
        .gap_1p5()
        .text_xs()
        .text_color(color)
        .child(icon("question").size_4().text_color(color))
        .child(WAITING)
}

const WAITING: &str = "Waiting for your answer";

/// A button, so the keyboard reaches it.
pub(crate) fn board_card(card: &Card, waiting: bool, cx: &mut Context<Workspace>) -> Button {
    let ranked = card.priority != Priority::None;
    let content = div()
        .v_flex()
        .w_full()
        .gap_2()
        .child(
            div()
                .h_flex()
                .justify_between()
                .items_center()
                .child(muted(card.key.to_string(), cx))
                .children(ranked.then(|| priority_sign(card.priority, cx))),
        )
        .child(
            div()
                .whitespace_normal()
                .text_base()
                .font_semibold()
                .child(card.title.clone()),
        )
        .children(waiting.then(|| waiting_note(card.key, cx)));
    let said = if waiting {
        format!(", {WAITING}")
    } else {
        String::new()
    };
    open_button(format!("card-{}", card.key), card.key, cx)
        .outline()
        .w_full()
        .h_auto()
        .p_3()
        .bg(cx.theme().popover)
        .border_color(cx.theme().transparent)
        .accessibility_label(format!(
            "{} {}, {}{said}",
            card.key,
            card.title,
            priority_name(card.priority)
        ))
        .child(content)
}

pub(crate) fn list_row(
    card: &Card,
    projects: &[ProjectSummary],
    waiting: bool,
    cx: &mut Context<Workspace>,
) -> Button {
    let key = muted(card.key.to_string(), cx).text_xs();
    let content = div()
        .h_flex()
        .w_full()
        .gap_2p5()
        .items_center()
        // A row with no priority keeps the place, so that the keys stay in one line.
        .child(if card.priority == Priority::None {
            div().size_4().flex_none()
        } else {
            priority_sign(card.priority, cx)
        })
        .child(div().w(rems(3.625)).child(key))
        .child(mark_icon(card.mark))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .font_medium()
                .child(card.title.clone()),
        )
        .children(waiting.then(|| waiting_note(card.key, cx)))
        .children(project_column(card.project.as_deref(), projects, cx));
    open_button(format!("row-{}", card.key), card.key, cx)
        .ghost()
        .w_full()
        .h_9()
        .px_4()
        .rounded(px(0.))
        .child(content)
}

/// Starts dragging a card: the preview follows the pointer.
pub(crate) fn preview(
    card: &DraggedCard,
    cx: &mut morgan_ui::kit::App,
) -> morgan_ui::kit::Entity<DraggedCard> {
    let card = card.clone();
    cx.new(|_| card)
}
