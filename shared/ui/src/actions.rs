//! Commands every Morgan app has. They are declared here because declaring one needs GPUI itself.

use gpui_kit::{App, KeyBinding, actions};

actions!(morgan, [NewItem]);

/// The key that starts a new item: Command on macOS, Control elsewhere.
pub const NEW_ITEM_KEYS: &str = if cfg!(target_os = "macos") {
    "cmd-n"
} else {
    "ctrl-n"
};

/// Binds the shared keys inside a key context. Call it once.
pub fn bind_keys(context: &str, cx: &mut App) {
    cx.bind_keys([KeyBinding::new(NEW_ITEM_KEYS, NewItem, Some(context))]);
}
