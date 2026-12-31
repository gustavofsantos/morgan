//! A whiteboard: text, boxes and notes on an endless surface, and arrows between boxes.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Whiteboard {
    pub id: String,
    pub name: String,
    /// The projects it is about; it may be about none.
    #[serde(default)]
    pub projects: Vec<String>,
    #[serde(default)]
    pub items: Vec<WhiteboardItem>,
    /// Arrows from a box to another.
    #[serde(default)]
    pub links: Vec<WhiteboardLink>,
    /// The number of the last item made, so that no id is given twice.
    #[serde(default)]
    pub last_item: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhiteboardItem {
    /// Such as `b1` or `n2`: the first letter says the kind.
    pub id: String,
    pub kind: ItemKind,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub color: ItemColor,
    #[serde(default)]
    pub text: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemKind {
    /// Text with a border, which arrows can join.
    #[default]
    Box,
    /// A sticky note.
    Note,
    /// Text by itself.
    Text,
}

/// The most characters an item holds.
pub const ITEM_TEXT_MAX: usize = 2_000;

/// About how many characters a line of a text item holds, and how high one is.
const LINE_CHARS: usize = 24;
const LINE_HEIGHT: u32 = 28;

impl ItemKind {
    /// How wide and high a new one holding `text` is. A text grows with what it says, so that
    /// what is put under it does not cover it; boxes and notes keep their size.
    #[must_use]
    pub fn size_holding(self, text: &str) -> (u32, u32) {
        let (width, height) = self.size();
        if self != Self::Text {
            return (width, height);
        }
        let lines = text
            .lines()
            .map(|line| line.chars().count().div_ceil(LINE_CHARS).max(1));
        let lines = u32::try_from(lines.sum::<usize>()).unwrap_or(u32::MAX);
        let written = lines.saturating_mul(LINE_HEIGHT).saturating_add(8);
        (width, written.max(height))
    }

    /// How wide and high a new one is.
    #[must_use]
    pub fn size(self) -> (u32, u32) {
        match self {
            Self::Box => (200, 90),
            Self::Note => (180, 130),
            Self::Text => (240, 40),
        }
    }

    #[must_use]
    pub fn word(self) -> &'static str {
        match self {
            Self::Box => "box",
            Self::Note => "note",
            Self::Text => "text",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemColor {
    #[default]
    White,
    Yellow,
    Blue,
    Green,
    Pink,
    Purple,
}

impl ItemColor {
    pub const ALL: [Self; 6] = [
        Self::White,
        Self::Yellow,
        Self::Blue,
        Self::Green,
        Self::Pink,
        Self::Purple,
    ];

    #[must_use]
    pub fn word(self) -> &'static str {
        match self {
            Self::White => "white",
            Self::Yellow => "yellow",
            Self::Blue => "blue",
            Self::Green => "green",
            Self::Pink => "pink",
            Self::Purple => "purple",
        }
    }
}

impl std::str::FromStr for ItemColor {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        Self::ALL
            .into_iter()
            .find(|color| color.word() == text)
            .ok_or_else(|| {
                let words = Self::ALL.map(Self::word).join(", ");
                format!("`{text}` is not a colour: {words}")
            })
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhiteboardLink {
    pub from: String,
    pub to: String,
}

/// A whiteboard as a list shows it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhiteboardSummary {
    pub id: String,
    pub name: String,
    pub projects: Vec<String>,
}
