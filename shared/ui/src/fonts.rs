use std::borrow::Cow;

use gpui_kit::App;

pub(crate) const SANS: &str = "Manrope";
pub(crate) const MONO: &str = "JetBrains Mono";

/// Registers the bundled fonts (SIL Open Font License, see `assets/fonts`).
pub(crate) fn load(cx: &mut App) {
    let fonts: [&[u8]; 6] = [
        include_bytes!("../assets/fonts/Manrope-Regular.ttf"),
        include_bytes!("../assets/fonts/Manrope-Medium.ttf"),
        include_bytes!("../assets/fonts/Manrope-SemiBold.ttf"),
        include_bytes!("../assets/fonts/Manrope-Bold.ttf"),
        include_bytes!("../assets/fonts/JetBrainsMono-Regular.ttf"),
        include_bytes!("../assets/fonts/JetBrainsMono-Bold.ttf"),
    ];
    let fonts = fonts.into_iter().map(Cow::Borrowed).collect();
    if let Err(error) = cx.text_system().add_fonts(fonts) {
        eprintln!("morgan-ui: could not load the bundled fonts: {error}");
    }
}
