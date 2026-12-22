use morgan_cli::Args;
use morgan_cli::mail::distance;

fn words(raw: &[&str]) -> Vec<String> {
    raw.iter().map(|word| (*word).to_owned()).collect()
}

#[test]
fn reads_words_values_and_switches() {
    let args = Args::parse(&words(&[
        "sup-triage",
        "--key",
        "jira:SUP-1",
        "--once=a@1",
        "--json",
        "--needs-you",
    ]))
    .unwrap();
    assert_eq!(args.word(0), Some("sup-triage"));
    assert_eq!(args.word(1), None);
    assert_eq!(args.value("key"), Some("jira:SUP-1"));
    assert_eq!(args.value("once"), Some("a@1"));
    assert!(args.has("json") && args.has("needs-you"));
    assert_eq!(args.value("json"), None);
    assert_eq!(args.unknown(&["key", "once", "needs-you"]), None);
    assert_eq!(args.unknown(&["key"]), Some("--needs-you".to_owned()));
}

#[test]
fn a_flag_without_its_value_is_refused() {
    assert_eq!(
        Args::parse(&words(&["--key"])),
        Err("--key needs a value".to_owned())
    );
    let dash = Args::parse(&words(&["--", "x"])).unwrap();
    assert_eq!(dash.words, words(&["--", "x"]));
}

#[test]
fn counts_the_letters_between_two_names() {
    assert_eq!(distance("sup-triag", "sup-triage"), 1);
    assert_eq!(distance("sup-triage", "sup-worker"), 6);
    assert_eq!(distance("", "abc"), 3);
}
