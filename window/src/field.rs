//! The field where a note is written. Rune draws and gives the keys, and the core has the text.
use rune::text::TextHighlight;
use rune::{Color, Cx, Drag, El, GrowthSpec, Ime, InlineAlign, InlineBox, Key, KeyEvent, Phase, ScrollSpec, TextStyle, Tx};

use crate::note::{Note, Unit};

const SIZE: f32 = 18.0;
const HEIGHT: f32 = 27.0;

pub struct Field {
    pub note: Note,
    /// The name of its element.
    key: &'static str,
    /// What is being composed, which is not yet in the text.
    composed: String,
    is_focused: bool,
    /// Where the cursor was drawn, in the window.
    cursor: [f32; 4],
    /// The side where the up and down keys go, while no other key is pressed.
    column: Option<f32>,
}

/// How a handler finds the field in what the app has.
pub trait HasField: 'static {
    fn field(&self) -> &Field;
    fn field_mut(&mut self) -> &mut Field;
}

impl Field {
    pub fn new(key: &'static str, text: &str) -> Self {
        Self { note: Note::new(text), key, composed: String::new(), is_focused: false, cursor: [0.0; 4], column: None }
    }

    /// The app calls it in `App::on_ime`.
    pub fn ime(&mut self, event: &Ime, tx: &mut Tx) -> bool {
        if !self.is_focused {
            return false;
        }
        match event {
            Ime::Preedit(text, ..) => {
                // What is selected goes away when it starts, as in a page.
                if !text.is_empty() && !self.note.selected().is_empty() {
                    self.note.insert("");
                }
                self.composed.clone_from(text);
            }
            Ime::Commit(text) => {
                self.composed.clear();
                self.note.insert(text);
            }
            _ => return false,
        }
        self.changed(tx);
        true
    }

    fn changed(&mut self, tx: &mut Tx) {
        self.column = None;
        self.show(tx);
    }

    fn show(&self, tx: &mut Tx) {
        let (line, _) = self.note.place_of(self.note.head);
        tx.scroll_into_view_in(self.key, format!("{}/cursor", self.note.lines[line].id));
        tx.instant();
    }

    fn text_selected(&self) -> String {
        self.note.text()[self.note.selected()].to_string()
    }

    fn byte_of(&self, id: &str, at: usize) -> Option<usize> {
        let id = id.parse::<u64>().ok()?;
        let line = self.note.lines.iter().position(|line| line.id == id)?;
        Some(self.note.byte_of(line, at.min(self.note.lines[line].text.len())))
    }
}

fn pressed<S: HasField>(state: &mut S, event: &KeyEvent, tx: &mut Tx) -> bool {
    let field = state.field_mut();
    let mods = event.mods;
    let unit = if mods.cmd { Unit::Line } else if mods.alt { Unit::Word } else { Unit::Letter };
    match &event.key {
        Key::Text(text) if !mods.cmd && !mods.ctrl => field.note.insert(text),
        Key::Enter => field.note.insert("\n"),
        Key::Backspace => field.note.erase(unit, false),
        Key::Delete => field.note.erase(unit, true),
        Key::Left => field.note.move_by(unit, false, mods.shift),
        Key::Right => field.note.move_by(unit, true, mods.shift),
        Key::Up | Key::Down if mods.cmd => field.note.move_by(Unit::All, event.key == Key::Down, mods.shift),
        Key::Up | Key::Down => {
            go_to_line::<S>(field, event.key == Key::Down, mods.shift, tx);
            return true;
        }
        Key::Command('a') => {
            field.note.move_by(Unit::All, false, false);
            field.note.move_by(Unit::All, true, true);
        }
        Key::Command('z') if mods.shift => field.note.redo(),
        Key::Command('z') => field.note.undo(),
        Key::Command(letter @ ('c' | 'x')) => {
            if field.note.selected().is_empty() {
                return true;
            }
            tx.copy(field.text_selected());
            if *letter == 'c' {
                return true;
            }
            field.note.erase(Unit::Letter, false);
        }
        Key::Command('v') => {
            tx.read_clipboard(|state: &mut S, clipboard, tx| {
                let field = state.field_mut();
                if !clipboard.text().is_empty() {
                    field.note.insert(clipboard.text());
                    field.changed(tx);
                }
            });
            return true;
        }
        _ => return false,
    }
    field.changed(tx);
    true
}

