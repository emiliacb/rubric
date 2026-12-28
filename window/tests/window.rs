//! The note in a window without a screen: the same keys as in the page, and what is drawn.
use std::sync::Arc;

use rubric_window::field::{self, Field, HasField, Picture, view};
use rubric_window::given::{self, Given};
use rubric_window::markdown;
use rubric_window::options;
use rubric_window::style::{Colors, Theme};
use rune::rune_json::{Value, parse_owned};
use rune::tooling::{HeadlessStepper, HeadlessStepperConfig};
use rune::{App, AppSpec, ClipboardContent, ClipboardImage, Cursor, Cx, El, ImageCache, Ime, Key, KeyEvent, Mods, PhysicalInput, ScrollSpec, Tx};

struct Ui {
    field: Field,
    /// How many times the field said that its text changed.
    changes: usize,
    links: Vec<String>,
    focus: Vec<bool>,
    /// The number and the path of each question to a plugin.
    asked: Vec<(u64, String)>,
    /// What the plugin answers at once.
    answer: Option<&'static str>,
    /// Enter sends what is written, if there is something.
    sends: bool,
    sent: Vec<String>,
    /// The field is at the bottom of the window.
    is_low: bool,
    /// The number and the names of the pictures that were given, if the app takes them.
    given: Option<Vec<(u64, String)>>,
    /// How many files the page around the field got.
    dropped: usize,
}

impl HasField for Ui {
    fn field(&self) -> &Field {
        &self.field
    }
    fn field_mut(&mut self) -> &mut Field {
        &mut self.field
    }
    fn text_changed(&mut self, _: &mut Tx) {
        self.changes += 1;
    }
    fn focus_changed(&mut self, is_focused: bool, _: &mut Tx) {
        self.focus.push(is_focused);
    }
    fn link_pressed(&mut self, link: &str, _: &mut Tx) {
        self.links.push(link.into());
    }
    fn enter_pressed(&mut self, tx: &mut Tx) -> bool {
        let text = self.field.note.text();
        if !self.sends || text.is_empty() {
            return false;
        }
        self.sent.push(text);
        self.field.open("", tx);
        true
    }
    fn takes_pictures(&self) -> bool {
        self.given.is_some()
    }
    fn pictures_given(&mut self, number: u64, pictures: Vec<Given>, _tx: &mut Tx) {
        let names = pictures.iter().map(|one| match one {
            Given::Png(bytes) => format!("{} bytes", bytes.len()),
            Given::File(path) => path.display().to_string(),
        });
        self.given.as_mut().unwrap().push((number, names.collect::<Vec<_>>().join(" ")));
    }
    fn request(&mut self, number: u64, method: &str, path: &str, body: &str, tx: &mut Tx) {
        assert_eq!(body, "");
        self.asked.push((number, if method == "GET" { path.into() } else { format!("{method} {path}") }));
        if let Some(answer) = self.answer {
            options::answered(self, number, Some(answer), tx);
        }
    }
    fn drawn(&self, path: &str, _: bool) -> Option<El> {
        path.ends_with("tall").then(|| rune::el().key("own").w_full().h(300.0).on_press(|ui: &mut Ui| ui.links.push("own".into())))
    }
}

/// Only the field, or a page that scrolls and has the field between other things.
fn page(ui: &Ui, cx: &mut Cx<Ui>) -> El {
    let field = view(ui, cx);
    let Some(key) = ui.field.scroller.clone() else {
        let place = rune::el().key("place").w_full().on_drop_files(|ui: &mut Ui, paths, _| ui.dropped += paths.len()).child(field);
        let place = if ui.field.limit.is_none() { place.grow(1.0) } else { place };
        let above = ui.is_low.then(|| rune::el().grow(1.0));
        return rune::col().w_full().h_full().children(above).child(place).children(options::options(ui, cx));
    };
    rune::col().key(key).w_full().h_full().scroll(ScrollSpec::default()).child(rune::el().h(100.0)).child(field).child(rune::el().key("end").h(100.0))
}

struct Person {
    window: HeadlessStepper<Ui>,
}

impl Person {
    fn new(text: &str) -> Self {
        Self::with(text, false)
    }

    fn with(text: &str, dark: bool) -> Self {
        let app = App::new(AppSpec::new("test", (800.0, 600.0), || Ui { field: Field::new("note", "", markdown::style), changes: 0, links: Vec::new(), focus: Vec::new(), asked: Vec::new(), answer: None, sends: false, sent: Vec::new(), is_low: false, given: None, dropped: 0 }, page)).on_ime(field::ime::<Ui>);
        let mut window = HeadlessStepper::new(app, HeadlessStepperConfig { size: Some((800.0, 600.0)), scale: 2.0, dark, ..Default::default() }).unwrap();
        window.state_mut().field = Field::new("note", text, markdown::style);
        window.step_frame().unwrap();
        window.update(|_, tx| tx.focus("note", false));
        window.step_frames(2).unwrap();
        Self { window }
    }

    fn press(&mut self, key: Key, mods: Mods) {
        self.window.runtime_mut().key(KeyEvent { key, mods });
        self.window.step_frame().unwrap();
    }

    fn key(&mut self, name: &str) {
        let mut mods = Mods::NONE;
        let mut names: Vec<&str> = name.split('+').collect();
        let last = names.pop().unwrap();
        for held in names {
            match held {
                "cmd" => mods.cmd = true,
                "alt" => mods.alt = true,
                "shift" => mods.shift = true,
                _ => panic!("{held}"),
            }
        }
        let key = match last {
            "left" => Key::Left,
            "right" => Key::Right,
            "up" => Key::Up,
            "down" => Key::Down,
            "backspace" => Key::Backspace,
            "delete" => Key::Delete,
            "enter" => Key::Enter,
            "home" => Key::Home,
            "end" => Key::End,
            "tab" => Key::Tab,
            "escape" => Key::Escape,
            letter => Key::Command(letter.chars().next().unwrap()),
        };
        self.press(key, mods);
        if name == "cmd+v" {
            // What is copied arrives a frame later.
            self.window.step_frame().unwrap();
        }
    }

    fn write(&mut self, text: &str) {
        for letter in text.chars() {
            self.press(if letter == '\n' { Key::Enter } else { Key::Text(letter.to_string()) }, Mods { shift: letter == '\n', ..Mods::NONE });
        }
    }

    fn compose(&mut self, steps: &[Value]) {
        for (index, text) in steps.iter().filter_map(Value::as_str).enumerate() {
            let stays = index == steps.len() - 1 && !text.is_empty();
            self.window.runtime_mut().ime(if stays { Ime::Commit(text.into()) } else { Ime::Preedit(text.into(), Some((text.len(), text.len())), Vec::new()) });
            self.window.step_frame().unwrap();
        }
    }

    fn press_at(&mut self, x: f32, y: f32, clicks: u32) {
        for _ in 0..clicks {
            self.window.runtime_mut().pointer_down(x, y);
            self.window.runtime_mut().pointer_up(x, y);
        }
        self.window.step_frame().unwrap();
    }

    /// Answers the question of that place in the ones that were asked.
    fn answer(&mut self, at: usize, answer: Option<&str>) {
        self.window.update(|ui, tx| options::answered(ui, ui.asked[at].0, answer, tx));
        self.window.step_frames(2).unwrap();
    }

    /// Whether the list is seen.
    fn has_list(&mut self) -> bool {
        self.window.step_frame().unwrap();
        assert_eq!(options::is_seen(&self.window.state_mut().field), self.window.runtime_mut().find("rubric-list").is_some());
        self.window.runtime_mut().find("rubric-options").is_some()
    }

    /// Leaves in dist/ what is seen, to look at it.
    fn picture(&mut self, name: &str) {
        self.window.step_frames(3).unwrap();
        let picture = self.window.read_rgba_buffer().unwrap();
        let png = rune::encode_png_rgba8(picture.width, picture.height, &picture.bytes).unwrap();
        let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(name), png).unwrap();
    }

    /// The text of each line without what hides.
    fn seen(&mut self) -> String {
        let field = &self.window.state_mut().field;
        (0..field.note.lines.len()).map(|line| field.seen(line)).collect::<Vec<_>>().join("\n")
    }

    /// How high the middle of a line is.
    fn middle_of(&mut self, line: usize) -> f32 {
        let id = self.window.state_mut().field.note.lines[line].id;
        self.window.runtime_mut().find(&id.to_string()).unwrap().1
    }

    fn note(&mut self) -> (String, usize, usize) {
        let note = &self.window.state_mut().field.note;
        (note.text(), note.anchor, note.head)
    }
}

