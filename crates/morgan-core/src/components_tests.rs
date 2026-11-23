//! The component registry (#153): every kind is declared once, and the lists the core derives
//! from it match what doc, post-it and session did before.

use crate::board::NodeKind;
use crate::components::{
    COMPONENTS, ContentSource, CopyMode, component, content_kinds_sql, has_content_doc,
    is_item_kind, item_kinds_sql, owns_content,
};

#[test]
fn each_node_kind_has_one_spec_named_by_its_kind() {
    for kind in [NodeKind::Doc, NodeKind::PostIt, NodeKind::Session] {
        assert_eq!(kind.spec().kind, kind);
        assert_eq!(NodeKind::parse(kind.as_str()), Some(kind));
        assert_eq!(
            COMPONENTS.iter().filter(|spec| spec.kind == kind).count(),
            1
        );
    }
    assert_eq!(COMPONENTS.len(), 3);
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
fn the_derived_lists_match_the_three_kinds() {
    assert_eq!(item_kinds_sql(), "('board', 'doc', 'postit')");
    assert_eq!(content_kinds_sql(), "('doc', 'postit')");
    assert!(has_content_doc("doc") && has_content_doc("postit") && !has_content_doc("session"));
    assert!(owns_content("postit") && !owns_content("doc") && !owns_content("session"));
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
fn duplicated_content_is_automerge_text() {
    // Copying a duplicate reads its text and tags, so only Automerge content can be duplicated.
    for spec in COMPONENTS
        .iter()
        .filter(|spec| spec.copy == CopyMode::Duplicate)
    {
        assert!(spec.text_field().is_some(), "{}", spec.name);
    }
}