/// Up and down go by what is seen, because one line of the text can be folded in many.
fn go_to_line<S: HasField>(field: &mut Field, down: bool, extend: bool, tx: &mut Tx) {
    let [left, top, _, height] = field.cursor;
    let x = field.column.unwrap_or(left);
    let y = if down { top + height + HEIGHT / 2.0 } else { top - HEIGHT / 2.0 };
    tx.text_at_in(field.key, x, y, true, move |state: &mut S, hit, tx| {
        let field = state.field_mut();
        let found = hit.and_then(|hit| field.byte_of(hit.key()?, hit.offset()));
        let head = found.unwrap_or(field.note.head);
        // Nothing is above the first line, nor below the last one: there it goes to the end.
        let is_last = if down { head <= field.note.head } else { head >= field.note.head };
        if is_last {
            field.note.move_by(Unit::All, down, extend);
        } else {
            field.note.select(if extend { field.note.anchor } else { head }, head);
        }
        field.show(tx);
        field.column = Some(x);
    });
}

fn dragged<S: HasField>(state: &mut S, drag: &mut Drag, tx: &mut Tx) {
    if drag.phase == Phase::Up {
        return;
    }
    let field = state.field_mut();
    let (is_down, clicks) = (drag.phase == Phase::Down, drag.clicks);
    let extend = !is_down || drag.press_mods.shift;
    if is_down {
        tx.focus(field.key, false);
    } else if clicks > 1 {
        return;
    }
    let [x, y] = drag.window_point();
    tx.text_at_in(field.key, x, y, true, move |state: &mut S, hit, tx| {
        let field = state.field_mut();
        let Some(head) = hit.and_then(|hit| field.byte_of(hit.key()?, hit.offset())) else { return };
        field.note.select(if extend { field.note.anchor } else { head }, head);
        if is_down && clicks > 1 {
            let unit = if clicks == 2 { Unit::Word } else { Unit::Line };
            field.note.move_by(unit, true, false);
            field.note.move_by(unit, false, true);
        }
        field.changed(tx);
    });
}

fn line<S: HasField>(field: &Field, index: usize, ink: Color, accent: Color) -> El {
    let note = &field.note;
    let start = note.byte_of(index, 0);
    let mut text = note.lines[index].text.clone();
    let end = start + text.len();
    let selected = note.selected();
    let has_cursor = (start..=end).contains(&note.head);
    let at = note.head.saturating_sub(start);
    let mut highlights = Vec::new();
    if has_cursor && !field.composed.is_empty() {
        text.insert_str(at, &field.composed);
        highlights.push(TextHighlight::new(at..at + field.composed.len(), accent.alpha(0.15)).radius(0.0));
    } else if selected.start < end && selected.end > start {
        highlights.push(TextHighlight::new(selected.start.max(start) - start..selected.end.min(end) - start, accent.alpha(0.3)).radius(0.0));
    }
    let cursor = at + field.composed.len();
    let shows_cursor = has_cursor && field.is_focused;
    if shows_cursor {
        highlights.push(TextHighlight::caret(cursor, accent));
    }
    let line = rune::text(text).key(note.lines[index].id.to_string()).font(TextStyle::new(SIZE, 400.0).lh(HEIGHT)).color(ink).wrap_anywhere().w_full().text_highlights(highlights);
    if !shows_cursor {
        return line;
    }
    let place = rune::el().key("cursor").size(0.0, HEIGHT).ime_cursor().on_layout(|state: &mut S, rect| state.field_mut().cursor = rect);
    line.inline(cursor, InlineBox::new(0.0, HEIGHT).align(InlineAlign::TextCenter), place)
}

/// The field fills the place that it is in, and it scrolls.
pub fn view<S: HasField>(state: &S, cx: &mut Cx<S>) -> El {
    let ink = if cx.system_dark() { Color::srgb(0x00ee_eeee) } else { Color::srgb(0x0011_1111) };
    let accent = Color::srgb(0x003b_82f6);
    let rows = rune::col().key("lines").w_full().growth(GrowthSpec::default()).virtual_rows(
        state.field().note.lines.len(),
        HEIGHT,
        |state: &S, index| state.field().note.lines[index].id.to_string().into(),
        move |state: &S, index| line::<S>(state.field(), index, ink, accent),
    );
    rune::col()
        .key(state.field().key)
        .w_full()
        .h_full()
        .padding(20.0)
        .scroll(ScrollSpec::default())
        .focusable(true)
        .on_focus_change(|state: &mut S, is_focused, _| {
            let field = state.field_mut();
            field.is_focused = is_focused;
            field.composed.clear();
        })
        .on_key(pressed::<S>)
        .on_drag(dragged::<S>)
        .child(rows)
}
