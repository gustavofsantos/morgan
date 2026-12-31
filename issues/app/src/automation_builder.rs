//! The steps of the open automation, changed where they are read.

use morgan_issues_model::{Automation, Step, Trigger};
use morgan_ui::button::quiet;
use morgan_ui::icon;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, IntoElement, ParentElement, SharedString, Styled, div, rems,
};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::automation_edit::{Branch, ListPath, remove};
use crate::automation_step_draft::{Draft, KINDS, Kind};
use crate::automation_step_form::{Slot, edit_step};
use crate::automation_step_words::{row, row_icon};
use crate::picker::menu;

impl Workspace {
    pub(crate) fn render_builder(
        &self,
        automation: &Automation,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let same = |after: &Automation| {
            after.steps == automation.steps
                && after.when == automation.when
                && after.name == automation.name
        };
        let removed = self.removed_step.as_ref().filter(|(_, after)| same(after));
        let undo = removed.map(|(before, _)| {
            let before = before.clone();
            quiet("undo-remove", cx)
                .small()
                .label("Undo removing the step")
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.removed_step = None;
                    this.change_automation(before.clone(), window, cx);
                }))
        });
        let heading = div()
            .h_flex()
            .items_center()
            .justify_between()
            .child(div().font_semibold().child("Steps"))
            .children(undo);
        let mut rows = Vec::new();
        self.step_list(&mut rows, &automation.steps, &Vec::new(), cx);
        div().v_flex().gap_1().child(heading).children(rows)
    }

    /// The rows of one list, those inside them further in, and the button that adds to it.
    fn step_list(
        &self,
        rows: &mut Vec<AnyElement>,
        steps: &[Step],
        path: &ListPath,
        cx: &mut Context<Self>,
    ) {
        let depth = u16::try_from(path.len()).map_or(0., f32::from) * 1.5;
        for (place, step) in steps.iter().enumerate() {
            let line = self.step_row(step, path, place, cx);
            let line = div().pl(rems(depth)).ml_neg_3().child(line);
            rows.push(line.into_any_element());
            let inside = |branch| {
                let mut inner = path.clone();
                inner.push((place, branch));
                inner
            };
            match step {
                Step::Parallel(together) => {
                    let inner = inside(Branch::Together);
                    self.step_list(rows, together, &inner, cx);
                }
                Step::If(condition) => {
                    rows.push(heading(depth + 1.5, "If it does", cx));
                    let then = inside(Branch::Then);
                    self.step_list(rows, &condition.then, &then, cx);
                    rows.push(heading(depth + 1.5, "Otherwise", cx));
                    let otherwise = inside(Branch::Otherwise);
                    self.step_list(rows, &condition.otherwise, &otherwise, cx);
                }
                Step::Ask(ask) => {
                    rows.push(heading(depth + 1.5, "If you say yes", cx));
                    self.step_list(rows, &ask.yes, &inside(Branch::Yes), cx);
                    rows.push(heading(depth + 1.5, "If you say no", cx));
                    self.step_list(rows, &ask.no, &inside(Branch::No), cx);
                }
                Step::Agent(_)
                | Step::Move(_)
                | Step::Comment(_)
                | Step::File(_)
                | Step::Run(_) => {}
            }
        }
        let together = matches!(path.last(), Some((_, Branch::Together)));
        let add = if together {
            "Add to this group"
        } else {
            "Add step"
        };
        let button = add_button(path, add, cx);
        rows.push(
            div()
                .h_flex()
                .pl(rems(depth))
                .ml_neg_2()
                .child(button)
                .into_any_element(),
        );
    }

    fn step_row(
        &self,
        step: &Step,
        path: &ListPath,
        place: usize,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let key = format!("{}{place}", key(path));
        let trigger = self.open_built().map_or(Trigger::Manual, |one| one.when);
        let (line, detail) = row(step, &self.data.automations.boards, &trigger);
        let detail = detail.map(|detail| muted(detail, cx).truncate());
        let words = div()
            .v_flex()
            .flex_1()
            .min_w_0()
            .child(div().truncate().child(line.clone()))
            .children(detail);
        let content = div()
            .h_flex()
            .w_full()
            .min_w_0()
            .items_start()
            .gap_2()
            .child(div().pt_1().child(icon(row_icon(step)).small()))
            .child(words);
        let (opened, inside) = (step.clone(), path.clone());
        let open = Button::new(SharedString::from(format!("step-{key}")))
            .ghost()
            .h_auto()
            .py_1()
            .flex_1()
            .min_w_0()
            .accessibility_label(line)
            .child(content)
            .on_click(cx.listener(move |this, _, window, cx| {
                let draft = Draft::of(&opened);
                // A group has nothing of its own to write.
                if draft.kind != Kind::Parallel {
                    let slot = Slot {
                        path: inside.clone(),
                        place: Some(place),
                    };
                    edit_step(this, slot, draft, window, cx);
                }
            }));
        let inside = path.clone();
        let delete = Button::new(SharedString::from(format!("remove-{key}")))
            .ghost()
            .small()
            .icon(icon("close"))
            .accessibility_label("Remove step")
            .tooltip("Remove step")
            .on_click(cx.listener(move |this, _, window, cx| {
                if let Some(mut automation) = this.open_built() {
                    let before = automation.clone();
                    remove(&mut automation.steps, &inside, place);
                    this.removed_step = Some((before, automation.clone()));
                    this.change_automation(automation, window, cx);
                }
            }));
        div()
            .h_flex()
            .items_center()
            .gap_2()
            .child(open)
            .child(delete)
    }
}

fn add_button(path: &ListPath, label: &'static str, cx: &mut Context<Workspace>) -> AnyElement {
    let id = SharedString::from(format!("add-{}", key(path)));
    let button = Button::new(id)
        .ghost()
        .small()
        .icon(icon("plus"))
        .label(label);
    let names = KINDS.iter().map(|(_, name)| (*name).to_owned()).collect();
    let (view, path) = (cx.entity(), path.clone());
    menu(button, names, move |choice, window, cx| {
        let Some(&(kind, _)) = KINDS.get(choice) else {
            return;
        };
        let slot = Slot {
            path: path.clone(),
            place: None,
        };
        view.update(cx, |this, cx| {
            if kind == Kind::Parallel {
                // Nothing to ask: the group is filled where it shows.
                if let Some(mut automation) = this.open_built() {
                    let group = Step::Parallel(Vec::new());
                    crate::automation_edit::put(&mut automation.steps, &slot.path, None, group);
                    this.change_automation(automation, window, cx);
                }
            } else {
                edit_step(this, slot, Draft::new(kind), window, cx);
            }
        });
    })
    .into_any_element()
}

/// What tells one list from another in an element's id.
fn key(path: &ListPath) -> String {
    let lists = path.iter().map(|(place, branch)| {
        let branch = match branch {
            Branch::Together => 't',
            Branch::Then => 'h',
            Branch::Otherwise => 'o',
            Branch::Yes => 'y',
            Branch::No => 'n',
        };
        format!("{place}{branch}")
    });
    lists.collect::<Vec<_>>().concat()
}

fn heading(depth: f32, text: &'static str, cx: &Context<Workspace>) -> AnyElement {
    div()
        .pl(rems(depth))
        .child(muted(text, cx))
        .into_any_element()
}
