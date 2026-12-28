//! What the keys and the writing do in a table, which is drawn with its cells also while the cursor is in it.
use std::ops::Range;

use rune::{Key, KeyEvent, Tx};

use crate::field::{Field, HasField, edit};
use crate::note::{ERASES, Unit, WROTE};
use crate::options;
use crate::table;

/// The last letter that was written or erased in a table, so that the next one is undone with it.
#[derive(Clone, Copy)]
pub(crate) struct Last {
    erases: bool,
    is_space: bool,
    changes: u64,
    head: usize,
}

/// Where the cursor is in a table.
struct Spot {
    /// The lines of the table. The second one is its rule.
    table: Range<usize>,
    line: usize,
    at: usize,
    cells: usize,
    column: usize,
    /// The bytes of the line where the cursor can be in its cell.
    words: Range<usize>,
}

impl Field {
    fn is_row(&self, line: usize) -> bool {
        self.style_of(&self.note.look(line, None), &self.theme.light).is_row
    }

    /// The lines of the table of a line, if it is drawn with its cells. With the cursor in its rule, which only writing it by hand does, it is seen as it is written.
    pub(crate) fn grid(&self, line: usize) -> Option<Range<usize>> {
        if self.shows_marks || !self.is_row(line) {
            return None;
        }
        let first = (0..line).rev().take_while(|&line| self.is_row(line)).last().unwrap_or(line);
        let last = (line + 1..self.note.lines.len()).take_while(|&line| self.is_row(line)).last().unwrap_or(line);
        let is_in_rule = self.is_focused && self.note.place_of(self.note.head).0 == first + 1;
        (!is_in_rule).then_some(first..last + 1)
    }

    /// What is drawn of a cell: its words, and the blanks after them where the cursor is.
    pub(crate) fn cell_range(&self, line: usize, column: usize) -> Range<usize> {
        let text = &self.note.lines[line].text;
        let cells = table::cells(text);
        let cell = &cells[column.min(cells.len() - 1)];
        let mut words = table::words(text, cell);
        let (cursor, at) = self.note.place_of(self.note.head);
        if cursor == line && table::cell_at(&cells, at) == column {
            words.end = words.end.max(at.min(cell.end));
        }
        words
    }

    fn spot(&self) -> Option<Spot> {
        let (line, at) = self.note.place_of(self.note.head);
        let table = self.grid(line)?;
        let cells = table::cells(&self.note.lines[line].text);
        let column = table::cell_at(&cells, at);
        Some(Spot { table, line, at, cells: cells.len(), column, words: self.cell_range(line, column) })
    }

    /// Puts the cursor in the words of a cell, or in the last one of the line if it has not so many.
    fn go(&mut self, line: usize, column: usize, at_end: bool) {
        let text = &self.note.lines[line].text;
        let cells = table::cells(text);
        let words = table::words(text, &cells[column.min(cells.len() - 1)]);
        let byte = self.note.byte_of(line, if at_end { words.end } else { words.start });
        self.note.select(byte, byte);
    }

    /// Goes to the line before or after the table, which is written if there is none.
    fn leave_table(&mut self, table: &Range<usize>, forward: bool) {
        if forward && table.end < self.note.lines.len() {
            let byte = self.note.byte_of(table.end, 0);
            self.note.select(byte, byte);
        } else if forward {
            let end = self.note.byte_of(table.end - 1, self.note.lines[table.end - 1].text.len());
            self.note.replace(end, end, "\n");
        } else if table.start > 0 {
            let byte = self.note.byte_of(table.start, 0) - 1;
            self.note.select(byte, byte);
        } else {
            self.note.replace(0, 0, "\n");
            self.note.select(0, 0);
        }
    }

    /// The cell after or before the one of the cursor, row by row.
    fn next_cell(&self, spot: &Spot, forward: bool) -> Option<(usize, usize)> {
        if forward && spot.column + 1 < spot.cells {
            return Some((spot.line, spot.column + 1));
        }
        if !forward && spot.column > 0 {
            return Some((spot.line, spot.column - 1));
        }
        next_row(spot, forward).map(|line| (line, if forward { 0 } else { usize::MAX }))
    }