#[test]
fn the_keys_do_the_same_as_in_the_page() {
    let cases = parse_owned(include_str!("../../tests/keys.json")).unwrap();
    for case in cases.as_array().unwrap() {
        let name = case.get("name").and_then(Value::as_str).unwrap();
        let mut person = Person::new("");
        for step in case.get("do").and_then(Value::as_array).unwrap() {
            if let Some(text) = step.get("type").and_then(Value::as_str) {
                person.write(text);
            } else if let Some(key) = step.get("key").and_then(Value::as_str) {
                person.key(key);
            } else {
                person.compose(step.get("compose").and_then(Value::as_array).unwrap());
            }
        }
        let at: Vec<usize> = case.get("at").and_then(Value::as_array).unwrap().iter().map(|at| at.as_u64().unwrap() as usize).collect();
        assert_eq!(person.note(), (case.get("text").and_then(Value::as_str).unwrap().into(), at[0], at[1]), "{name}");
        if let Some(seen) = case.get("seen").and_then(Value::as_str) {
            assert_eq!(person.seen(), seen, "{name}");
        }
    }
}

#[test]
fn the_mouse_puts_the_cursor_and_selects() {
    let mut person = Person::new("one two\n\nthree ñandú four");
    person.press_at(700.0, 33.0, 1);
    assert_eq!(person.note().2, 7);
    person.press_at(100.0, 60.0, 1);
    assert_eq!(person.note().2, 8);
    person.press_at(100.0, 87.0, 2);
    let (text, anchor, head) = person.note();
    assert_eq!(&text[anchor.min(head)..anchor.max(head)], "ñandú");
    person.press_at(100.0, 500.0, 1);
    assert_eq!(person.note().2, text.len());
    let runtime = person.window.runtime_mut();
    runtime.pointer_down(700.0, 33.0);
    runtime.pointer_move(400.0, 60.0);
    runtime.pointer_move(700.0, 87.0);
    runtime.pointer_up(700.0, 87.0);
    person.window.step_frame().unwrap();
    assert_eq!((person.note().1, person.note().2), (7, text.len()));
    person.picture("window-selected.png");
}

#[test]
fn up_and_down_go_by_the_lines_that_are_seen() {
    let folded = "some words ".repeat(20);
    let mut person = Person::new(&folded);
    person.key("down");
    let (_, _, head) = person.note();
    assert!(head > 40 && head < 120, "{head}");
    person.key("up");
    assert_eq!(person.note().2, 0);
    for _ in 0..9 {
        person.key("down");
    }
    assert_eq!(person.note().2, folded.len());
}

#[test]
fn the_cursor_is_seen_in_a_line_that_is_taller_than_the_window() {
    let mut person = Person::new(&format!("{}\n{}", "one\n".repeat(100), "some words ".repeat(500)));
    for (key, low, high) in [("cmd+down", 400.0, 600.0), ("cmd+left", 0.0, 200.0), ("cmd+up", 0.0, 100.0), ("cmd+down", 400.0, 600.0)] {
        person.key(key);
        person.window.step_frames(2).unwrap();
        let (_, y) = person.window.runtime_mut().find("cursor").unwrap();
        assert!(y > low && y < high, "{key}: {y}");
    }
}

#[test]
fn what_is_composed_is_seen_before_it_is_in_the_text() {
    let mut person = Person::new("A note with accents: ñandú, café\nand emoji 👩‍👩‍👧 🇦🇷, in a line that is long enough to be folded in two because the window is not so wide as it is\n\nlast ");
    person.key("cmd+down");
    person.window.runtime_mut().ime(Ime::Preedit("´".into(), Some((2, 2)), Vec::new()));
    person.window.step_frame().unwrap();
    assert!(person.note().0.ends_with("last "));
    person.picture("window-composed.png");
}

#[test]
fn to_paste_without_a_text_changes_nothing() {
    let mut person = Person::new("one");
    person.key("cmd+a");
    person.key("cmd+v");
    assert_eq!(person.note(), ("one".into(), 0, 3));
}

#[test]
fn a_note_of_a_megabyte_is_written_in() {
    let line = "Some words of a note, with **bold** ones and ñ.";
    let mut person = Person::new(&vec![line; 21_400].join("\n"));
    let middle = person.window.state_mut().field.note.byte_of(10_000, 4);
    person.window.state_mut().field.note.select(middle, middle);
    let mut times = Vec::new();
    for _ in 0..100 {
        let start = std::time::Instant::now();
        person.write("a");
        times.push(start.elapsed().as_secs_f32() * 1000.0);
    }
    times.sort_by(f32::total_cmp);
    println!("a key in 1 MB: {:.1} ms in the middle, {:.1} ms at worst", times[50], times[99]);
    assert_eq!(person.window.state_mut().field.note.lines[10_000].text, format!("Some{}{}", "a".repeat(100), &line[4..]));
    person.key("enter");
    person.write("b");
    let (_, y) = person.window.runtime_mut().find("cursor").unwrap();
    assert!(y > 13.0 && y < 587.0, "the line of the cursor is cut: {y}");
    person.picture("window-megabyte.png");
}

#[test]
fn the_other_lines_do_not_move_when_marks_show() {
    for line in ["# a", "## a", "### a", "#### a", "##### a", "###### a #", "a **b** _c_ ~~d~~ `e` [f](g) [[h]] \\*", "> a", ">", "- a", "- [ ] a", "- [x] **a**", "1. a", "---", "```", "# `a` *b*", "<https://a.b>"] {
        let mut person = Person::new(&format!("x\n{line}\nend"));
        let top = person.middle_of(2);
        person.key("down");
        person.key("cmd+left");
        for at in 0..=line.len() {
            assert_eq!(person.note().2, at + 2, "{line}");
            assert_eq!(person.middle_of(2), top, "{line} at {at}");
            person.key("right");
        }
    }
}

#[test]
fn the_mouse_goes_past_the_marks_that_hide_at_an_end() {
    let mut person = Person::new("y\nx **b**\n**b** x");
    person.press_at(400.0, 60.0, 1);
    assert_eq!(person.note().2, 9);
    person.press_at(100.0, 33.0, 1);
    person.press_at(20.5, 87.0, 1);
    assert_eq!(person.note().2, 10);
    // The two sides of a letter are of its word.
    for x in [37.0, 42.0] {
        person.press_at(100.0, 33.0, 1);
        person.press_at(x, 60.0, 2);
        assert_eq!((person.note().1.min(person.note().2), person.note().1.max(person.note().2)), (6, 7), "{x}");
    }
}

#[test]
fn the_marks_can_be_always_seen_and_a_text_put_in() {
    let text = "# a **b**\n- [x] c";
    let mut person = Person::new(text);
    person.key("cmd+down");
    person.write(" [[wh");
    let written = person.note();
    assert_eq!(person.seen(), "a b\n c [[wh");
    person.window.state_mut().field.shows_marks = true;
    person.window.step_frame().unwrap();
    assert_eq!(person.seen(), format!("{text} [[wh"));
    assert_eq!(person.note(), written);
    person.window.update(|ui, tx| field::replace(ui, 18, 22, "[[what]]", tx));
    person.write(".");
    assert_eq!(person.note(), (format!("{text} [[what]]."), 27, 27));
    person.key("cmd+z");
    person.key("cmd+z");
    assert_eq!(person.note(), written);
    person.window.state_mut().field.shows_marks = false;
    assert_eq!(person.seen(), "a b\n c [[wh");
}

