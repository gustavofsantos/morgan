use morgan_ui::kit::component::input::{Input, InputState};
use morgan_ui::kit::component::{ActiveTheme, StyledExt};
use morgan_ui::kit::{
    AppContext, Context, Entity, InteractiveElement, IntoElement, ParentElement, Render, Styled,
    TestSupportExt, Window, div, px,
};

/// The first window: a title and a field to check that accents can be typed.
pub struct Welcome {
    field: Entity<InputState>,
}

impl Welcome {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let field = cx.new(|cx| {
            InputState::new(window, cx).placeholder("Type something with accents: ação, à, ü")
        });
        cx.observe(&field, |_, _, cx| cx.notify()).detach();
        Self { field }
    }

    pub fn typed(&self, cx: &morgan_ui::kit::App) -> String {
        self.field.read(cx).value().to_string()
    }
}

impl Render for Welcome {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .v_flex()
            .size_full()
            .items_center()
            .justify_center()
            .gap_3()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .child(div().text_xl().font_semibold().child("Morgan Issues"))
            .child(
                div()
                    .id("field")
                    .test_support()
                    .w(px(360.))
                    .child(Input::new(&self.field)),
            )
            .child(
                div()
                    .text_color(cx.theme().muted_foreground)
                    .child(format!("You typed: {}", self.typed(cx))),
            )
    }
}
