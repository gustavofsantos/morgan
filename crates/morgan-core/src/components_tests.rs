//! The component registry (#153): every kind is declared once, and the lists the core derives
//! from it match what doc, post-it and session did before.

use crate::board::NodeKind;
use crate::components::{
    COMPONENTS, ContentSource, CopyMode, component, content_kinds_sql, has_content_doc,
    is_item_kind, item_kinds_sql, owns_content,
};

#[test]
fn each_node_kind_has_one_spec_named_by_its_kind() {
    for kind in [
        NodeKind::Doc,
        NodeKind::PostIt,
        NodeKind::Session,
        NodeKind::Terminal,
        NodeKind::Todo,
    ] {
        assert_eq!(kind.spec().kind, kind);
        assert_eq!(NodeKind::parse(kind.as_str()), Some(kind));
        assert_eq!(
            COMPONENTS.iter().filter(|spec| spec.kind == kind).count(),
            1
        );
    }
    assert_eq!(COMPONENTS.len(), 5);
}

#[test]
fn a_kind_from_a_newer_build_is_unknown() {
    assert!(component("whiteboard-video").is_none());
    assert!(NodeKind::parse("whiteboard-video").is_none());
    assert!(!has_content_doc("whiteboard-video"));
    assert!(!owns_content("whiteboard-video"));
    assert!(!is_item_kind("whiteboard-video"));
}

#[test]
fn the_derived_lists_match_the_kinds() {
    assert_eq!(item_kinds_sql(), "('board', 'doc', 'postit', 'todo')");
    assert_eq!(content_kinds_sql(), "('doc', 'postit', 'todo')");
    assert!(has_content_doc("doc") && has_content_doc("postit") && !has_content_doc("session"));
    assert!(owns_content("postit") && !owns_content("doc") && !owns_content("session"));
    // A terminal points at a machine-local row: no content doc, no index rows, copied as a new row.
    assert!(!has_content_doc("terminal") && owns_content("terminal") && !is_item_kind("terminal"));
    assert_eq!(NodeKind::Session.spec().content, ContentSource::None);
    assert_eq!(NodeKind::Doc.spec().copy, CopyMode::Shared);
    assert_eq!(NodeKind::Doc.default_size(), (290.0, 230.0));
}

#[test]
fn sizes_never_go_under_the_minimum() {
    for spec in COMPONENTS {
        assert!(
            spec.minimized.0 >= spec.minimum.0 && spec.minimized.1 >= spec.minimum.1,
            "{}",
            spec.name
        );
        assert!(
            spec.expanded.0 >= spec.minimum.0 && spec.expanded.1 >= spec.minimum.1,
            "{}",
            spec.name
        );
    }
}

#[test]
fn duplicated_content_is_automerge_text_or_a_terminal_row() {
    // Copying a duplicate reads its text and tags, so Automerge content can be duplicated; a
    // terminal's copy is a new `terminals` row (`terminals::copy_terminal`).
    for spec in COMPONENTS
        .iter()
        .filter(|spec| spec.copy == CopyMode::Duplicate)
    {
        assert!(
            spec.text_field().is_some() || spec.kind == NodeKind::Terminal,
            "{}",
            spec.name
        );
    }
}

#[test]
fn a_terminal_fits_80_by_24_and_agents_cannot_create_one() {
    let spec = NodeKind::Terminal.spec();
    assert_eq!(spec.name, "terminal");
    assert_eq!(spec.content, ContentSource::None);
    assert!(!spec.agent_creatable);
    assert_eq!(spec.copy, CopyMode::Duplicate);
    assert!(!spec.indexing.library && !spec.indexing.search && !spec.indexing.tags);
    // 8 × 16 px cells at the default font, 8 px padding, a 24 px header.
    let fits = |(w, h): (f64, f64), cols: f64, rows: f64| {
        w >= cols * 8.0 + 16.0 && h >= rows * 16.0 + 16.0 + 24.0
    };
    assert!(fits(spec.minimized, 80.0, 24.0));
    assert!(fits(spec.expanded, 80.0, 24.0));
    assert!(fits(spec.minimum, 20.0, 5.0));
}
