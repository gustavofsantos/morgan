use morgan_core::fractional::key_between;

#[test]
fn matches_shared_order_key_fixtures() {
    for line in include_str!("../../../tests/fixtures/fractional.tsv")
        .lines()
        .skip(1)
    {
        let mut fields = line.split('\t');
        let lower = fields.next().filter(|key| !key.is_empty());
        let upper = fields.next().filter(|key| !key.is_empty());
        let expected = fields.next().unwrap();
        assert_eq!(
            key_between(lower, upper).as_deref(),
            Some(expected),
            "{line}"
        );
        assert!(lower.is_none_or(|key| key < expected), "{line}");
        assert!(upper.is_none_or(|key| key > expected), "{line}");
    }
}

#[test]
fn invalid_and_equal_bounds_have_no_key() {
    assert!(key_between(Some("a0"), Some("a0")).is_none());
    assert!(key_between(Some("a1"), Some("a0")).is_none());
    assert!(key_between(None, Some("a0!")).is_none());
}
