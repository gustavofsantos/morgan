use gpui_kit::component::{Theme, ThemeColor};
use gpui_kit::{Anchor, App, Hsla, px, rgb};

use crate::{fonts, palette};

pub(crate) fn apply(cx: &mut App) {
    Theme::update(cx, |theme| {
        theme.font_family = fonts::SANS.into();
        theme.mono_font_family = fonts::MONO.into();
        // The window's rem: text, icons and spacing all grow with it. Smaller reads tiny beside
        // the system's own controls on macOS.
        theme.font_size = px(16.);
        theme.radius = px(8.);
        theme.radius_lg = px(12.);
        // A window that draws its own frame, as on GNOME, has the desktop's round corners.
        theme.window_radius = px(12.);
        // Notices stay out of the way of the menus, which open at the top right.
        theme.notification.placement = Anchor::BottomRight;
        surfaces(&mut theme.colors);
        actions(&mut theme.colors);
    });
}

/// What a state sign's colour means.
#[derive(Clone, Copy)]
pub enum Tone {
    Faint,
    Idle,
    Active,
    Waiting,
    Good,
    Finished,
}

#[must_use]
pub fn tone_color(tone: Tone) -> Hsla {
    let hex = palette::TONES.get(tone as usize);
    color(hex.copied().unwrap_or_default())
}

/// The colour of the mark at `index`; past the last one they start over.
#[must_use]
pub fn tag_color(index: usize) -> Hsla {
    let hex = palette::TAGS.iter().cycle().nth(index);
    color(hex.copied().unwrap_or_default())
}

/// The paper at `index` (white, yellow, blue, green, pink, purple) and the colour of its border.
#[must_use]
pub fn paper(index: usize) -> (Hsla, Hsla) {
    let fill = palette::PAPERS
        .get(index)
        .copied()
        .unwrap_or(palette::SURFACE);
    let edge = palette::PAPER_EDGES
        .get(index)
        .copied()
        .unwrap_or(palette::BORDER);
    (color(fill), color(edge))
}

fn color(hex: u32) -> Hsla {
    rgb(hex).into()
}

fn surfaces(colors: &mut ThemeColor) {
    colors.background = color(palette::BACKGROUND);
    colors.foreground = color(palette::FG);
    colors.popover = color(palette::SURFACE);
    colors.popover_foreground = color(palette::FG_BODY);
    colors.sidebar = color(palette::SIDEBAR);
    colors.sidebar_foreground = color(palette::FG_BODY);
    colors.sidebar_border = color(palette::LINE);
    colors.table_head = color(palette::SURFACE_SUBTLE);
    colors.muted = color(palette::SURFACE_ACTIVE);
    colors.muted_foreground = color(palette::FG_MUTED);
    colors.border = color(palette::BORDER);
    colors.input = color(palette::BORDER);
    colors.accent = color(palette::SURFACE_ACTIVE);
    colors.accent_foreground = color(palette::FG);
    colors.secondary = color(palette::SURFACE_ACTIVE);
    colors.secondary_hover = color(palette::LINE);
    colors.secondary_active = color(palette::BORDER);
    colors.secondary_foreground = color(palette::FG);
}

fn actions(colors: &mut ThemeColor) {
    // What the Kit fills when something is on, such as a checkbox. Buttons have their own below.
    colors.primary = color(palette::ACCENT);
    colors.primary_hover = color(palette::ACCENT);
    colors.primary_active = color(palette::ACCENT);
    colors.primary_foreground = color(palette::SURFACE);
    colors.button_primary = color(palette::FG);
    colors.button_primary_hover = color(palette::FG_BODY);
    colors.button_primary_active = color(palette::FG);
    colors.button_primary_foreground = color(palette::SURFACE);
    colors.button_danger = color(palette::DANGER);
    colors.button_danger_hover = color(palette::DANGER_HOVER);
    colors.button_danger_active = color(palette::DANGER_HOVER);
    colors.button_danger_foreground = color(palette::SURFACE);
    // A chosen chip.
    colors.button_info = color(palette::ACCENT);
    colors.button_info_hover = color(palette::ACCENT);
    colors.button_info_active = color(palette::ACCENT);
    colors.button_info_foreground = color(palette::SURFACE);
    colors.ring = color(palette::ACCENT);
    colors.link = color(palette::ACCENT);
    colors.caret = color(palette::FG);
    colors.danger = color(palette::DANGER);
    colors.warning = color(palette::WARN);
}
