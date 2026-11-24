use crate::doc_link::{DOC_LINK_PREFIX, doc_link, resolve_doc_ref};

const LAUNCH_CHECKLIST: &str = "0b6f1c1e-5a7d-4f39-9a51-2c3e8d7f4b10";

#[test]
fn a_link_round_trips_to_its_id() {
    let link = doc_link(LAUNCH_CHECKLIST);
    assert_eq!(link, format!("{DOC_LINK_PREFIX}{LAUNCH_CHECKLIST}"));
    assert_eq!(resolve_doc_ref(&link).unwrap(), LAUNCH_CHECKLIST);
}

#[test]
fn a_plain_id_is_taken_as_is() {
    assert_eq!(resolve_doc_ref(LAUNCH_CHECKLIST).unwrap(), LAUNCH_CHECKLIST);
}

#[test]
fn whitespace_angle_brackets_and_a_trailing_slash_are_ignored() {
    let pasted = format!("  <{}/>\n", doc_link(LAUNCH_CHECKLIST));
    assert_eq!(resolve_doc_ref(&pasted).unwrap(), LAUNCH_CHECKLIST);
}

#[test]
fn another_kind_of_link_is_refused_with_the_expected_form() {
    let error = resolve_doc_ref("morgan://board/summer-sale").unwrap_err();
    assert!(error.contains("not a document link"), "{error}");
    assert!(error.contains(DOC_LINK_PREFIX), "{error}");
}

#[test]
fn a_link_without_an_id_is_refused() {
    let error = resolve_doc_ref("morgan://doc/").unwrap_err();
    assert!(error.contains("has no document ID"), "{error}");
}

#[test]
fn empty_and_malformed_ids_are_refused() {
    for bad in ["", "   ", "a b", "docs/launch", "morgan://doc/a?b"] {
        assert!(resolve_doc_ref(bad).is_err(), "{bad:?} should be refused");
    }
}
