//! The drawing an empty board shows.

use morgan_issues_app::sea;

#[test]
fn every_frame_fits_the_scene() {
    for tick in 0..400 {
        let rows = sea(tick, Some(tick / 2));
        assert_eq!(rows.len(), 15);
        assert!(rows.iter().all(|row| row.chars().count() <= 56));
    }
}

#[test]
fn the_cannon_fires_and_the_ball_falls_away() {
    let balls = |rows: &[String]| rows.join("\n").matches(['o', '*']).count();
    let quiet = balls(&sea(0, None));
    assert_eq!(balls(&sea(0, Some(0))), quiet + 1);
    assert!(sea(2, Some(0)).join("\n").contains("(*)"));
    assert_eq!(sea(6, Some(0)).join("\n").matches('o').count(), quiet + 1);
    assert_eq!(sea(14, Some(0)), sea(14, None));
}
