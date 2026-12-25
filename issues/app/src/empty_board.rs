//! What a board with no issues shows in place of its columns.

use morgan_ui::button::primary;
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, StatefulInteractiveElement, Styled,
    TestSupportExt, Window, div,
};

use crate::sea_scene::SeaScene;
use crate::{Workspace, dialogs};

pub(crate) fn empty_board(
    window: &mut Window,
    cx: &mut Context<Workspace>,
) -> impl IntoElement + use<> {
    let scene = window.use_keyed_state("sea-scene", cx, |_, cx| SeaScene::new(cx));
    let file = primary("add-issue")
        .mt_2()
        .label("New issue")
        .on_click(cx.listener(|this, _, window, cx| dialogs::new_issue(this, window, cx)));
    div()
        .id("empty-board")
        .test_support()
        .v_flex()
        .flex_1()
        .min_h_0()
        .overflow_y_scroll()
        .items_center()
        .justify_center()
        .gap_1p5()
        .p_3()
        .pb_12()
        .text_center()
        .child(div().pb_4().child(scene))
        .child(div().font_semibold().child("No issues yet"))
        .child(file)
}
