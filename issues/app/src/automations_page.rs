//! The list of automations: what each is called, what starts it and what is wrong with it.

use morgan_issues_model::AutomationSummary;
use morgan_ui::button::primary;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::{danger, muted, page};

use crate::Workspace;
use crate::automation_saving::name_automation;
use crate::automation_words::starts;

impl Workspace {
    pub(crate) fn render_automations(&self, cx: &mut Context<Self>) -> AnyElement {
        let heading = div().text_2xl().font_semibold().child("Automations");
        let rows: Vec<_> = self
            .data
            .automations
            .all
            .iter()
            .map(|one| self.automation_row(one, cx))
            .collect();
        let empty = rows.is_empty().then(|| muted("No automations yet", cx));
        let new = primary("new-automation")
            .label("New automation")
            .on_click(cx.listener(|this, _, window, cx| name_automation(this, None, window, cx)));
        let heading = div()
            .h_flex()
            .items_center()
            .justify_between()
            .child(heading)
            .child(new);
        let list = div().v_flex().gap_1().children(rows).children(empty);
        page("automations", div().child(heading).child(list))
    }

    fn automation_row(
        &self,
        one: &AutomationSummary,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let id = one.id.clone();
        let when = one.when.as_ref();
        let when = when.map(|when| {
            muted(
                starts(when, &self.data.boards, &self.data.automations.boards),
                cx,
            )
        });
        let wrong = if one.problems > 0 {
            Some(danger("Not ready", cx))
        } else {
            one.changed.then(|| danger("Changed, turn it on again", cx))
        };
        let content = div()
            .h_flex()
            .w_full()
            .items_center()
            .gap_3()
            .text_color(cx.theme().foreground)
            .child(div().flex_1().min_w_0().truncate().child(one.name.clone()))
            .children(wrong)
            .children(when);
        Button::new(SharedString::from(format!("automation-{id}")))
            .ghost()
            .large()
            .w_full()
            .accessibility_label(one.name.clone())
            .child(content)
            .on_click(cx.listener(move |this, _, window, cx| {
                this.open_automation(id.clone(), window, cx);
            }))
    }
}
