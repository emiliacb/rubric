//! The changes of a note in a window without a screen, with the same texts as in the page.
use rubric_window::changes::Changes;
use rubric_window::markdown;
use rune::tooling::{HeadlessStepper, HeadlessStepperConfig};
use rune::{App, AppSpec, Cx, El, Key, KeyEvent, Mods, ScrollSpec};

struct Ui {
    changes: Changes,
    pressed: Vec<usize>,
}

fn page(ui: &Ui, cx: &mut Cx<Ui>) -> El {
    let changes = ui.changes.view(cx.system_dark(), |ui: &mut Ui, part, _| {
        ui.pressed.push(part);
        ui.changes.opened.insert(part);
    });
    let colors = if cx.system_dark() { ui.changes.theme.dark } else { ui.changes.theme.light };
    rune::col().w_full().h_full().fill(colors.back).padding(20.0).scroll(ScrollSpec::default()).child(changes)
}

const SAMPLE: &str = include_str!("../../tests/changes.json");

fn window(what: &str, dark: bool) -> HeadlessStepper<Ui> {
    let changes = Changes::new("changes", what, markdown::style).unwrap();
    let app = App::new(AppSpec::new("test", (600.0, 900.0), || Ui { changes: Changes::new("changes", r#"{"before":"","after":"","parts":[]}"#, markdown::style).unwrap(), pressed: Vec::new() }, page));
    let mut window = HeadlessStepper::new(app, HeadlessStepperConfig { size: Some((600.0, 900.0)), scale: 2.0, dark, ..Default::default() }).unwrap();
    window.state_mut().changes = changes;
    window.step_frames(3).unwrap();
    window
}

fn picture(window: &mut HeadlessStepper<Ui>, name: &str) {
    window.step_frames(3).unwrap();
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/../dist");
    std::fs::create_dir_all(folder).unwrap();
    let picture = window.read_rgba_buffer().unwrap();
    std::fs::write(format!("{folder}/{name}"), rune::encode_png_rgba8(picture.width, picture.height, &picture.bytes).unwrap()).unwrap();
}

#[test]
fn the_changes_are_seen_light_and_dark() {
    for (dark, name) in [(false, "light"), (true, "dark")] {
        let mut window = window(SAMPLE, dark);
        window.update(|ui, _| {
            ui.changes.go(1);
        });
        picture(&mut window, &format!("window-changes-{name}.png"));
    }
}

#[test]
fn a_fold_opens_when_it_is_pressed() {
    let mut window = window(SAMPLE, false);
    let (x, y) = window.runtime_mut().find("changes/part 5").unwrap();
    let before = window.runtime_mut().find("changes/part 6").unwrap().1;
    window.runtime_mut().pointer_down(x, y);
    window.runtime_mut().pointer_up(x, y);
    window.step_frames(60).unwrap();
    assert_eq!(window.state_mut().pressed, [5]);
    assert!(window.runtime_mut().find("changes/part 6").unwrap().1 > before + 60.0);
}

#[test]
fn it_goes_to_the_next_change_and_to_the_one_before_and_around() {
    let mut changes = Changes::new("changes", SAMPLE, markdown::style).unwrap();
    assert_eq!([1, 1, -1, -1, 1].map(|step| changes.go(step)), [0, 3, 0, 19, 0].map(Some));
    assert_eq!(changes.key_of(3), "changes/part 3");
}

#[test]
fn parts_that_are_not_of_the_texts_are_an_error() {
    let open = |what: &str| Changes::new("changes", what, markdown::style).map(|_| ());
    assert_eq!(open(r#"{"before":"","after":"one","parts":[{"is":"added","count":1}]}"#), Ok(()));
    assert!(open(r#"{"before":"one","after":"one","parts":[{"is":"same","count":2}]}"#).unwrap_err().contains("are not the lines"));
    // A place inside of a letter, or after the end, breaks nothing.
    window(r#"{"before":"a 🚤","after":"b 🚤 ñ","parts":[{"is":"removed","count":1,"words":[[[3,99]]]},{"is":"added","count":1,"words":[[[3,4],[5,6]]]}]}"#, false);
}

#[test]
fn a_table_that_does_not_fit_scrolls_whole() {
    let row = |word: &str| format!("|{}", format!(" {word} |").repeat(14));
    let old = [row("alongword"), row("---"), row("some")].join("\\n");
    let mut window = window(&format!(r#"{{"before":"{old}","after":"{old}\n{}","parts":[{{"is":"same","count":3}},{{"is":"added","count":1}}]}}"#, row("other")), false);
    let place = |window: &mut HeadlessStepper<Ui>, line: &str| window.runtime_mut().find(&format!("{line}/cells/cell 13")).unwrap();
    let start = place(&mut window, "part 1/line 3");
    let row = window.runtime_mut().find("part 1/line 3").unwrap();
    window.runtime_mut().wheel_xy(row.0, row.1, -5000.0, 0.0);
    window.step_frames(30).unwrap();
    let [header, added] = ["part 0/line 0", "part 1/line 3"].map(|line| place(&mut window, line).0);
    assert!(added < 600.0 && start.0 > 600.0, "{} to {added}", start.0);
    assert!((header - added).abs() < 1.0, "{header} and {added}");
    picture(&mut window, "window-changes-wide.png");
}

#[test]
fn a_fold_opens_with_the_keys() {
    let mut window = window(SAMPLE, false);
    for key in [Key::Tab, Key::Enter] {
        window.runtime_mut().key(KeyEvent { key, mods: Mods::NONE });
        window.step_frames(3).unwrap();
    }
    assert_eq!(window.state_mut().pressed, [5]);
}

#[test]
fn a_closed_fold_ends_a_table() {
    let wide = format!("|{}\\n|{}", " alongword |".repeat(14), " --- |".repeat(14));
    let text = format!("{wide}\\n\\nsome\\n\\n| a | b |\\n| --- | --- |");
    let mut window = window(&format!(r#"{{"before":"{text}","after":"{text}\nend","parts":[{{"is":"same","count":2}},{{"is":"folded","count":3}},{{"is":"same","count":2}},{{"is":"added","count":1}}]}}"#), false);
    let found = ["part 0/line 0/cells", "part 2/line 2", "part 2/line 2/cells"].map(|key| window.runtime_mut().find(key).is_some());
    assert_eq!(found, [true, true, false], "only the wide table scrolls");
}
