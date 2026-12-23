use gpui_kit::{App, AppContext, Context, Render, TaskExt, TitlebarOptions, Window, WindowOptions};

/// Starts an app with one window showing the view `build` returns. Closing it quits.
pub fn run<V: Render>(
    title: &'static str,
    app_id: &'static str,
    build: impl FnOnce(&mut Window, &mut Context<V>) -> V + 'static,
) {
    gpui_kit::application()
        .with_assets(crate::Assets)
        .run(move |cx: &mut App| {
            crate::init(cx);
            cx.on_window_closed(|cx, _| {
                if cx.windows().is_empty() {
                    cx.quit();
                }
            })
            .detach();
            let options = WindowOptions {
                titlebar: Some(TitlebarOptions {
                    title: Some(title.into()),
                    ..Default::default()
                }),
                // What Linux desktops match against the installed .desktop file.
                app_id: Some(app_id.to_owned()),
                ..Default::default()
            };
            gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| build(window, cx)))
                .detach_and_log_err(cx);
            cx.activate(true);
        });
}
