use gpui_kit::{
    App, AppContext, Context, Render, TaskExt, TitlebarOptions, Window, WindowOptions, point, px,
};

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
            // On macOS the app draws up to the top edge, around the traffic lights, and moves
            // the window itself. Elsewhere the system keeps its own title bar.
            let own_bar = cfg!(target_os = "macos");
            let options = WindowOptions {
                titlebar: Some(TitlebarOptions {
                    title: Some(title.into()),
                    appears_transparent: own_bar,
                    traffic_light_position: own_bar.then(|| point(px(16.), px(18.))),
                }),
                app_owns_titlebar_drag: own_bar,
                // What Linux desktops match against the installed .desktop file.
                app_id: Some(app_id.to_owned()),
                ..Default::default()
            };
            gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| build(window, cx)))
                .detach_and_log_err(cx);
            cx.activate(true);
        });
}
