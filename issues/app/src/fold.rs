//! The title of a section that opens and closes.

use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{Icon, IconName, Sizable, StyledExt};
use morgan_ui::kit::{Context, Div, ParentElement, SharedString, Styled, div};

use crate::issue::{Folded, IssuePage};

pub(crate) fn fold_title(
    id: &'static str,
    title: impl Into<SharedString>,
    closed: bool,
    flip: fn(&mut Folded),
    cx: &mut Context<IssuePage>,
) -> Div {
    let chevron = if closed {
        IconName::ChevronRight
    } else {
        IconName::ChevronDown
    };
    let button = Button::new(id)
        .ghost()
        .mx_neg_2p5()
        .child(
            div()
                .h_flex()
                .gap_1p5()
                .font_semibold()
                .child(title.into())
                .child(Icon::new(chevron).xsmall()),
        )
        .on_click(cx.listener(move |this, _, _, cx| {
            flip(&mut this.folded);
            cx.notify();
        }));
    div().h_flex().child(button)
}
