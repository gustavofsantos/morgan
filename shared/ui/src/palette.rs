//! The only place in Morgan with colour values: warm neutrals, a dark primary button, and colour
//! only where it means something.

pub(crate) const BACKGROUND: u32 = 0xFFFFFF;
pub(crate) const SURFACE_SUBTLE: u32 = 0xFAFAF8;
pub(crate) const SIDEBAR: u32 = 0xF4F4F1;
pub(crate) const SURFACE: u32 = 0xFFFFFF;
pub(crate) const SURFACE_ACTIVE: u32 = 0xF1F1EE;
pub(crate) const LINE: u32 = 0xEDEDE9;
pub(crate) const BORDER: u32 = 0xE4E4E0;
pub(crate) const FG: u32 = 0x18181B;
pub(crate) const FG_BODY: u32 = 0x3F3F46;
pub(crate) const FG_MUTED: u32 = 0x52525B;
pub(crate) const ACCENT: u32 = 0x2F5BEA;
pub(crate) const DANGER: u32 = 0xB42318;
pub(crate) const DANGER_HOVER: u32 = 0x98200F;
pub(crate) const WARN: u32 = 0x9A3412;
/// Marks a person gives their own things, to tell them apart.
pub(crate) const TAGS: [u32; 5] = [0x5E6AD2, 0xC2417A, 0xB57A1E, 0x2F8F6B, 0x6B6B72];
/// State signs, in the order of `Tone`.
pub(crate) const TONES: [u32; 6] = [0xA1A1A6, 0x8A8A90, 0xD29922, 0x9A5B00, 0x1F7A45, 0x5E6AD2];
/// Paper a person writes on, in the order white, yellow, blue, green, pink, purple.
pub(crate) const PAPERS: [u32; 6] = [0xFFFFFF, 0xFDF0A8, 0xD7E6FF, 0xD6F2DC, 0xFDE0EA, 0xEADFFB];
/// The border of each paper, in the same order.
pub(crate) const PAPER_EDGES: [u32; 6] =
    [0xC9C9C2, 0xD9BD3A, 0x8AA9E0, 0x7FBB8F, 0xDC93AE, 0xA993D8];