    fn add_row(&mut self, table: &Range<usize>, column: usize) {
        let columns = table.clone().map(|line| table::cells(&self.note.lines[line].text).len()).max().unwrap_or(1);
        let end = self.note.byte_of(table.end - 1, self.note.lines[table.end - 1].text.len());
        self.note.replace(end, end, &format!("\n{}", table::empty_row(columns)));
        self.go(table.end, column, false);
    }

    /// Goes to the cell below, in a new row after the last one. It answers false out of a table.
    pub(crate) fn go_below(&mut self) -> bool {
        let Some(spot) = self.spot() else { return false };
        match next_row(&spot, true) {
            Some(line) => self.go(line, spot.column, true),
            None => self.add_row(&spot.table, spot.column),
        }
        true
    }

    /// Lines up the columns of the table of the cursor.
    fn line_up(&mut self) {
        let Some(spot) = self.spot() else { return };
        let first = spot.table.start;
        let lines: Vec<&str> = spot.table.clone().map(|line| self.note.lines[line].text.as_str()).collect();
        let (anchor_line, anchor_at) = self.note.place_of(self.note.anchor);
        let mut places = vec![(spot.line - first, spot.at)];
        if spot.table.contains(&anchor_line) {
            places.push((anchor_line - first, anchor_at));
        }
        let lined = table::lined(&lines, &mut places);
        if lines == lined {
            return;
        }
        let (old, new) = (lines.join("\n"), lined.join("\n"));
        let anchor = self.note.anchor;
        self.note.write_over(self.note.byte_of(first, 0), &old, &new);
        let bytes: Vec<usize> = places.iter().map(|&(row, at)| self.note.byte_of(first + row, at)).collect();
        self.note.select(bytes.get(1).copied().unwrap_or(anchor), bytes[0]);
    }

    /// Does `f`, and in a table it lines up the columns after it, all undone at once. `letter` says of the one that `f` writes or erases.
    pub(crate) fn grouped(&mut self, last: Option<Last>, letter: Option<(bool, bool)>, f: impl FnOnce(&mut Self)) {
        let was_in = self.spot().is_some();
        let (changes, head, steps) = (self.note.changes, self.note.head, self.note.steps());
        let goes_on = last.zip(letter).is_some_and(|(last, (erases, is_space))| (last.changes, last.head, last.erases) == (changes, head, erases) && (erases || !is_space || last.is_space));
        f(self);
        let own = self.note.steps() - steps;
        self.line_up();
        if !was_in && self.spot().is_none() {
            return;
        }
        let all = self.note.steps() - steps;
        // With none of its own, the core already added the letter to the edit before.
        let folds = if own == 0 { all } else { all - 1 + u32::from(goes_on) };
        for _ in 0..folds {
            self.note.fold();
        }
        self.last = letter.map(|(erases, is_space)| Last { erases, is_space, changes: self.note.changes, head: self.note.head });
    }

    /// Erases what is selected. From one cell to another only their words go, and the table stays.
    pub(crate) fn erase_selected(&mut self) {
        let selected = self.note.selected();
        let ((first, from), (last, to)) = (self.note.place_of(selected.start), self.note.place_of(selected.end));
        let is_all = |table: &Range<usize>| first == table.start && from == 0 && last + 1 == table.end && to == self.note.lines[last].text.len();
        let Some(table) = self.grid(first).filter(|table| table.contains(&last) && !is_all(table)) else {
            self.note.erase(Unit::Letter, false);
            return;
        };
        for line in (first..=last).rev().filter(|&line| line != table.start + 1) {
            for cell in table::cells(&self.note.lines[line].text).iter().rev() {
                let words = table::words(&self.note.lines[line].text, cell);
                let low = if line == first { words.start.max(from) } else { words.start };
                let high = if line == last { words.end.min(to) } else { words.end };
                if low < high {
                    let start = self.note.byte_of(line, 0);
                    self.note.replace(start + low, start + high, "");
                }
            }
        }
        let start = self.past(selected.start, selected.start);
        self.note.select(start, start);
    }

    /// Words that are written right below a table would be one more row of it, so a line is left between them.
    fn separate(&mut self) {
        let (line, _) = self.note.place_of(self.note.head);
        if !self.shows_marks && self.note.selected().is_empty() && self.note.lines[line].text.is_empty() && line > 0 && self.is_row(line - 1) {
            self.note.insert("\n");
        }
    }

