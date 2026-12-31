//! The dialogs of a project's page: each asks for one line.

use morgan_issues_model::{Repo, WorkspaceOp};
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::{AppContext, Context, Entity, IntoElement, Render, WeakEntity, Window};

use crate::dialogs::{Enter, create_button, one_field, open_form, submit};
use crate::project_page::ProjectPage;

/// What a dialog asks for, and what is done with the answer.
#[derive(Clone, Copy)]
pub(crate) struct Question {
    title: &'static str,
    placeholder: &'static str,
    button: &'static str,
    label: &'static str,
    answer: fn(&mut ProjectPage, String, &mut Context<ProjectPage>),
}

pub(crate) const REPOSITORY: Question = Question {
    title: "Add repository",
    placeholder: "owner/name or a git address",
    button: "confirm-repo",
    label: "Add repository",
    answer: |page, url, cx| {
        let repo = Repo {
            name: String::new(),
            url,
        };
        page.configure(|setup| setup.repos.push(repo), cx);
    },
};

pub(crate) const WORKSPACE: Question = Question {
    title: "New workspace",
    placeholder: "Workspace name",
    button: "confirm-workspace",
    label: "Create workspace",
    answer: |page, name, cx| {
        let Some(project) = &page.project else {
            return;
        };
        cx.emit(WorkspaceOp::Create {
            project: Some(project.id.clone()),
            issue: None,
            name: Some(name),
        });
    },
};

struct Asking {
    page: WeakEntity<ProjectPage>,
    text: Entity<InputState>,
    question: Question,
}

pub(crate) fn ask(question: Question, window: &mut Window, cx: &mut Context<ProjectPage>) {
    let page = cx.weak_entity();
    let text = cx.new(|cx| InputState::new(window, cx).placeholder(question.placeholder));
    let form = cx.new(|_| Asking {
        page,
        text: text.clone(),
        question,
    });
    open_form(Some(question.title), form, &text, window, cx);
}

impl Asking {
    fn confirm(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(text) = submit(&self.text, window, cx) else {
            return;
        };
        let answer = self.question.answer;
        // The page can be gone only while the window closes.
        drop(self.page.update(cx, |page, cx| answer(page, text, cx)));
    }
}

impl Enter for Asking {
    fn enter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.confirm(window, cx);
    }
}

impl Render for Asking {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let confirm = create_button(self.question.button, self.question.label, cx, Self::confirm);
        one_field(&self.text, confirm, cx)
    }
}
