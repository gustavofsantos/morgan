//! Blobs in the app (#145): `read_blob` for the UI's command path, and the `morgan-blob:` protocol
//! the webview loads images and files from. Both read by hash through the core, which refuses any
//! name that is not a SHA-256, so neither can reach a file outside the blob folder.

use base64::Engine;
use serde::Serialize;

use super::{AppState, BASE64, lock};

/// The URI scheme of blob URLs (`morgan-blob://localhost/<hash>`; on Windows
/// `http://morgan-blob.localhost/<hash>`). The CSP in `tauri.conf.json` allows it for images and media.
pub(crate) const BLOB_SCHEME: &str = "morgan-blob";

/// A blob as the `read_blob` command returns it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BlobData {
    hash: String,
    size: i64,
    mime: String,
    name: String,
    created_at: i64,
    /// The bytes, base64.
    pub(crate) data: String,
}

/// What the `morgan-blob:` protocol answers for one request path.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct BlobResponse {
    pub(crate) status: u16,
    pub(crate) mime: String,
    pub(crate) body: Vec<u8>,
}

impl BlobResponse {
    fn refused(status: u16, message: &str) -> Self {
        Self {
            status,
            mime: "text/plain; charset=utf-8".to_owned(),
            body: message.as_bytes().to_vec(),
        }
    }
}

impl AppState {
    /// A blob's record and bytes, by hash.
    pub(crate) fn read_blob(&self, hash: String) -> Result<BlobData, String> {
        let (info, bytes) = lock(self)?
            .store
            .read_blob(&hash)
            .map_err(|error| error.to_string())?;
        Ok(BlobData {
            hash: info.hash,
            size: info.size,
            mime: info.mime,
            name: info.name,
            created_at: info.created_at,
            data: BASE64.encode(bytes),
        })
    }

    /// The protocol's answer for a request path (`/<hash>`): the bytes with their MIME type, 400 for
    /// anything that is not a hash, 404 for a hash the store does not have.
    pub(crate) fn blob_response(&self, path: &str) -> BlobResponse {
        let hash = path.strip_prefix('/').unwrap_or(path);
        if morgan_core::blobs::check_hash(hash).is_err() {
            return BlobResponse::refused(400, "not a blob hash");
        }
        match lock(self).and_then(|core| core.store.read_blob(hash).map_err(|e| e.to_string())) {
            Ok((info, body)) => BlobResponse {
                status: 200,
                mime: info.mime,
                body,
            },
            Err(_) => BlobResponse::refused(404, "no such blob"),
        }
    }
}

/// Serves `morgan-blob:` requests off the async workers (reading a file blocks).
#[cfg(feature = "gui")]
pub(crate) fn register_protocol(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder.register_asynchronous_uri_scheme_protocol(BLOB_SCHEME, |ctx, request, responder| {
        let app = ctx.app_handle().clone();
        let path = request.uri().path().to_owned();
        tauri::async_runtime::spawn_blocking(move || {
            let answer = tauri::Manager::state::<AppState>(&app).blob_response(&path);
            let response = tauri::http::Response::builder()
                .status(answer.status)
                .header("Content-Type", answer.mime)
                .header("X-Content-Type-Options", "nosniff")
                // A hash names its bytes forever.
                .header("Cache-Control", "public, max-age=31536000, immutable")
                .body(answer.body);
            match response {
                Ok(response) => responder.respond(response),
                Err(error) => tracing::warn!(%error, "blob response"),
            }
        });
    })
}
