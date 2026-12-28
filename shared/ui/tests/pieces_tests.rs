//! A text cut at its diagrams and put back.

use morgan_ui::manuscript::{Piece, join, split};

fn prose(text: &str) -> Piece {
    Piece::Prose(text.to_owned())
}

#[test]
fn a_diagram_has_prose_on_both_sides_even_when_empty() {
    let pieces = split("```mermaid\nflowchart LR\n```");
    assert_eq!(
        pieces,
        [
            prose(""),
            Piece::Mermaid("flowchart LR".to_owned()),
            prose("")
        ]
    );
    assert_eq!(join(pieces), "```mermaid\nflowchart LR\n```");
}

#[test]
fn a_text_comes_back_as_written() {
    let text = "# Plan\n\n```mermaid\nerDiagram\n\n  A\n```\n\nThen.\n\n```mermaid\npie\n```";
    assert_eq!(join(split(text)), text);
}

#[test]
fn a_fence_inside_another_is_not_a_diagram() {
    let text = "````md\n```mermaid\nflowchart LR\n```\n````";
    assert_eq!(split(text), [prose(text)]);
}
