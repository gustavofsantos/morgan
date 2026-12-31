//! The days and the time of a trigger that waits for them.

use morgan_issues_model::Weekday;
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::input::Input;
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, Styled, TestSupportExt, div,
};
use morgan_ui::layout::muted;
use morgan_ui::segmented;

use crate::automation_trigger_form::TriggerForm;

const DAYS: [Weekday; 7] = [
    Weekday::Mon,
    Weekday::Tue,
    Weekday::Wed,
    Weekday::Thu,
    Weekday::Fri,
    Weekday::Sat,
    Weekday::Sun,
];

impl TriggerForm {
    /// A day pressed is one it runs on; none pressed is every day.
    pub(crate) fn schedule_choices(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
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
            .child(muted("Time, as 16:00", cx))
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
