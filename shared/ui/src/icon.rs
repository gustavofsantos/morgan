use gpui_kit::component::Icon;

/// A Phosphor icon the Kit has no name for, by its file name in `assets/icons`.
#[must_use]
pub fn icon(name: &str) -> Icon {
    Icon::empty().path(format!("icons/{name}.svg"))
}
