use std::borrow::Cow;

use gpui_kit::{AssetSource, Result, SharedString};

/// Phosphor icons (MIT) saved under the names GPUI Kit's components ask for.
#[derive(rust_embed::RustEmbed)]
#[folder = "assets"]
#[include = "icons/*.svg"]
struct Phosphor;

/// Serves the Phosphor icon for a name, and the Kit's own asset when there is none.
pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        match Phosphor::get(path) {
            Some(file) => Ok(Some(file.data)),
            None => gpui_kit::assets::Assets.load(path),
        }
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        gpui_kit::assets::Assets.list(path)
    }
}