#[test]
fn the_app_knows_that_the_text_changed() {
    let mut person = Person::new("one");
    type Step<'a> = &'a dyn Fn(&mut Person);
    let steps: [(Step, usize); 9] = [
        (&|person| person.write("ab"), 2),
        (&|person| person.key("shift+right"), 2),
        (&|person| person.key("cmd+c"), 2),
        (&|person| person.key("cmd+x"), 3),
        (&|person| person.key("cmd+v"), 4),
        (&|person| person.key("cmd+z"), 5),
        (&|person| person.press_at(100.0, 33.0, 1), 5),
        (&|person| person.compose(parse_owned(r#"["´","é"]"#).unwrap().as_array().unwrap()), 6),
        (&|person| person.window.update(|ui, tx| field::replace(ui, 0, 1, "x", tx)), 7),
    ];
    for (index, (does, changes)) in steps.into_iter().enumerate() {
        does(&mut person);
        assert_eq!(person.window.state_mut().changes, changes, "{index}");
    }
}

#[test]
fn a_field_with_no_scroll_moves_the_page_around_it() {
    let mut person = Person::new("");
    person.window.update(|ui, _| {
        ui.field = Field::new("note", &"some **words**\n".repeat(200), markdown::style);
        ui.field.scroller = Some("page".into());
    });
    person.window.step_frames(2).unwrap();
    assert_eq!(person.middle_of(0), 133.5);
    let runtime = person.window.runtime_mut();
    runtime.pointer_down(300.0, 160.0);
    runtime.pointer_up(300.0, 160.0);
    person.window.step_frames(2).unwrap();
    assert_eq!(person.note().2, 29);
    for keys in [vec!["down"; 50], vec!["cmd+down"], vec!["up"; 30], vec!["cmd+up"], vec!["cmd+down", "enter", "enter"]] {
        for key in &keys {
            person.key(key);
        }
        person.window.step_frames(3).unwrap();
        let (_, y) = person.window.runtime_mut().find("cursor").unwrap();
        assert!((13.0..=587.0).contains(&y), "{keys:?}: {y}");
    }
    assert_eq!(person.note().2, person.note().0.len());
}

#[test]
fn the_line_breaks_that_are_not_touched_keep_their_bytes() {
    let text = "- a\r\nb\rc\n\r\r\n\nñ\r\n";
    let mut person = Person::new(text);
    assert_eq!(person.note().0, text);
    person.key("cmd+right");
    person.key("enter");
    assert_eq!(person.note(), ("- a\r\n- \r\nb\rc\n\r\r\n\nñ\r\n".into(), 6, 6));
    person.key("cmd+z");
    assert_eq!(person.note().0, text);
    person.window.state_mut().field.note.select(2, 6);
    assert_eq!(person.window.state_mut().field.note.selected_text(), "a\nb\n");
    person.key("backspace");
    assert_eq!(person.note().0, "- c\n\r\r\n\nñ\r\n");
}

#[test]
fn the_rows_of_a_table_that_start_with_no_pipe_have_the_same_columns() {
    let text = "|one|two|\n|--|--|\na longer cell|b\n|c|d|\n\nAfter";
    let mut person = Person::new("");
    person.window.state_mut().field = Field::new("note", text, markdown::style);
    person.window.update(|_, tx| tx.blur());
    person.picture("window-table-pipes.png");
    for (y, word) in [(36.0, "two"), (68.0, "b\n"), (100.0, "d|")] {
        person.window.state_mut().field.note.select(0, 0);
        person.window.update(|_, tx| tx.blur());
        person.window.step_frames(3).unwrap();
        person.press_at(147.0, y, 1);
        let at = person.note().2;
        assert!(text[at..].starts_with(word), "{word}: {at}");
    }
}

#[test]
fn a_table_has_its_columns_in_line() {
    let text = "| Name | What it does |\n|------|:-:|\n| **A longer name** | `code` and a [link](https://a.b) |\n| | A very long text that has to fold because it does not fit in what is left of the line, with *italics* too |\n| x | y |\n\nAfter";
    let mut person = Person::new("");
    person.window.state_mut().field = Field::new("note", text, markdown::style);
    person.window.update(|_, tx| tx.blur());
    person.window.step_frames(3).unwrap();
    person.picture("window-table.png");
    // The same side is the first letter of the second column in each line.
    for (y, word) in [(36.0, "What"), (68.0, "`code"), (128.0, "A very"), (187.0, "y |")] {
        person.window.state_mut().field.note.select(0, 0);
        person.press_at(148.0, y, 1);
        let at = person.note().2;
        assert!(text[at..].starts_with(word), "{word}: {at}");
        person.window.update(|_, tx| tx.blur());
        person.window.step_frames(3).unwrap();
    }
    person.press_at(257.0, 68.0, 1);
    assert_eq!(person.window.state_mut().links, ["https://a.b"]);
    // Up from the line below goes in the table, in the same column, and the table stays.
    person.press_at(25.0, 244.0, 1);
    for _ in 0..3 {
        person.key("up");
    }
    assert!(text[person.note().2..].starts_with("| A very"), "{}", &text[person.note().2..]);
}

/// The text with "^" where the cursor is.
fn marked(person: &mut Person) -> String {
    let (mut text, _, head) = person.note();
    text.insert(head, '^');
    text
}

#[test]
fn an_empty_table_is_written_in_and_its_columns_stay_lined_up() {
    let mut person = Person::new("");
    person.window.update(|ui, tx| {
        field::format(ui, "table", tx);
    });
    person.window.step_frames(2).unwrap();
    person.picture("window-table-empty.png");
    assert_eq!(marked(&mut person), "| ^    |     |\n| --- | --- |\n|     |     |\n");
    person.write("Name");
    assert_eq!(marked(&mut person), "| Name^ |     |\n| ---- | --- |\n|      |     |\n");
    person.key("tab");
    person.write("a|b 漢字");
    assert_eq!(marked(&mut person), "| Name | a\\|b 漢字^ |\n| ---- | --------- |\n|      |           |\n");
    person.key("tab");
    person.write("x");
    person.key("shift+tab");
    assert_eq!(marked(&mut person), "| Name | a\\|b 漢字^ |\n| ---- | --------- |\n| x    |           |\n");
    // Enter goes below, and makes a row after the last one.
    person.key("enter");
    person.key("enter");
    person.write("z");
    assert_eq!(marked(&mut person), "| Name | a\\|b 漢字 |\n| ---- | --------- |\n| x    |           |\n|      | z^         |\n");
    person.key("tab");
    person.write("end");
    assert!(marked(&mut person).ends_with("| z         |\n| end^  |           |\n"), "{}", marked(&mut person));
    person.picture("window-table-written.png");
    person.press_at(120.0, 68.0, 1);
    person.write("q");
    assert!(marked(&mut person).contains("\n| x    | q^ "), "{}", marked(&mut person));
}

#[test]
fn the_keys_of_a_table_stay_in_its_cells_and_leave_it_by_its_edges() {
    let table = "| ab  | c   |\n| --- | --- |\n| d   |     |";
    let mut person = Person::new(table);
    person.window.state_mut().field.note.select(2, 2);
    for (key, seen) in [("right", "| a^b"), ("right", "| ab^  |"), ("right", "| ^c"), ("right", "| c^"), ("right", "| ^d"), ("left", "| c^"), ("left", "| ^c"), ("left", "| ab^"), ("end", "| ab^"), ("home", "| ^ab"), ("down", "| ^d"), ("up", "| ^ab")] {
        person.key(key);
        assert!(marked(&mut person).contains(seen), "{key} {seen}: {}", marked(&mut person));
    }
    person.key("backspace");
    assert_eq!(person.note().0, table);
    person.key("up");
    assert_eq!(marked(&mut person), format!("^\n{table}"));
    person.key("down");
    person.key("down");
    person.key("down");
    assert_eq!(marked(&mut person), format!("\n{table}\n^"));
    person.write("after");
    assert_eq!(person.note().0, format!("\n{table}\n\nafter"));
    for _ in 0..6 {
        person.key("left");
    }
    person.key("backspace");
    assert_eq!(marked(&mut person), "\n| ab  | c   |\n| --- | --- |\n| d   | ^    |\n\nafter");
}

#[test]
fn what_is_written_in_a_table_is_undone_a_word_at_a_time() {
    let table = "|a|b|\n|-|-|\n|||";
    let mut person = Person::new(table);
    person.window.state_mut().field.note.select(2, 2);
    person.write("long word");
    assert_eq!(marked(&mut person), "| along word^ | b   |\n| ---------- | --- |\n|            |     |");
    person.key("cmd+z");
    assert_eq!(marked(&mut person), "| along^ | b   |\n| ----- | --- |\n|       |     |");
    person.key("cmd+z");
    assert_eq!(person.note().0, table);
}

#[test]
fn a_cell_that_a_row_lacks_is_written_when_it_is_pressed() {
    let mut person = Person::new("| one | two |\n|---|---|\n| c |\n\nend");
    person.press_at(100.0, 68.0, 1);
    assert_eq!(marked(&mut person), "| one | two |\n| --- | --- |\n| c   | ^    |\n\nend");
    person.write("x");
    person.key("cmd+z");
    person.key("cmd+z");
    assert_eq!(person.note().0, "| one | two |\n|---|---|\n| c |\n\nend");
}

#[test]
fn the_buttons_of_a_table_add_and_remove_a_row_and_a_column() {
    let mut person = Person::new("above\n\n| a | b |\n| --- | --- |\n| c | d |\n\nend");
    person.window.state_mut().field.theme.padding = 60.0;
    person.window.update(|_, _| {});
    person.window.step_frames(2).unwrap();
    let move_to = |person: &mut Person, x: f32, y: f32| {
        person.window.runtime_mut().pointer_move(x, y);
        person.window.step_frames(2).unwrap();
    };
    let press = |person: &mut Person, says: &str| {
        let (x, y) = person.window.runtime_mut().find(says).unwrap_or_else(|| panic!("no {says}"));
        person.press_at(x, y, 1);
    };
    assert!(person.window.runtime_mut().find("Remove this row").is_none());
    move_to(&mut person, 80.0, 162.0);
    person.picture("window-table-buttons.png");
    press(&mut person, "Add a row below this one");
    assert_eq!(marked(&mut person), "above\n\n| a   | b   |\n| --- | --- |\n| c   | d   |\n| ^    |     |\n\nend");
    press(&mut person, "Remove this row");
    assert_eq!(marked(&mut person), "above\n\n| a   | b   |\n| --- | --- |\n| ^c   | d   |\n\nend");
    press(&mut person, "Add a column after this one");
    assert_eq!(marked(&mut person), "above\n\n| a   |     | b   |\n| --- | --- | --- |\n| c   | ^    | d   |\n\nend");
    person.write("x");
    assert!(person.window.runtime_mut().find("Remove this row").is_none());
    move_to(&mut person, 500.0, 300.0);
    move_to(&mut person, 200.0, 162.0);
    press(&mut person, "Remove this column");
    assert_eq!(marked(&mut person), "above\n\n| a   |     |\n| --- | --- |\n| c   | ^x   |\n\nend");
    move_to(&mut person, 500.0, 300.0);
    assert!(person.window.runtime_mut().find("Remove this row").is_none());
}

#[test]
fn a_selection_over_cells_takes_their_words_and_not_the_table() {
    let mut person = Person::new("| one | two |\n| --- | --- |\n| 3   | 4   |");
    person.window.state_mut().field.note.select(3, 31);
    person.write("x");
    assert_eq!(marked(&mut person), "| ox^  |     |\n| --- | --- |\n|     | 4   |");
    person.compose(&["に".into(), "にほん".into(), "日本|".into()]);
    assert_eq!(person.note().0, "| ox日本\\| |     |\n| -------- | --- |\n|          | 4   |");
    person.copy(ClipboardContent::new("p|q\nr"));
    person.key("cmd+v");
    assert!(person.note().0.starts_with("| ox日本\\|p\\|q r |"), "{}", person.note().0);
}

#[test]
fn a_table_that_is_selected_whole_goes_away_or_is_written_over_and_one_undo_brings_it_back() {
    let around = "one\n\n| a | b |\n|---|---|\n| c | d |\n\nend";
    // The two ends of what is selected, and the text that is left before and after what is written.
    for (from, to, before, after) in [(7, 32, "one\n\n", "\n\nend"), (5, 34, "one\n\n", "\n\nend"), (1, 32, "o", "\n\nend"), (7, 37, "one\n\n", "nd")] {
        for (anchor, head) in [(from, to), (to, from)] {
            for (key, written) in [("backspace", ""), ("delete", ""), ("cmd+x", ""), ("enter", "\n"), ("shift+enter", "\n"), ("", "xy")] {
                let mut person = Person::new(around);
                person.window.state_mut().field.note.select(anchor, head);
                if key.is_empty() {
                    person.write(written);
                } else {
                    person.key(key);
                }
                assert_eq!(person.note().0, format!("{before}{written}{after}"), "{anchor} {head} {key}");
                person.key("cmd+z");
                assert_eq!(person.note().0, around, "{anchor} {head} {key}");
            }
        }
    }
}

#[test]
fn shift_and_the_arrows_select_to_the_edge_of_a_note_that_is_a_table() {
    let text = "| a | b |\n|---|---|\n| c | d |";
    for (at, key, edge) in [(22, "shift+down", text.len()), (2, "shift+up", 0)] {
        let mut person = Person::new(text);
        person.window.state_mut().field.note.select(at, at);
        person.window.update(|_, _| {});
        person.window.step_frames(2).unwrap();
        person.key(key);
        let (_, anchor, head) = person.note();
        assert_eq!((anchor, head), (at, edge), "{key}");
    }
}

#[test]
fn a_block_that_is_selected_goes_away_from_above_and_from_below() {
    let empty = "|   |   |\n| --- | --- |\n|   |   |";
    let ruled = format!("---\n\n{empty}");
    for block in [empty, &ruled, "| a | b |\n|---|---|\n| c | d |", "---", "```\na\n\n```", "![a](1-1.png)", "[[a]]", "> \n> a", "- \n- [ ] a\n1. b"] {
        let text = format!("one\n\n{block}\n\nend");
        for (is_up, by_keys, key) in [(false, false, "backspace"), (true, false, "delete"), (false, true, "delete"), (true, true, "backspace")] {
            let mut person = Person::new(&text);
            let last = text.matches('\n').count() - 1;
            let mut ends = [person.middle_of(1), person.middle_of(last)];
            if is_up {
                ends.reverse();
            }
            if by_keys {
                person.press_at(30.0, ends[0], 1);
                for _ in 0..last * 2 {
                    person.key(if is_up { "shift+up" } else { "shift+down" });
                }
            } else {
                let runtime = person.window.runtime_mut();
                runtime.pointer_down(30.0, ends[0]);
                runtime.pointer_move(200.0, (ends[0] + ends[1]) / 2.0);
                runtime.pointer_move(30.0, ends[1]);
                runtime.pointer_up(30.0, ends[1]);
                person.window.step_frame().unwrap();
            }
            let (_, anchor, head) = person.note();
            let (from, to) = (anchor.min(head), anchor.max(head));
            assert!(from <= 4 && to >= text.len() - 4 || !by_keys && from == 4 && to == text.len() - 4, "{block} {is_up} {by_keys} {from} {to}");
            person.key(key);
            assert_eq!(person.note().0, format!("{}{}", &text[..from], &text[to..]), "{block} {is_up} {by_keys}");
        }
    }
}

#[test]
fn a_picture_is_seen_with_its_size_and_never_bigger_than_it_is() {
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/previews/");
    let cache = ImageCache::new(Arc::new(|| {}));
    let images = ["16-9.png", "1-1.png", "9-16.png", "wide.png", "tall.png", "moving.gif", "lost.png"].map(|name| (name, cache.load(std::fs::read(format!("{folder}{name}")).unwrap_or_default())));
    for (name, image) in &images {
        assert_eq!(image.wait().is_ok(), *name != "lost.png", "{name}");
    }
    let text = "x\n![one](191-100.png)\na ![two](moving.gif)![three](16-9.png) b\n![no](no) ![](no)\n![lost](lost.png)\n|a|\n|-|\n|![d](1-1.png)|";
    let mut person = Person::new(text);
    person.window.update(|ui, _| {
        ui.field.theme.picture_height = 100.0;
        ui.field.picture = Box::new(move |address| {
            let name = if address == "191-100.png" { "16-9.png" } else { address };
            let (_, image) = images.iter().find(|(its, _)| *its == name)?;
            Some(Picture { image: image.clone(), size: (address == "191-100.png").then_some([1200.0, 628.0]) })
        });
    });
    person.picture("window-pictures.png");
    let before = person.middle_of(2);
    person.press_at(60.0, 90.0, 1);
    person.picture("window-pictures-near.png");
    assert_eq!(person.note().2, 2);
    // Its words are a line above it now.
    assert!((person.middle_of(2) - before - 27.0).abs() < 3.0);
    person.key("down");
    assert_eq!(person.note().2, 22);
    for (key, head) in [("shift+up", 2), ("shift+down", 22), ("shift+up", 2), ("shift+up", 0), ("shift+down", 2), ("down", 22), ("up", 2)] {
        person.key(key);
        assert_eq!(person.note().2, head, "{key}");
    }
    assert_eq!(person.note().0, text);
}

const LINKS: &str = r#"{ "name": "links", "address": "/links", "complete": [{ "starts": "[[", "ends": "]]", "route": "GET /find?q=" }, { "starts": "@", "route": "GET /names?q=" }] }"#;

fn person_with_links(text: &str) -> Person {
    let mut person = Person::new(text);
    options::add_plugin(&mut person.window.state_mut().field, LINKS).unwrap();
    person
}

#[test]
fn a_link_is_completed_with_what_a_plugin_answers() {
    let mut person = person_with_links("");
    person.write("a [[tw o");
    let paths: Vec<_> = person.window.state_mut().asked.iter().map(|(_, path)| path.clone()).collect();
    assert_eq!(paths, ["", "t", "tw", "tw%20", "tw%20o"].map(|words| format!("/links/find?q={words}")));
    assert!(!person.has_list());
    let all = r#"[{ "title": "Two", "text": "in one", "insert": "two" }, { "title": "Three" }, { "title": "A very long name of a page that does not fit", "text": "Archive of old things" }]"#;
    person.answer(4, Some(all));
    assert!(person.has_list());
    person.picture("window-options.png");
    for key in ["down", "down", "down", "up", "up", "enter"] {
        person.key(key);
    }
    assert_eq!(person.note(), ("a [[Three]]".into(), 11, 11));
    assert!(!person.has_list());
    person.key("cmd+z");
    assert_eq!(person.note().0, "a [[tw o]]");
    // The mouse chooses too, and the field keeps the keys.
    person.answer(5, Some(all));
    let (x, y) = person.window.runtime_mut().find("rubric-options/0").unwrap();
    person.press_at(x, y, 1);
    person.write(" b");
    assert_eq!(person.note().0, "a [[two]] b");
}

#[test]
fn an_option_that_is_chosen_can_ask_its_plugin_to_do_something() {
    let mut person = person_with_links("");
    person.write("[[a");
    person.answer(1, Some(r#"[{ "title": "Ann" }, { "title": "Ana", "post": "/links/make?of=ana" }]"#));
    person.key("down");
    person.key("enter");
    assert_eq!((person.note().0, person.window.state_mut().asked[2].1.as_str()), ("[[Ana]]".into(), "POST /links/make?of=ana"));
    person.answer(2, Some(r#"[{ "title": "of no question" }]"#));
    assert!(!person.has_list());
    person.write(" [[b");
    person.answer(4, Some(r#"[{ "title": "b", "post": 7 }]"#));
    assert!(!person.has_list());
}

#[test]
fn a_link_closes_itself_and_its_end_is_gone_over_and_erased() {
    let mut person = person_with_links("");
    person.write("a [[");
    assert_eq!(person.note(), ("a [[]]".into(), 4, 4));
    person.key("backspace");
    assert_eq!(person.note(), ("a ".into(), 2, 2));
    person.write("[[b]] c");
    assert_eq!(person.note().0, "a [[b]] c");
}

#[test]
fn a_list_waits_for_its_answer_and_an_answer_can_only_say_something() {
    let mut person = person_with_links("");
    person.write("[[a");
    person.answer(1, Some(r##"{ "options": [{ "title": "Ann", "text": "People" }, { "title": "Ana" }], "help": "# for a part, | for the text that is shown" }"##));
    person.picture("window-help.png");
    // The list of before is seen until the next one comes, and Enter is for that one.
    person.write("n");
    assert!(person.has_list());
    person.key("enter");
    assert_eq!(person.note().0, "[[an]]");
    person.answer(2, Some(r#"[{ "title": "Ann" }]"#));
    assert_eq!((person.note().0, person.has_list()), ("[[Ann]]".into(), false));
    person.key("left");
    person.key("left");
    person.write("|b");
    person.answer(4, Some(r#"{ "title": "Text shown", "text": "Ann" }"#));
    person.window.step_frames(2).unwrap();
    assert!(person.window.runtime_mut().find("rubric-said").is_some());
    person.picture("window-said.png");
    person.key("enter");
    assert_eq!(person.note(), ("[[Ann|b]]".into(), 9, 9));
    assert!(person.window.runtime_mut().find("rubric-said").is_none());
}

#[test]
fn an_answer_that_is_late_wrong_or_never_comes_changes_nothing() {
    let mut person = person_with_links("");
    person.write("[[ab");
    person.answer(2, Some(r#"[{ "title": "ab" }]"#));
    person.answer(1, Some(r#"[{ "title": "a" }]"#));
    assert!(person.has_list());
    for (index, wrong) in [None, Some(""), Some("7"), Some("{}"), Some("[null]"), Some("[{}]"), Some(r#"[{ "title": 7 }]"#), Some(r#"[{ "title": "" }]"#), Some(r#"[{ "title": "a\nb" }]"#), Some(r#"[{ "title": "a", "insert": null }]"#), Some("[]")].into_iter().enumerate() {
        person.write("c");
        person.answer(3 + index, wrong);
        assert!(!person.has_list(), "{wrong:?}");
    }
    person.write("d");
    person.window.step_frames(6 * 60).unwrap();
    person.answer(14, Some(r#"[{ "title": "too late" }]"#));
    assert!(!person.has_list());
    // Without a list the keys are of the note, and once it is shut it stays so until the cursor leaves.
    person.write("e");
    person.answer(15, Some(r#"[{ "title": "e" }]"#));
    person.key("escape");
    person.write("f");
    assert_eq!(person.window.state_mut().asked.len(), 16);
    person.key("enter");
    assert_eq!(person.note().0, format!("[[ab{}def\n]]", "c".repeat(11)));
    assert!(options::add_plugin(&mut person.window.state_mut().field, "{}").is_err());
    let why = options::add_plugin(&mut person.window.state_mut().field, r#"{ "name": "x", "address": "x" }"#);
    assert_eq!(why.unwrap_err(), "its address does not start with / or https://");
}

#[test]
fn an_app_can_answer_at_once() {
    let mut person = person_with_links("");
    person.window.state_mut().answer = Some(r#"[{ "title": "Ann", "insert": "ann" }]"#);
    person.write("hi @a");
    assert!(person.has_list());
    // It is below the cursor of now, also when what was written moved it.
    let place = |person: &mut Person| person.window.runtime_mut().find("rubric-options").unwrap();
    let (x, y) = place(&mut person);
    person.press(Key::Text("mmmmmmmm".into()), Mods::NONE);
    person.window.step_frame().unwrap();
    assert!(place(&mut person).0 > x + 80.0 && place(&mut person).1 == y);
    person.key("tab");
    assert_eq!(person.note().0, "hi @ann");
    assert!(!person.has_list());
    person.write(" @");
    assert!(person.has_list());
    person.window.update(|_, tx| tx.blur());
    assert!(!person.has_list());
}

const CARDS: &str = r#"{ "name": "cards", "address": "/cards", "card": [{ "starts": "[[", "route": "GET /note?of=" }, { "starts": "![[", "route": "GET /note?of=" }, { "starts": "https://", "route": "GET /page?of=" }] }"#;

fn person_with_cards(text: &str) -> Person {
    let mut person = Person::new(text);
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/previews/");
    let cache = ImageCache::new(Arc::new(|| {}));
    person.window.update(|ui, tx| {
        options::add_plugin(&mut ui.field, CARDS).unwrap();
        ui.field.picture = Box::new(move |address| {
            let image = cache.load(std::fs::read(format!("{folder}{address}")).ok()?);
            image.wait().ok()?;
            Some(Picture { image, size: None })
        });
        tx.blur();
    });
    person.window.step_frames(2).unwrap();
    person
}

impl Person {
    fn paths(&mut self) -> Vec<String> {
        self.window.state_mut().asked.iter().map(|(_, path)| path.clone()).collect()
    }

    fn has_card(&mut self, path: &str) -> bool {
        self.window.runtime_mut().find(&format!("card {path}")).is_some()
    }
}

#[test]
fn a_link_that_is_alone_in_its_line_has_a_card_below_it() {
    let text = "[[a b]]\nand [[c]]\n  <https://x.org/é>  \n[[none]]\n[[bad]]\n![p](no.png)\nend";
    let mut person = person_with_cards(text);
    assert_eq!(person.paths(), ["/cards/note?of=a%20b", "/cards/page?of=https%3A%2F%2Fx.org%2F%C3%A9", "/cards/note?of=none", "/cards/note?of=bad"]);
    let before: Vec<_> = (0..7).map(|line| person.middle_of(line)).collect();
    // The middle of a line is the one of its words and its card.
    assert!((before[3] - before[2] - 27.0 - 122.0).abs() < 2.0, "{before:?}");
    person.answer(0, Some(r#"{ "title": "How to grow tomatoes", "text": "From the seed to the plate: what to do each month, how much water they need, and why the leaves turn yellow when the summer ends.", "picture": "16-9.png" }"#));
    person.answer(1, Some(r#"{ "title": "A video of a garden with a title that is so long that it does not fit in one line of the card", "text": 7, "picture": "9-16.png", "isVideo": true }"#));
    person.answer(3, Some(r#"{ "text": "no title" }"#));
    assert_eq!((0..7).map(|line| person.middle_of(line)).collect::<Vec<_>>(), before);
    person.picture("window-cards.png");
    person.answer(2, Some("null"));
    assert!(!person.has_card("/cards/note?of=none") && person.has_card("/cards/note?of=bad"));
    assert!((before[6] - person.middle_of(6) - 122.0).abs() < 2.0);
    // A press on one is a press on its link, and the cursor stays where it is.
    let (x, y) = person.window.runtime_mut().find("card /cards/note?of=a%20b").unwrap();
    person.press_at(x, y, 1);
    assert_eq!((person.window.state_mut().links.clone(), person.note().2), (vec!["a b".to_string()], 0));
    person.window.update(|ui, _| ui.field.shows_marks = true);
    person.window.step_frame().unwrap();
    assert!(!person.has_card("/cards/note?of=a%20b"));
    person.window.update(|ui, _| ui.field.shows_marks = false);
    person.window.step_frames(2).unwrap();
    assert!(person.has_card("/cards/note?of=a%20b"));
    assert_eq!((person.paths().len(), person.note().0), (4, text.into()));
}

#[test]
fn a_picture_that_the_app_has_not_is_the_card_or_the_picture_that_a_plugin_says() {
    let text = "![a page](https://x.org/a)\n![a photo](https://x.org/b)\n![gone](https://x.org/c)\n[a link](https://y.org) https://z.org\nend";
    let mut person = person_with_cards(text);
    let paths = ["a", "b", "c"].map(|name| format!("/cards/page?of=https%3A%2F%2Fx.org%2F{name}"));
    assert_eq!(person.paths(), paths);
    let before = person.middle_of(4);
    person.answer(0, Some(r#"{ "title": "A page", "text": "said" }"#));
    assert_eq!(person.middle_of(4), before);
    person.answer(1, Some(r#"{ "title": "A photo", "picture": "16-9.png", "isPicture": true, "width": 320, "height": 180 }"#));
    person.answer(2, Some("null"));
    assert_eq!(paths.map(|path| person.has_card(&path)), [true, false, false]);
    person.picture("window-previews.png");
    let (x, y) = person.window.runtime_mut().find("card /cards/page?of=https%3A%2F%2Fx.org%2Fa").unwrap();
    person.press_at(x, y, 1);
    assert_eq!(person.window.state_mut().links, ["https://x.org/a"]);
    // Where the cursor is, it is seen as it is written, and its card stays.
    person.window.update(|_, tx| tx.focus("note", false));
    person.key("cmd+up");
    assert!(person.has_card("/cards/page?of=https%3A%2F%2Fx.org%2Fa"));
    person.key("down");
    assert_eq!(person.note(), (text.into(), 27, 27));
}

#[test]
fn a_note_that_is_shown_inside_of_another_one_is_drawn_by_the_app() {
    let mut person = person_with_cards("a\n![[tall]]\nb\n![[other]]\nend");
    assert_eq!(person.paths(), ["/cards/note?of=tall", "/cards/note?of=other"]);
    let before = person.middle_of(2);
    for at in [0, 1] {
        person.answer(at, Some(r#"{ "title": "A note", "isDrawn": true }"#));
    }
    person.window.step_frames(2).unwrap();
    assert!((person.middle_of(2) - before - (300.0 - 112.0)).abs() < 1.0);
    assert_eq!(["tall", "other"].map(|name| person.has_card(&format!("/cards/note?of={name}"))), [false, true]);
    let (x, y) = person.window.runtime_mut().find("own").unwrap();
    person.press_at(x, y, 1);
    assert_eq!(person.window.state_mut().links, ["own"]);
    person.window.update(|_, tx| tx.focus("note", false));
    person.key("cmd+up");
    for (key, line) in [("down", 1), ("down", 2), ("up", 1), ("up", 0)] {
        person.key(key);
        person.window.step_frames(2).unwrap();
        let head = person.note().2;
        assert_eq!(person.window.state_mut().field.note.place_of(head).0, line, "{key}");
    }
}

#[test]
fn the_keys_go_past_a_card_and_an_address_is_not_asked_while_it_is_written() {
    let mut person = person_with_cards("[[a]]\nb");
    person.window.update(|_, tx| tx.focus("note", false));
    person.answer(0, Some(r#"{ "title": "A" }"#));
    for (key, head) in [("right", 1), ("down", 7), ("up", 5), ("shift+down", 7), ("cmd+down", 7)] {
        person.key(key);
        assert_eq!(person.note().2, head, "{key}");
    }
    person.write("\n<https://x.org/ab>");
    person.window.step_frame().unwrap();
    assert_eq!(person.paths().len(), 1);
    person.key("up");
    person.window.step_frames(2).unwrap();
    assert_eq!(person.paths()[1..], ["/cards/page?of=https%3A%2F%2Fx.org%2Fab"]);
    // One that comes too late is as one that failed.
    person.window.step_frames(6 * 60).unwrap();
    person.answer(1, Some("null"));
    assert!(person.has_card("/cards/page?of=https%3A%2F%2Fx.org%2Fab"));
}

#[test]
fn a_link_among_other_words_has_its_card_while_the_mouse_rests_on_it() {
    let mut person = person_with_cards(&format!("one\nsee [[a]] and [[none]] here{}", "\nmore".repeat(40)));
    assert!(person.paths().is_empty());
    let y = person.middle_of(1);
    let rest = |person: &mut Person, x: f32, y: f32, frames: usize| {
        for x in [x, x + 1.0] {
            person.window.runtime_mut().pointer_move(x, y);
            person.window.step_frame().unwrap();
        }
        person.window.step_frames(frames).unwrap();
    };
    let is_seen = |person: &mut Person| person.window.runtime_mut().find("rubric-peek").is_some();
    // See, the link, and.
    let (see, link) = (30.0, 59.0);
    rest(&mut person, link, y, 5);
    rest(&mut person, see, y, 60);
    assert!(person.paths().is_empty());
    rest(&mut person, link, y, 30);
    assert_eq!(person.paths(), ["/cards/note?of=a"]);
    assert!(!is_seen(&mut person));
    person.answer(0, Some(r#"{ "title": "How to grow tomatoes", "text": "From the seed to the plate.", "picture": "16-9.png" }"#));
    assert!(is_seen(&mut person));
    person.window.step_frames(20).unwrap();
    person.picture("window-peek.png");
    // The mouse can go to it, and a press on it is one on the link.
    let (_, middle) = person.window.runtime_mut().find("rubric-peek").unwrap();
    rest(&mut person, link, middle, 40);
    assert!(is_seen(&mut person));
    person.press_at(link, middle, 1);
    person.window.step_frames(40).unwrap();
    assert_eq!(person.window.state_mut().links, ["a"]);
    assert!(!is_seen(&mut person));
    // It goes away when the mouse leaves, with a key, and when the text moves.
    for how in ["leaves", "key", "wheel"] {
        rest(&mut person, see, y, 5);
        rest(&mut person, link, y, 40);
        assert!(is_seen(&mut person), "{how}");
        match how {
            "leaves" => rest(&mut person, see, y, 40),
            "key" => {
                person.window.update(|_, tx| tx.focus("note", false));
                person.key("down");
                person.window.step_frames(40).unwrap();
            }
            _ => {
                person.window.runtime_mut().wheel(link, y, -60.0);
                person.window.step_frames(40).unwrap();
            }
        }
        assert!(!is_seen(&mut person), "{how}");
    }
    assert_eq!(person.paths().len(), 1);
}

/// A field as the one of a message: it grows up to four lines, and Enter sends.
fn person_with_message() -> Person {
    let mut person = person_with_links("");
    person.window.update(|ui, _| {
        ui.sends = true;
        ui.field.limit = Some(4.0 * 27.0);
        ui.field.hint = "Write a message".into();
        ui.field.theme.padding = 0.0;
    });
    person.window.step_frames(2).unwrap();
    person
}

#[test]
fn what_the_app_writes_in_a_field_can_be_undone() {
    let mut person = person_with_message();
    person.write("ñ hi @a there");
    person.window.update(|ui, tx| ui.field.amend("ñ hi @ana there", 10, tx));
    let now = |person: &mut Person| (person.window.state_mut().field.note.text(), person.window.state_mut().field.note.head, person.window.state_mut().changes);
    let changes = "ñ hi @a there".chars().count();
    assert_eq!(now(&mut person), ("ñ hi @ana there".into(), 10, changes));
    person.key("cmd+z");
    assert_eq!(now(&mut person).0, "ñ hi @a there");
}

#[test]
fn a_style_is_given_to_what_is_selected_and_says_that_it_is_on() {
    let mut person = person_with_message();
    person.write("one two");
    assert!(person.window.state_mut().field.selected_at().is_none());
    person.key("alt+shift+left");
    person.window.update(|ui, tx| { field::format(ui, "bold", tx); });
    let field = &person.window.state_mut().field;
    assert_eq!((field.note.text(), field.now().collect::<Vec<_>>()), ("one **two**".into(), vec!["bold"]));
    person.key("cmd+z");
    assert_eq!(person.window.state_mut().field.note.text(), "one two");
}

#[test]
fn it_says_where_what_is_selected_starts() {
    let mut person = person_with_message();
    person.write("one two\nthree four");
    let end = person.window.runtime_mut().find("cursor").unwrap();
    person.key("cmd+up");
    let start = person.window.runtime_mut().find("cursor").unwrap();
    person.key("cmd+shift+down");
    let down = person.window.state_mut().field.selected_at().unwrap();
    let middle = down[1] + down[3] / 2.0;
    person.key("cmd+shift+up");
    assert!(person.window.state_mut().field.selected_at().is_none());
    person.key("cmd+down");
    person.key("cmd+shift+up");
    let up = person.window.state_mut().field.selected_at().unwrap();
    assert!(middle < end.1 && (middle - start.1).abs() < 1.0 && (down[0] - start.0).abs() < 1.0, "{down:?} {start:?}");
    assert_eq!(up, down);
}

#[test]
fn a_press_on_a_link_puts_the_cursor_where_links_are_not_opened() {
    let mut person = person_with_message();
    person.window.state_mut().field.opens_links = false;
    person.write("see https://a.example/there now");
    let (x, y) = person.window.runtime_mut().find("cursor").unwrap();
    person.window.runtime_mut().pointer_down(x - 100.0, y);
    person.window.runtime_mut().pointer_up(x - 100.0, y);
    person.window.step_frames(2).unwrap();
    assert!(person.window.state_mut().links.is_empty());
    assert!((5..27).contains(&person.window.state_mut().field.note.head));
}

#[test]
fn a_field_grows_from_one_line_up_to_a_limit() {
    let mut person = person_with_message();
    let height = |person: &mut Person| person.window.runtime_mut().find("place").unwrap().1 * 2.0;
    assert_eq!(height(&mut person), 27.0);
    person.picture("window-hint.png");
    person.write("**one**");
    assert_eq!(height(&mut person), 27.0);
    person.key("shift+enter");
    person.write("two");
    assert_eq!(height(&mut person), 54.0);
    for _ in 0..4 {
        person.key("shift+enter");
        person.write("- more");
    }
    assert_eq!(height(&mut person), 108.0);
    person.window.step_frames(2).unwrap();
    person.picture("window-message.png");
    assert_eq!(person.middle_of(5), 108.0 - 13.5);
    person.key("enter");
    assert_eq!(height(&mut person), 27.0);
}

#[test]
fn the_list_of_a_field_at_the_bottom_is_above_it() {
    let mut person = person_with_message();
    person.window.state_mut().is_low = true;
    let names: Vec<_> = (0..30).map(|i| format!(r#"{{ "title": "Person {i}", "text": "agent" }}"#)).collect();
    person.window.state_mut().answer = Some(format!("[{}]", names.join(",")).leak());
    person.write("hi @");
    person.window.step_frames(2).unwrap();
    person.picture("window-low.png");
    let middle = |person: &mut Person, key: &str| person.window.runtime_mut().find(key).unwrap().1;
    let (list, line) = (middle(&mut person, "rubric-options"), person.middle_of(0));
    assert!(list < line - 100.0, "{list} {line}");
    // The one that is chosen is always seen.
    person.key("up");
    person.window.step_frames(2).unwrap();
    assert!((list - 130.0..list + 130.0).contains(&middle(&mut person, "rubric-options/29")));
}

#[test]
fn the_app_can_take_enter_and_what_was_sent_does_not_come_back() {
    let mut person = person_with_message();
    person.key("enter");
    assert_eq!(person.note().0, "\n");
    person.key("backspace");
    person.write("- a");
    person.key("shift+enter");
    person.write("b");
    person.key("enter");
    assert_eq!(person.window.state_mut().sent, ["- a\nb"]);
    assert_eq!(person.note(), (String::new(), 0, 0));
    person.key("cmd+z");
    person.write("c");
    assert_eq!(person.note(), ("c".into(), 1, 1));
    // A list that is seen has the key before the app.
    person.window.state_mut().answer = Some(r#"[{ "title": "Ann" }]"#);
    person.write(" @a");
    person.key("enter");
    assert_eq!(person.note().0, "c @Ann");
    person.key("enter");
    assert_eq!(person.window.state_mut().sent.len(), 2);
    // What is composed has the keys before the list and the app.
    person.write("@");
    person.window.runtime_mut().ime(Ime::Preedit("に".into(), None, Vec::new()));
    person.window.step_frame().unwrap();
    for key in ["enter", "tab", "down", "escape", "shift+enter"] {
        person.key(key);
    }
    person.window.runtime_mut().ime(Ime::Commit("に".into()));
    person.window.step_frame().unwrap();
    assert_eq!(person.note().0, "@に");
    assert!(person.has_list());
    // The list of another question is seen until this one is answered, and if that never comes the key is for the app.
    person.window.state_mut().answer = None;
    person.write("b");
    person.window.step_frames(6 * 60).unwrap();
    person.key("enter");
    assert_eq!(person.window.state_mut().sent.last().unwrap(), "@にb");
}

fn person_with_pictures(text: &str) -> Person {
    let mut person = Person::new(text);
    person.window.state_mut().given = Some(Vec::new());
    person.window.step_frames(2).unwrap();
    person
}

impl Person {
    fn copy(&mut self, content: ClipboardContent) {
        self.window.update(|_, tx| tx.copy_rich(content));
        self.window.step_frame().unwrap();
    }

    fn write_given(&mut self, at: usize, text: Option<&str>) {
        self.window.update(|ui, tx| given::write_given(ui, ui.given.as_ref().unwrap()[at].0, text, tx));
        self.window.step_frame().unwrap();
    }

    fn names(&mut self) -> Vec<String> {
        self.window.state_mut().given.iter().flatten().map(|(_, names)| names.clone()).collect()
    }
}

#[test]
fn a_picture_that_is_pasted_is_written_where_it_was() {
    let mut person = person_with_pictures("one two");
    let png = include_bytes!("../../tests/previews/dot.png");
    let image = || ClipboardImage::from_png(&png[..]).unwrap();
    person.copy(ClipboardContent::default().with_image(image()));
    person.key("right");
    person.key("shift+right");
    person.key("cmd+v");
    // What was selected stays, since the app can answer nothing.
    assert_eq!(person.note(), ("one two".into(), 2, 2));
    assert_eq!(person.names(), [format!("{} bytes", png.len())]);
    person.write("X");
    person.key("cmd+v");
    person.write("Y");
    person.write_given(1, Some("![2]()"));
    person.write_given(0, Some("![1]()"));
    assert_eq!(person.note(), ("on![1]()X![2]()Ye two".into(), 16, 16));
    person.key("cmd+z");
    assert_eq!(person.note().0, "onX![2]()Ye two");
    // A file comes with its name, and a text of Office with a picture of it.
    person.copy(ClipboardContent::new("a.png").with_files(["/x/a.PNG".into(), "/x/b.txt".into()]));
    person.key("cmd+v");
    assert_eq!(person.names()[2..], ["/x/a.PNG"]);
    person.copy(ClipboardContent::new("words").with_html("<b>words</b>").with_image(image()));
    person.key("cmd+v");
    assert_eq!(person.note().0, "onX![2]()Ywordse two");
    // What is not kept writes nothing, nor what comes after the message was sent.
    let changes = person.window.state_mut().changes;
    person.write_given(2, None);
    person.copy(ClipboardContent::default().with_image(image()));
    person.key("cmd+v");
    person.window.update(|ui, tx| ui.field.open("new", tx));
    person.key("cmd+v");
    person.write_given(3, Some("late"));
    assert_eq!((person.note().0.as_str(), person.window.state_mut().changes), ("new", changes));
    person.window.state_mut().given = None;
    person.key("cmd+v");
    assert_eq!(person.note().0, "new");
}

#[test]
fn a_file_that_is_dropped_is_written_where_it_falls() {
    let mut person = person_with_pictures("one two\nthree");
    let middle = person.middle_of(1);
    for name in ["/x/a.txt", "/x/b.jpg"] {
        person.window.runtime_mut().drop_files(vec![name.into()], Some((22.0, middle)));
        person.window.step_frames(3).unwrap();
    }
    assert_eq!(person.names(), ["/x/b.jpg"]);
    person.write_given(0, Some("![]()"));
    assert_eq!(person.note(), ("one two\n![]()three".into(), 13, 13));
    // Over a selection it goes to its end.
    person.window.update(|ui, tx| ui.field.open("one two\nthree", tx));
    person.window.step_frame().unwrap();
    person.key("cmd+a");
    person.window.runtime_mut().drop_files(vec!["/x/d.png".into()], Some((22.0, middle)));
    person.window.step_frames(3).unwrap();
    assert_eq!(person.note(), ("one two\nthree".into(), 13, 13));
    // If the field takes none, they are of the app.
    person.window.state_mut().given = None;
    person.window.state_mut().dropped = 0;
    person.window.runtime_mut().drop_files(vec!["/x/c.png".into()], Some((22.0, middle)));
    person.window.step_frames(3).unwrap();
    assert_eq!(person.window.state_mut().dropped, 1);
}

#[test]
fn home_and_end_stay_in_the_row_that_is_seen() {
    let mut person = Person::new(&"some words here ".repeat(20));
    person.key("end");
    let end = person.note().2;
    assert!((40..160).contains(&end), "{end}");
    person.key("end");
    assert_eq!(person.note().2, end);
    person.key("home");
    assert_eq!(person.note().2, 0);
    person.key("down");
    person.key("shift+end");
    let (_, from, to) = person.note();
    assert!(from == end + 1 && to > from + 40, "{from} {to}");
    person.key("home");
    assert_eq!(person.note().2, from);
}

#[test]
fn the_app_knows_where_the_keys_go() {
    let mut person = Person::new("one");
    assert_eq!(person.window.state_mut().focus, [true]);
    person.window.update(|_, tx| tx.blur());
    person.window.step_frames(2).unwrap();
    assert_eq!(person.window.state_mut().focus, [true, false]);
    person.press_at(300.0, 33.0, 1);
    assert_eq!(person.window.state_mut().focus, [true, false, true]);
}

#[test]
fn the_app_says_the_size_and_the_colors() {
    let mut person = Person::new("one\ntwo\n- [ ] three\n`four`");
    let light = Colors { back: rune::Color::srgb(0x0012_3456), ..Colors::new(false) };
    person.window.update(|ui, _| ui.field.theme = Theme { size: 14.0, height: 2.0, padding: 5.0, light, ..Theme::default() });
    person.window.step_frames(2).unwrap();
    assert_eq!([person.middle_of(0), person.middle_of(1), person.middle_of(2)], [19.0, 47.0, 75.0]);
    person.press_at(700.0, 47.0, 1);
    assert_eq!(person.note().2, 7);
    person.key("up");
    assert_eq!(person.note().2, 3);
    let picture = person.window.read_rgba_buffer().unwrap();
    assert_eq!(picture.bytes[..3], [0x12, 0x34, 0x56]);
    person.picture("window-theme.png");
}

#[test]
fn the_app_says_how_a_card_and_what_is_selected_look() {
    let mut person = person_with_cards("abcdefgh\n[[a]]\nend");
    let light = Colors { selection: Some(rune::Color::srgb(0x00aa_0000)), card: Some(rune::Color::srgb(0x0000_bb00)), ..Colors::new(false) };
    person.window.update(|ui, tx| {
        ui.field.theme = Theme { card_height: 60.0, card_width: 200.0, radius: 0.0, time_picture: 0.0, time_peek: 0.0, time_press: 0.0, light, ..Theme::default() };
        tx.focus("note", false);
    });
    person.key("shift+down");
    // Rune takes some frames to go from one color to another.
    person.window.step_frames(90).unwrap();
    let picture = person.window.read_rgba_buffer().unwrap();
    // The window has two dots for each point.
    let color_at = |x: usize, y: usize| picture.bytes[(y * 2 * picture.width as usize + x * 2) * 4..][..3].to_vec();
    assert_eq!(color_at(24, 22), [0xaa, 0, 0]);
    // The card starts 5 points below the two lines.
    assert_eq!(color_at(215, 85), [0, 0xbb, 0]);
    assert_eq!(color_at(215, 133), [0, 0xbb, 0]);
    assert_eq!([color_at(225, 100), color_at(215, 144)], [[255; 3], [255; 3]]);
}

#[test]
fn a_link_is_told_when_it_is_pressed() {
    let text = "x\none [two](https://a.b) three\n[[a page|four]]";
    let mut person = Person::new(text);
    person.press_at(66.0, 60.0, 1);
    assert_eq!(person.window.state_mut().links, ["https://a.b"]);
    assert_eq!(person.note().2, 0);
    person.press_at(36.0, 87.0, 1);
    assert_eq!(person.window.state_mut().links, ["https://a.b", "a page"]);
    // Beside a link, and in one where the cursor is.
    for (x, y) in [(300.0, 87.0), (36.0, 87.0), (120.0, 60.0), (30.0, 60.0)] {
        person.press_at(x, y, 1);
        assert_eq!(person.window.state_mut().links.len(), 2, "{x} {y}");
    }
    person.window.runtime_mut().physical_input(PhysicalInput::Modifiers(Mods { alt: true, ..Mods::NONE }));
    person.press_at(66.0, 60.0, 1);
    assert_eq!(person.window.state_mut().links.len(), 2);
    assert!((7..=10).contains(&person.note().2));
    person.window.runtime_mut().physical_input(PhysicalInput::Modifiers(Mods { cmd: true, ..Mods::NONE }));
    person.press_at(75.0, 60.0, 1);
    assert_eq!(person.window.state_mut().links.len(), 3);
    assert_eq!(person.note().0, text);
}

#[test]
fn a_link_has_a_hand_and_a_line_while_the_mouse_is_over_it() {
    let mut person = Person::new("x\none [two](https://a.b) three\n[[a page|four]]");
    let mut rest = |x: f32, y: f32| {
        person.window.runtime_mut().pointer_move(x, y);
        person.window.step_frames(2).unwrap();
        person.window.runtime_mut().cursor()
    };
    assert_eq!(rest(66.0, 60.0), Cursor::Pointer);
    assert_ne!(rest(300.0, 60.0), Cursor::Pointer);
    assert_eq!(rest(36.0, 87.0), Cursor::Pointer);
    person.window.update(|ui, _| { ui.field.missing.insert("a page".into(), "Not there".into()); });
    person.window.step_frames(120).unwrap();
    assert_eq!(person.window.runtime_mut().help_tooltip().map(|(says, _)| says), Some("Not there"));
    person.picture("window-link.png");
    // With the cursor in it a press does not open it.
    person.window.state_mut().field.note.select(35, 35);
    person.window.update(|_, _| {});
    person.window.step_frames(2).unwrap();
    assert_ne!(person.window.runtime_mut().cursor(), Cursor::Pointer);
}

#[test]
fn a_code_is_copied_with_the_button_that_the_mouse_shows() {
    let mut person = Person::new("one\n```js\n  a();\n\n~~~\n```\n```\nb\n```\n> ```\n> c\n\n- ```\n    d\n  e\n  ```\n```\n\n```");
    let find = |person: &mut Person, line: usize| {
        let id = person.window.state_mut().field.note.lines[line].id;
        person.window.runtime_mut().find(&format!("copy {id}"))
    };
    for (over, first, code) in [(2, 1, "  a();\n\n~~~"), (5, 1, "  a();\n\n~~~"), (6, 6, "b"), (8, 6, "b"), (10, 9, "c"), (13, 12, "  d\ne")] {
        let y = person.middle_of(over);
        person.window.runtime_mut().pointer_move(400.0, y);
        person.window.step_frames(2).unwrap();
        let (x, y) = find(&mut person, first).unwrap_or_else(|| panic!("no button for {over}"));
        assert!(x > 740.0, "{x}");
        person.press_at(x, y, 1);
        person.window.update(|_, tx| tx.read_clipboard(|ui: &mut Ui, content, _| ui.sent.push(content.text().into())));
        person.window.step_frames(2).unwrap();
        assert_eq!(person.window.state_mut().sent.last().map(String::as_str), Some(code));
    }
    person.picture("window-code.png");
    let says = |person: &mut Person| person.window.runtime_mut().accessibility_json().to_string().contains("Copied");
    assert!(says(&mut person));
    person.window.runtime_mut().advance_wall_time(std::time::Duration::from_secs(3));
    person.window.step_frames(2).unwrap();
    assert!(!says(&mut person));
    // Out of a code, in one without words, and where the marks are always seen.
    for (line, shows_marks) in [(0, false), (17, false), (2, true)] {
        person.window.state_mut().field.shows_marks = shows_marks;
        let y = person.middle_of(line);
        person.window.runtime_mut().pointer_move(400.0, y);
        person.window.step_frames(2).unwrap();
        assert!((0..19).all(|first| find(&mut person, first).is_none()), "{line}");
    }
}

#[test]
fn marks_wait_for_the_mouse_to_be_left() {
    let mut person = Person::new("x\none **two** three\n- [ ] four");
    let hidden = "x\none two three\n four";
    assert_eq!(person.seen(), hidden);
    let runtime = person.window.runtime_mut();
    runtime.pointer_down(75.0, 60.0);
    runtime.pointer_move(76.0, 60.0);
    person.window.step_frame().unwrap();
    let (_, _, head) = person.note();
    assert!((8..=11).contains(&head), "{head}");
    assert_eq!(person.seen(), hidden);
    person.window.runtime_mut().pointer_up(76.0, 60.0);
    person.window.step_frame().unwrap();
    assert_eq!(person.note().2, head);
    assert_eq!(person.seen(), "x\none **two** three\n four");
    person.press_at(30.0, 33.0, 1);
    person.press_at(75.0, 60.0, 2);
    let (text, anchor, head) = person.note();
    assert_eq!(&text[anchor.min(head)..anchor.max(head)], "two");
}

#[test]
fn markdown_is_seen_light_and_dark() {
    for (dark, name) in [(false, "light"), (true, "dark")] {
        let mut person = Person::with(include_str!("sample.md"), dark);
        for key in ["down", "right", "right", "right", "right", "right", "right"] {
            person.key(key);
        }
        person.picture(&format!("window-{name}-cursor.png"));
        person.window.update(|_, tx| tx.blur());
        person.picture(&format!("window-{name}.png"));
    }
}

#[test]
fn down_over_a_cell_that_is_missing_goes_to_the_last_one_of_the_row() {
    let mut person = Person::new("|a|b|c|\n|-|-|-|\n|d|e|\n|f|g|h|");
    person.window.update(|ui, _| ui.field.note.select(5, 5));
    person.window.step_frames(2).unwrap();
    person.key("down");
    assert_eq!(marked(&mut person), "|a|b|c|\n|-|-|-|\n|d|^e|\n|f|g|h|");
}

#[test]
fn a_table_that_does_not_fit_scrolls_with_its_cursor() {
    let row = |word: &str| format!("|{}", format!(" {word} |").repeat(14));
    let text = [row("alongword"), row("---"), row("some"), row("other"), String::new(), "end".into()].join("\n");
    let mut person = Person::new(&text);
    person.window.step_frames(3).unwrap();
    person.picture("window-table-wide.png");
    let at = text.find("some").unwrap();
    person.window.update(|ui, _| ui.field.note.select(at, at));
    for _ in 0..13 {
        person.key("tab");
    }
    person.window.step_frames(3).unwrap();
    person.picture("window-table-slid.png");
    person.write("x");
    person.window.step_frames(3).unwrap();
    // The last column is in the window now, in every row, also the ones that were drawn again.
    for (y, word) in [(36.0, "alongword |\n| ---"), (68.0, "some"), (100.0, "other")] {
        person.press_at(740.0, y, 1);
        person.window.step_frames(2).unwrap();
        let (text, _, at) = person.note();
        let line = text[at..].split('\n').next().unwrap();
        assert!(line.matches('|').count() <= 2, "{word}: {line}");
    }
}
