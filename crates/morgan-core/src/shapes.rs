//! Board shapes (#155): the one table of shape types, the style palette, and the rules for a
//! shape's `style`. A shape is a board item in the op log (a `shape` record), not a component: it
//! has no content doc, so its text is a field of its own. The UI mirrors this table in
//! `ui/src/board/shapes.ts`; add a type to both.

use serde_json::{Map, Value};

/// One shape type: its name in the `shape` field and the size a new one takes.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ShapeSpec {
    pub name: &'static str,
    pub width: f64,
    pub height: f64,
}

/// Every shape type, in the order the picker shows them. The first is the default.
pub const SHAPES: &[ShapeSpec] = &[
    ShapeSpec {
        name: "rectangle",
        width: 160.0,
        height: 100.0,
    },
    ShapeSpec {
        name: "rounded",
        width: 160.0,
        height: 100.0,
    },
    ShapeSpec {
        name: "ellipse",
        width: 160.0,
        height: 100.0,
    },
    ShapeSpec {
        name: "diamond",
        width: 160.0,
        height: 120.0,
    },
    ShapeSpec {
        name: "triangle",
        width: 140.0,
        height: 120.0,
    },
    ShapeSpec {
        name: "parallelogram",
        width: 180.0,
        height: 100.0,
    },
    ShapeSpec {
        name: "cylinder",
        width: 120.0,
        height: 140.0,
    },
    ShapeSpec {
        name: "sticky",
        width: 140.0,
        height: 140.0,
    },
];

/// The shape type a new shape takes when none is named.
pub const DEFAULT_SHAPE: &str = "rectangle";

/// The spec of a shape type, or `None` for a type this build does not know.
pub fn shape(name: &str) -> Option<&'static ShapeSpec> {
    SHAPES.iter().find(|spec| spec.name == name)
}

/// Palette entries a `fill` or `stroke` may name. Each is a design token pair (docs/design.md,
/// "Shape palette"); `fill` also accepts `none`.
pub const PALETTE: &[&str] = &[
    "neutral", "grey", "blue", "teal", "green", "yellow", "orange", "red", "purple",
];

/// The dash patterns of a stroke.
pub const DASHES: &[&str] = &["solid", "dashed", "dotted"];

/// Stroke widths in world pixels, thinnest first.
pub const STROKE_WIDTHS: &[f64] = &[1.0, 2.0, 4.0, 6.0];

/// The lowest opacity a shape may take; fully transparent shapes cannot be found again.
pub const MIN_OPACITY: f64 = 0.1;

fn named(value: &Value, allowed: &[&str], extra: Option<&str>) -> bool {
    value
        .as_str()
        .is_some_and(|name| allowed.contains(&name) || extra == Some(name))
}

/// Checks one key of a shape's `style`; `Err` names what is wrong with its value.
fn check_style_value(key: &str, value: &Value) -> Result<(), String> {
    let ok = match key {
        "fill" => named(value, PALETTE, Some("none")),
        "stroke" => named(value, PALETTE, None),
        "dash" => named(value, DASHES, None),
        "stroke_width" => value
            .as_f64()
            .is_some_and(|width| STROKE_WIDTHS.contains(&width)),
        "opacity" => value
            .as_f64()
            .is_some_and(|opacity| (MIN_OPACITY..=1.0).contains(&opacity)),
        _ => return Err(format!("{key} is not a style key")),
    };
    if ok {
        return Ok(());
    }
    Err(match key {
        "fill" => format!("fill must be none or one of {}", PALETTE.join(", ")),
        "stroke" => format!("stroke must be one of {}", PALETTE.join(", ")),
        "dash" => format!("dash must be one of {}", DASHES.join(", ")),
        "stroke_width" => format!("stroke_width must be one of {STROKE_WIDTHS:?}"),
        _ => format!("opacity must be from {MIN_OPACITY} to 1"),
    })
}

/// Checks a shape's `style` object (`null` unsets it): only the keys above, each with a value
/// from its set. Returns the first problem as a message.
pub fn check_style(value: &Value) -> Result<(), String> {
    if value.is_null() {
        return Ok(());
    }
    let Some(style) = value.as_object() else {
        return Err("must be an object".to_owned());
    };
    check_style_keys(style)
}

fn check_style_keys(style: &Map<String, Value>) -> Result<(), String> {
    style
        .iter()
        .try_for_each(|(key, value)| check_style_value(key, value))
}
