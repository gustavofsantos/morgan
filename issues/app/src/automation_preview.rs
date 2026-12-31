//! What a run would do on an issue, in words. Nothing is changed and no agent is called.

use morgan_issues_model::{Card, IssueKey};
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::{Context, IntoElement, ParentElement, Styled, div, rems};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::picker::picker;

impl Workspace {
    pub(crate) fn render_preview(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let cards: &[Card] = &self.data.everything;
        let names: Vec<String> = cards
            .iter()
            .map(|card| format!("{} {}", card.key, card.title))
            .collect();
        let keys: Vec<IssueKey> = cards.iter().map(|card| card.key).collect();
        let current = self
            .plan_issue
            .map_or_else(|| "Choose an issue".to_owned(), |key| key.to_string());
        let view = cx.entity();
        let issue = picker("preview-issue", current, names, move |place, window, cx| {
            if let Some(&key) = keys.get(place) {
                view.update(cx, |this, cx| {
                    this.plan_issue = Some(key);
                    this.refresh(window, cx);
                });
            }
        });
        let lines = self.data.automations.plan.iter();
        // What keeps it from running is said at the top of the page.
        let lines = lines.filter(|line| !line.starts_with("Not ready: "));
        let steps: Vec<_> = lines
            .map(|line| {
                let text = line.trim_start();
                let depth = (line.len() - text.len()) / 2;
                let indent = u16::try_from(depth).map_or(0., f32::from) * 1.5;
                div().pl(rems(indent)).child(text.to_owned())
            })
            .collect();
        let quiet = self
            .plan_issue
            .is_some()
            .then(|| muted("Nothing is changed and no agent is called", cx));
        let heading = div()
            .h_flex()
            .items_center()
            .justify_between()
            .child(div().font_semibold().child("What would happen"))
            .child(issue);
        div()
            .v_flex()
            .gap_2()
            .child(heading)
            .children(quiet)
            .children(steps)
    }
}
