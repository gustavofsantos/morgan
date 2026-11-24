//! Document links (#191): `morgan://doc/<doc id>`, the reference a person copies in the app and
//! hands to an agent. Every doc tool accepts a link wherever it takes a document ID.

/// What every document link starts with.
pub const DOC_LINK_PREFIX: &str = "morgan://doc/";

const SCHEME: &str = "morgan://";

/// The link to a document.
pub fn doc_link(doc_id: &str) -> String {
    format!("{DOC_LINK_PREFIX}{doc_id}")
}

/// The document ID a reference names: a document link, or a plain ID as is. Surrounding
/// whitespace and Markdown angle brackets (`<morgan://doc/…>`) are ignored. Errors name the
/// expected form, so an agent can correct the call.
pub fn resolve_doc_ref(reference: &str) -> Result<String, String> {
    let trimmed = reference.trim();
    let trimmed = trimmed
        .strip_prefix('<')
        .and_then(|inner| inner.strip_suffix('>'))
        .unwrap_or(trimmed);
    let Some(rest) = trimmed.strip_prefix(SCHEME) else {
        return plain_id(trimmed);
    };
    let Some(id) = rest.strip_prefix("doc/") else {
        return Err(format!(
            "{trimmed} is not a document link; expected {DOC_LINK_PREFIX}<doc id>"
        ));
    };
    plain_id(id.trim_end_matches('/'))
        .map_err(|_| format!("{trimmed} has no document ID; expected {DOC_LINK_PREFIX}<doc id>"))
}

fn plain_id(id: &str) -> Result<String, String> {
    let valid =
        !id.is_empty() && !id.contains(['/', '?', '#']) && !id.contains(char::is_whitespace);
    if valid {
        Ok(id.to_owned())
    } else {
        Err(format!(
            "{id:?} is not a document ID or link; expected an ID or {DOC_LINK_PREFIX}<doc id>"
        ))
    }
}
