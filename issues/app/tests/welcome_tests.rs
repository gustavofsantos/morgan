use gpui_kit::component::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext, TestAppContext};
use morgan_issues_app::Welcome;

#[gpui_kit::test]
fn the_field_takes_accented_text(cx: &mut TestAppContext) {
    cx.update(morgan_ui::init);
    let mut view = None;
    let (_, cx) = cx.add_window_view(|window, cx| {
        let welcome = cx.new(|cx| Welcome::new(window, cx));
        view = Some(welcome.clone());
        Root::new(welcome, window, cx)
    });
    cx.update(|window, cx| {
        window.render_frame(cx);
        window.click("field", cx);
        window.input("ação à noite", cx);
    });
    let view = view.expect("the window built the view");
    view.read_with(cx, |welcome, cx| {
        assert_eq!(welcome.typed(cx), "ação à noite");
    });
}
