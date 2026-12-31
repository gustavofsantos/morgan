//! Keeping what the owner builds: every change is written as it is made.

use morgan_issues_model::{Auth, Automation, AutomationOp, Command, Reply, Trigger};
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::{AppContext, Context, Entity, IntoElement, Render, WeakEntity, Window};

use crate::Workspace;
use crate::automation_losses::ask_to_lose_comments;
use crate::dialog_footer::name_form;
use crate::dialogs::{create_button, open_form, submit};

impl Workspace {
    /// The open automation, to change and give to [`Self::change_automation`].
    pub(crate) fn open_built(&self) -> Option<Automation> {
        self.data.automations.open.as_ref()?.automation.clone()
    }

    pub(crate) fn change_automation(
        &mut self,
        automation: Automation,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(report) = &mut self.data.automations.open else {
            return;
        };
        if report.comments {
            ask_to_lose_comments(automation, window, cx);
            return;
        }
        // Shown at once, so that the next change starts from this one.
        report.automation = Some(automation.clone());
        let id = Some(report.id.clone());
        self.save_automation(id, automation, window, cx);
        cx.notify();
    }

    fn save_automation(
        &mut self,
        id: Option<String>,
        automation: Automation,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let new = id.is_none();
        let op = AutomationOp::Save {
            auth: Auth::Owner,
            id,
            automation: Box::new(automation),
        };
        self.send_then(
            Command::Automation(op),
            window,
            cx,
            move |this, reply, window, cx| {
                if let Reply::Automation(report) = reply
                    && new
                {
                    this.open_automation(report.id, window, cx);
                }
            },
        );
    }
}

/// Asks for the one thing a name is needed for: a new automation, or renaming the open one.
struct NameForm {
    workspace: WeakEntity<Workspace>,
    name: Entity<InputState>,
    /// Whether the open one is renamed, rather than a new one made.
    renaming: bool,
}

/// Renames the open automation when `current` is its name, else makes a new one.
pub(crate) fn name_automation(
    current: Option<String>,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) {
    let owner = cx.weak_entity();
    let renaming = current.is_some();
    let name = cx.new(|cx| {
        let input = InputState::new(window, cx).placeholder("Automation name");
        input.default_value(current.unwrap_or_default())
    });
    let form = cx.new(|_| NameForm {
        workspace: owner,
        name: name.clone(),
        renaming,
    });
    open_form(None, form, &name, window, cx);
}

impl NameForm {
    fn keep(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let renaming = self.renaming;
        let Some(name) = submit(&self.name, window, cx) else {
            return;
        };
        // A form can outlive the window's content only while it closes.
        drop(self.workspace.update(cx, |workspace, cx| {
            if renaming {
                // Applied to the automation as it is now, not as the dialog found it.
                if let Some(mut automation) = workspace.open_built() {
                    automation.name = name;
                    workspace.change_automation(automation, window, cx);
                }
            } else {
                let automation = Automation {
                    name,
                    enabled: false,
                    when: Trigger::Manual,
                    steps: Vec::new(),
                };
                workspace.save_automation(None, automation, window, cx);
            }
        }));
    }
}

impl Render for NameForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let label = if self.renaming {
            "Rename"
        } else {
            "Create automation"
        };
        let keep = create_button("keep-name", label, cx, Self::keep);
        name_form(&self.name, keep, cx)
    }
}
