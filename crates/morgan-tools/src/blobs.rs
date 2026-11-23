//! `blob.read`: a stored image or file by its hash (#145), as boards and sessions refer to it. It
//! returns the blob's record and, for text, its content; never image bytes (#165).

use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::registry::{Tool, ToolContext, ToolError};

/// Text longer than this is cut, at a character boundary, with a note.
pub(crate) const MAX_TEXT_BYTES: usize = 1024 * 1024;

#[derive(Clone, Copy, Default, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
enum ReadAs {
    /// The record only: MIME type, name, size, path.
    #[default]
    Metadata,
    /// The record and the content as UTF-8 text (CSV, Markdown, plain text, JSON).
    Text,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct BlobArgs {
    /// SHA-256 of the blob, 64 lowercase hex characters, as a board item or a session refers to it.
    hash: String,
    /// `metadata` (the default) or `text`.
    #[serde(default, rename = "as")]
    read_as: ReadAs,
}

#[derive(Serialize, schemars::JsonSchema)]
struct BlobView {
    hash: String,
    /// Bytes.
    size: i64,
    mime: String,
    /// The original file name; empty when there was none.
    name: String,
    /// When it was stored, in ms since the Unix epoch.
    created_at: i64,
    /// The file on this machine, inside Morgan's blob folder. Read-only: never edit or delete it.
    path: String,
    /// The content, with `as: "text"`.
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    /// Set when the text was cut.
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::new(
        "blob.read",
        "Read a stored image or file (a blob) by its SHA-256 hash: its MIME type, original name, size and local path; with as: \"text\", also its content as UTF-8 text (up to 1 MiB). Image bytes are never returned",
        blob_read,
    ));
}

fn blob_read(cx: &mut ToolContext<'_>, args: BlobArgs) -> Result<BlobView, ToolError> {
    let path = cx.store.blob_path(&args.hash)?;
    let (info, bytes) = match args.read_as {
        ReadAs::Metadata => {
            let info = cx.store.blob_info(&args.hash)?;
            (
                info.ok_or_else(|| {
                    ToolError::invalid(format!("blob {} is not in the store", args.hash))
                })?,
                None,
            )
        }
        ReadAs::Text => {
            let (info, bytes) = cx.store.read_blob(&args.hash)?;
            (info, Some(bytes))
        }
    };
    let (text, note) = match bytes {
        Some(bytes) => text_of(&info.mime, bytes)?,
        None => (None, None),
    };
    Ok(BlobView {
        hash: info.hash,
        size: info.size,
        mime: info.mime,
        name: info.name,
        created_at: info.created_at,
        path: path.display().to_string(),
        text,
        note,
    })
}

/// The bytes as text, cut at `MAX_TEXT_BYTES`; refused when they are not UTF-8.
fn text_of(mime: &str, bytes: Vec<u8>) -> Result<(Option<String>, Option<String>), ToolError> {
    let total = bytes.len();
    let text = match String::from_utf8(bytes) {
        Ok(text) => text,
        Err(_) => {
            return Err(ToolError::invalid(format!(
                "this blob ({mime}) is not UTF-8 text; read it with as: \"metadata\""
            )));
        }
    };
    if total <= MAX_TEXT_BYTES {
        return Ok((Some(text), None));
    }
    let mut end = MAX_TEXT_BYTES;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let note = format!("the text is {total} bytes; this is the first {end}");
    Ok((Some(text[..end].to_owned()), Some(note)))
}
