//! What a search finds by its name: whiteboards and automations.

use morgan_issues_model::{AutomationOp, Command, Read, Reply};
use morgan_ui::icon;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{App, ParentElement, SharedString, Styled, div};

use crate::Backend;
use crate::workspace::Screen;

#[derive(Clone)]
pub(crate) struct Named {
    pub(crate) screen: Screen,
    pub(crate) id: String,
    pub(crate) name: String,
}

/// Those whose name holds the text.
pub(crate) fn named(backend: &dyn Backend, text: &str) -> Vec<Named> {
    let wanted = text.trim().to_lowercase();
    let mut found = Vec::new();
    let mut hold = |screen, id: String, name: String| {
        if name.to_lowercase().contains(&wanted) {
            found.push(Named { screen, id, name });
        }
    };
    // Either list failing leaves the issues to be found.
    if let Ok(Reply::Whiteboards(all)) = backend.send(Command::Read(Read::Whiteboards)) {
        for one in all {
            hold(Screen::Whiteboard, one.id, one.name);
        }
    }
    if let Ok(Reply::Automations(all)) = backend.send(Command::Automation(AutomationOp::List)) {
        for one in all {
            hold(Screen::Automation, one.id, one.name);
        }
    }
    found
}

/// Its row among the results.
pub(crate) fn named_result(one: &Named, cx: &App) -> Button {
    let (kind, sign) = if one.screen == Screen::Whiteboard {
        ("whiteboard", "frame")
    } else {
        ("automation", "lightning")
    };
    let content = div()
        .h_flex()
        .w_full()
        .gap_2()
        .child(icon(sign).small().text_color(cx.theme().muted_foreground))
        .child(div().flex_1().min_w_0().truncate().child(one.name.clone()));
    Button::new(SharedString::from(format!("hit-{kind}-{}", one.id)))
        .ghost()
        .small()
        .w_full()
        .accessibility_label(one.name.clone())
        .child(content)
}
