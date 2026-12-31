//! Automations listed, shown and checked through `mi`, against the boards of the daemon.

use std::fs;

use crate::support::Mi;

#[test]
fn an_automation_is_checked_listed_and_shown() {
    let mi = Mi::new();
    assert!(mi.ok(&["automation", "list"]).contains("no automations"));
    let folder = mi.dir().join("automations");
    fs::create_dir(&folder).unwrap();
    let file = folder.join("finish.yaml");
    let yaml = "name: Finish\nwhen:\n  column: { board: tasks, column: done }\nsteps:\n  - comment: Done.\n";
    fs::write(&file, yaml).unwrap();
    let path = file.to_str().unwrap();
    assert!(
        mi.ok(&["automation", "check", path])
            .contains("Ready to run")
    );
    let listed = mi.ok(&["automation", "list"]);
    assert!(
        listed.contains("finish (Finish): off when an issue enters tasks/done"),
        "{listed}"
    );
    assert!(mi.ok(&["automation", "show", "finish"]).contains("Done."));

    fs::write(&file, yaml.replace("done }", "nowhere }")).unwrap();
    let wrong = mi.ok(&["automation", "check", path]);
    assert!(wrong.contains("has no column `nowhere`"), "{wrong}");
    assert!(mi.ok(&["automation", "list"]).contains("1 problem"));

    for line in [
        ["automation", "show", "none"],
        ["automation", "check", "none"],
    ] {
        let (ok, text) = mi.run(&line);
        assert!(!ok, "{text}");
    }
}