    /// A text as it is written where the cursor is, which in a cell is in one line and with its "|" escaped.
    pub(crate) fn written(&self, text: &str) -> String {
        if self.spot().is_some() { table::escape(text, "") } else { text.into() }
    }

    /// Writes a text where the cursor is, as it can be written there.
    pub(crate) fn write(&mut self, text: &str) {
        if !self.note.selected().is_empty() && self.spot().is_some() {
            let (start, end) = (self.note.selected().start, self.note.selected().end);
            let ((line, from), (last, to)) = (self.note.place_of(start), self.note.place_of(end));
            let cells = table::cells(&self.note.lines[line].text);
            if line != last || table::cell_at(&cells, from) != table::cell_at(&cells, to) {
                self.erase_selected();
            }
        }
        if let Some(spot) = self.spot() {
            let (line, at) = self.note.place_of(self.note.selected().start);
            let before = if line == spot.line { &self.note.lines[line].text[..at] } else { "" };
            let text = table::escape(text, before);
            self.note.insert(&text);
            return;
        }
        if !text.is_empty() && !text.starts_with('|') {
            self.separate();
        }
        self.note.insert(text);
    }

    /// A letter that is typed, or a few.
    pub(crate) fn typed(&mut self, text: &str, last: Option<Last>) {
        let mut letters = text.chars();
        let only = letters.next().filter(|_| letters.next().is_none());
        self.grouped(last, only.map(|letter| (false, letter.is_whitespace())), |field| {
            // In a cell a "|" is only a letter, and no plugin takes it.
            if only == Some('|') && field.spot().is_some() {
                field.write(text);
                return;
            }
            if only != Some('|') {
                field.separate();
            }
            if !only.is_some_and(|letter| field.pair(letter.into())) {
                field.write(text);
                if only.is_some() {
                    field.pair(WROTE);
                }
            }
        });
    }

    /// Erases toward one side, and never a "|" between two cells.
    fn erase_in_cell(&mut self, spot: &Spot, unit: Unit, forward: bool) {
        let start = self.note.byte_of(spot.line, 0);
        let head = self.note.head;
        if spot.at == if forward { spot.words.end } else { spot.words.start } {
            return;
        }
        self.note.move_by(unit, forward, false);
        let other = self.note.head.clamp(start + spot.words.start, start + spot.words.end);
        self.note.select(head, head);
        let (mut from, mut to) = (other.min(head), other.max(head));
        let text = &self.note.lines[spot.line].text;
        if table::is_escaped(text, from - start) {
            from -= 1;
        }
        if table::is_escaped(text, to - start) {
            to += 1;
        }
        self.note.replace(from, to, "");
    }

    /// Erases at an end of a line that touches a table, where the line break cannot just go. It answers false anywhere else.
    fn erase_beside_table(&mut self, forward: bool) -> bool {
        let (line, at) = self.note.place_of(self.note.head);
        let other = if forward { (at == self.note.lines[line].text.len()).then_some(line + 1) } else { (at == 0).then(|| line.checked_sub(1)).flatten() };
        let Some(other) = other.filter(|&other| !self.shows_marks && other < self.note.lines.len() && self.is_row(other) && !self.is_row(line)) else { return false };
        let is_empty = self.note.lines[line].text.is_empty();
        let head = self.note.head;
        if forward {
            if is_empty {
                self.note.replace(head, head + 1, "");
            }
            self.go(if is_empty { line } else { other }, 0, false);
        } else {
            // It stays if it is what keeps the words below out of the table.
            if is_empty && self.note.lines.get(line + 1).is_none_or(|next| next.text.is_empty()) {
                self.note.replace(head - 1, head, "");
            }
            self.go(other, usize::MAX, true);
        }
        true
    }

