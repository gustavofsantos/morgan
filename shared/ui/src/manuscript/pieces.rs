//! Cuts a Markdown text at its Mermaid diagrams, and puts it back.

/// A run of the text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Piece {
    Prose(String),
    /// The code of a Mermaid block, without its fence.
    Mermaid(String),
}

/// The fence a line opens or closes: its character and length, and what follows it.
fn fence(line: &str) -> Option<(char, usize, &str)> {
    let mark = line.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let length = line.chars().take_while(|c| *c == mark).count();
    let rest = line.get(length..)?.trim();
    (length >= 3).then_some((mark, length, rest))
}

/// Prose and diagrams in turn, always starting and ending with prose, empty if need be, so that
/// there is somewhere to write around each diagram. Only a fence at the margin is a diagram.
#[must_use]
pub fn split(text: &str) -> Vec<Piece> {
    let mut pieces = Vec::new();
    let mut prose: Vec<&str> = Vec::new();
    let mut code: Vec<&str> = Vec::new();
    // The fence that is open, and whether it is a diagram's.
    let mut open: Option<(char, usize, bool)> = None;
    for line in text.lines() {
        let found = fence(line);
        match (open, found) {
            (None, Some((mark, length, "mermaid"))) => {
                pieces.push(Piece::Prose(trimmed(&prose)));
                prose.clear();
                open = Some((mark, length, true));
                continue;
            }
            (None, Some((mark, length, _))) => open = Some((mark, length, false)),
            (Some((mark, length, drawn)), Some((same, long, "")))
                if same == mark && long >= length =>
            {
                open = None;
                if drawn {
                    pieces.push(Piece::Mermaid(code.join("\n")));
                    code.clear();
                    continue;
                }
            }
            _ => {}
        }
        if matches!(open, Some((_, _, true))) {
            code.push(line);
        } else {
            prose.push(line);
        }
    }
    // A fence nobody closed runs to the end.
    if matches!(open, Some((_, _, true))) {
        pieces.push(Piece::Mermaid(code.join("\n")));
    }
    pieces.push(Piece::Prose(trimmed(&prose)));
    pieces
}

fn trimmed(lines: &[&str]) -> String {
    lines.join("\n").trim_matches('\n').to_owned()
}

/// The text of the pieces, a blank line between them.
#[must_use]
pub fn join(pieces: impl IntoIterator<Item = Piece>) -> String {
    let written: Vec<String> = pieces
        .into_iter()
        .filter_map(|piece| match piece {
            Piece::Prose(text) => {
                let text = text.trim_end_matches('\n');
                (!text.is_empty()).then(|| text.to_owned())
            }
            Piece::Mermaid(code) => {
                let code = code.trim_end_matches('\n');
                (!code.is_empty()).then(|| format!("```mermaid\n{code}\n```"))
            }
        })
        .collect();
    written.join("\n\n")
}
