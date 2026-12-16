use morgan_protocol::{Address, Kind};

#[test]
fn an_address_round_trips() {
    let text = "morgan://note/0193c1a2-7f00-7000-8000-000000000001";
    let address: Address = text.parse().unwrap();
    assert_eq!(address.kind, Kind::Note);
    assert_eq!(address.to_string(), text);
}

#[test]
fn every_kind_has_a_name() {
    for (kind, name) in [
        (Kind::Board, "board"),
        (Kind::Note, "note"),
        (Kind::Line, "line"),
        (Kind::Addendum, "addendum"),
        (Kind::Change, "change"),
    ] {
        assert_eq!(kind.as_str(), name);
        let parsed: Address = format!("morgan://{name}/abc").parse().unwrap();
        assert_eq!(parsed.kind, kind);
    }
    assert_eq!(Address::board("b"), "morgan://board/b");
    assert_eq!(Address::note("n"), "morgan://note/n");
    assert_eq!(Address::line("l"), "morgan://line/l");
    assert_eq!(Address::addendum("a"), "morgan://addendum/a");
    assert_eq!(Address::change("c"), "morgan://change/c");
}

#[test]
fn bad_addresses_say_why() {
    for (text, why) in [
        ("https://note/1", "does not start"),
        ("morgan://note", "has no id"),
        ("morgan://doc/1", "not a kind"),
        ("morgan://note/", "not an item id"),
        ("morgan://note/a/b", "not an item id"),
    ] {
        let error = text.parse::<Address>().unwrap_err();
        assert!(error.to_string().contains(why), "{text}: {error}");
    }
}