    /// Does what a key does in a table, if it is another thing than elsewhere.
    pub(crate) fn table_key<S: HasField>(&mut self, event: &KeyEvent, last: Option<Last>, tx: &mut Tx) -> bool {
        let mods = event.mods;
        let is_selected = !self.note.selected().is_empty();
        let is_erase = matches!(event.key, Key::Backspace | Key::Delete);
        let forward = matches!(event.key, Key::Right | Key::Delete | Key::End | Key::Down);
        let unit = if mods.cmd { Unit::Line } else if mods.alt { Unit::Word } else { Unit::Letter };
        if is_erase && !is_selected && self.erase_beside_table(forward) {
            self.changed(tx);
            return true;
        }
        let Some(spot) = self.spot() else { return false };
        match event.key {
            _ if is_erase && is_selected => self.grouped(None, None, Self::erase_selected),
            Key::Backspace | Key::Delete => self.grouped(last, (unit as u32 == Unit::Letter as u32).then_some((true, false)), |field| {
                if event.key != Key::Backspace || mods != rune::Mods::NONE || !field.pair(ERASES) {
                    field.erase_in_cell(&spot, unit, forward);
                }
            }),
            Key::Tab if !mods.cmd && !mods.ctrl && !mods.alt => match self.next_cell(&spot, !mods.shift) {
                Some((line, column)) => self.go(line, column, true),
                None if !mods.shift => self.grouped(None, None, |field| field.add_row(&spot.table, 0)),
                None => {}
            },
            // A cell has one line.
            Key::Enter if mods.shift => {}
            Key::Enter => self.grouped(None, None, |field| {
                field.go_below();
            }),
            Key::Left | Key::Right if !mods.shift && !mods.ctrl && !is_selected => {
                let edge = if forward { spot.words.end } else { spot.words.start };
                let start = self.note.byte_of(spot.line, 0);
                if mods.cmd {
                    self.note.select(start + edge, start + edge);
                } else if spot.at == edge {
                    match self.next_cell(&spot, forward) {
                        Some((line, column)) => self.go(line, column, !forward),
                        None => self.leave_table(&spot.table, forward),
                    }
                } else {
                    self.note.move_by(unit, forward, false);
                    let mut head = self.note.head.clamp(start + spot.words.start, start + spot.words.end);
                    if table::is_escaped(&self.note.lines[spot.line].text, head - start) {
                        head = if forward { head + 1 } else { head - 1 };
                    }
                    self.note.select(head, head);
                }
            }
            Key::Home | Key::End if !mods.ctrl => {
                let byte = self.note.byte_of(spot.line, if forward { spot.words.end } else { spot.words.start });
                self.note.select(if mods.shift { self.note.anchor } else { byte }, byte);
            }
            Key::Up | Key::Down if !mods.cmd && !mods.shift => {
                go_to_row::<S>(self, forward, tx);
                return true;
            }
            _ => return false,
        }
        self.changed(tx);
        true
    }
}

fn next_row(spot: &Spot, forward: bool) -> Option<usize> {
    let step = |line: usize| if forward { Some(line + 1) } else { line.checked_sub(1) };
    let rule = spot.table.start + 1;
    step(spot.line).and_then(|line| if line == rule { step(line) } else { Some(line) }).filter(|line| spot.table.contains(line))
}

/// Up and down go by the rows of a cell that folds, and then to the same column of the next row.
fn go_to_row<S: HasField>(field: &Field, down: bool, tx: &mut Tx) {
    let [left, top, _, height] = field.cursor;
    let x = field.column.unwrap_or(left);
    let step = field.theme.size / 2.0;
    let y = if down { top + height + step } else { top - step };
    tx.text_at_in(field.key, x, y, true, move |state: &mut S, hit, tx| {
        edit(state, tx, |field, tx| {
            let Some(spot) = field.spot() else { return false };
            let start = field.note.byte_of(spot.line, 0);
            let found = hit.filter(|hit| (hit.rect()[1] - top).abs() > height / 2.0).and_then(|hit| field.byte_of(hit.key()?, hit.offset()));
            match found.filter(|byte| (start + spot.words.start..=start + spot.words.end).contains(byte)) {
                Some(byte) => {
                    field.note.select(byte, byte);
                }
                None => match next_row(&spot, down) {
                    Some(line) => {
                        let words = field.cell_range(line, spot.column);
                        let mut at = (words.start + spot.at - spot.words.start).min(words.end);
                        while !field.note.lines[line].text.is_char_boundary(at) {
                            at -= 1;
                        }
                        let byte = field.past(field.note.byte_of(line, at), field.note.byte_of(line, at));
                        field.note.select(byte, byte);
                    }
                    None => field.leave_table(&spot.table, down),
                },
            }
            field.changed(tx);
            field.column = Some(x);
            true
        });
        options::look(state, false, tx);
    });
}
