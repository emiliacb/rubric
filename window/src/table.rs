//! The arithmetic of the cells of a table and of the spaces that line them up. Every place is a byte of a line.
use std::ops::Range;

/// The narrowest column, as wide as "---".
const NARROW: usize = 3;

fn is_blank(byte: u8) -> bool {
    byte == b' ' || byte == b'\t'
}

/// What is between the "|" of a line. The ones at its two ends can be left out, as `plugins/markdown/table.blood` reads them.
pub fn cells(line: &str) -> Vec<Range<usize>> {
    let bytes = line.as_bytes();
    let first = bytes.iter().take_while(|byte| is_blank(**byte)).count();
    let mut at = first + usize::from(bytes.get(first) == Some(&b'|'));
    let (mut start, mut all) = (at, Vec::new());
    while at < bytes.len() {
        if bytes[at] == b'|' {
            all.push(start..at);
            start = at + 1;
        }
        at += if bytes[at] == b'\\' { 2 } else { 1 };
    }
    if all.is_empty() || bytes[start.min(bytes.len())..].iter().any(|byte| !is_blank(*byte)) {
        all.push(start..bytes.len());
    }
    all
}

/// The words of a cell. Where there are none it is the place where they are written.
pub fn words(line: &str, cell: &Range<usize>) -> Range<usize> {
    let inside = &line[cell.clone()];
    let trimmed = inside.trim_matches([' ', '\t']);
    if trimmed.is_empty() {
        let home = (cell.start + 1).min(cell.end);
        return home..home;
    }
    let from = cell.start + inside.len() - inside.trim_start_matches([' ', '\t']).len();
    from..from + trimmed.len()
}

/// The cell of a place, where a "|" is of the cell that it ends.
pub fn cell_at(cells: &[Range<usize>], at: usize) -> usize {
    cells.iter().rposition(|cell| cell.start <= at).unwrap_or(0)
}

/// The place, or the nearest one in the words of its cell. None is between a "\" and its "|".
pub fn inside(line: &str, at: usize) -> usize {
    let all = cells(line);
    let words = words(line, &all[cell_at(&all, at)]);
    let at = at.clamp(words.start, words.end);
    if is_escaped(line, at) { at - 1 } else { at }
}

/// Whether the byte of a place is a "|" that is written in a cell.
pub fn is_escaped(line: &str, at: usize) -> bool {
    line.as_bytes().get(at) == Some(&b'|') && slashes(&line[..at]) % 2 == 1
}

fn slashes(text: &str) -> usize {
    text.bytes().rev().take_while(|byte| *byte == b'\\').count()
}

/// A text as it is written in a cell after `before`: in one line, and with no "|" that ends the cell.
pub fn escape(text: &str, before: &str) -> String {
    let mut out = String::new();
    let mut count = slashes(before);
    for letter in text.replace("\r\n", "\n").chars() {
        let letter = if letter == '\n' || letter == '\r' { ' ' } else { letter };
        if letter == '|' && count % 2 == 0 {
            out.push('\\');
        }
        count = if letter == '\\' { count + 1 } else { 0 };
        out.push(letter);
    }
    out
}

/// How many columns of a font of one width a text takes.
pub fn width(text: &str) -> usize {
    let (mut total, mut last, mut joins) = (0, 0, false);
    for letter in text.chars() {
        let size = match letter {
            // It makes a picture of the letter before.
            '\u{fe0f}' if last == 1 => 1,
            _ if joins || takes_no_place(letter) => 0,
            _ if is_wide(letter) => 2,
            _ => 1,
        };
        joins = letter == '\u{200d}';
        total += size;
        if size > 0 {
            last = size;
        }
    }
    total
}

/// Marks that go on the letter before, and what is not seen.
fn takes_no_place(letter: char) -> bool {
    matches!(u32::from(letter),
        0x0300..=0x036f | 0x0483..=0x0489 | 0x0591..=0x05bd | 0x0610..=0x061a | 0x064b..=0x065f | 0x093c | 0x0941..=0x0948 | 0x094d
        | 0x0e31 | 0x0e34..=0x0e3a | 0x0e47..=0x0e4e | 0x1160..=0x11ff | 0x1ab0..=0x1aff | 0x1dc0..=0x1dff | 0x200b..=0x200f
        | 0x2060..=0x2064 | 0x20d0..=0x20ff | 0x3099..=0x309a | 0xfe00..=0xfe0f | 0xfe20..=0xfe2f | 0x1f3fb..=0x1f3ff | 0xe0000..=0xe01ef)
}

/// The East Asian wide and full letters, and the emoji that are pictures by themselves.
fn is_wide(letter: char) -> bool {
    matches!(u32::from(letter),
        0x1100..=0x115f | 0x231a..=0x231b | 0x23e9..=0x23ec | 0x23f0 | 0x23f3 | 0x25fd..=0x25fe | 0x2614..=0x2615 | 0x2648..=0x2653
        | 0x267f | 0x2693 | 0x26a1 | 0x26aa..=0x26ab | 0x26bd..=0x26be | 0x26c4..=0x26c5 | 0x26ce | 0x26d4 | 0x26ea | 0x26f2..=0x26f3
        | 0x26f5 | 0x26fa | 0x26fd | 0x2705 | 0x270a..=0x270b | 0x2728 | 0x274c | 0x274e | 0x2753..=0x2755 | 0x2757 | 0x2795..=0x2797
        | 0x27b0 | 0x27bf | 0x2b1b..=0x2b1c | 0x2b50 | 0x2b55 | 0x2e80..=0x303e | 0x3041..=0x33ff | 0x3400..=0x4dbf | 0x4e00..=0x9fff
        | 0xa000..=0xa4cf | 0xac00..=0xd7a3 | 0xf900..=0xfaff | 0xfe30..=0xfe4f | 0xff00..=0xff60 | 0xffe0..=0xffe6 | 0x1f004 | 0x1f0cf
        | 0x1f18e | 0x1f191..=0x1f19a | 0x1f200..=0x1f2ff | 0x1f300..=0x1f64f | 0x1f680..=0x1f6ff | 0x1f7e0..=0x1f7eb | 0x1f90c..=0x1f9ff
        | 0x1fa70..=0x1faff | 0x20000..=0x3fffd)
}

/// A line with no words and that many cells, to be lined up.
pub fn empty_row(columns: usize) -> String {
    format!("|{}", "  |".repeat(columns))
}

/// The lines of a table with their columns lined up. The second one is the rule.
/// Each of `places`, a line and a byte of it, goes on being after the same letters of its cell, also if they are blanks at its end.
pub fn lined(lines: &[&str], places: &mut [(usize, usize)]) -> Vec<String> {
    let indent = &lines[0][..lines[0].len() - lines[0].trim_start_matches([' ', '\t']).len()];
    let all: Vec<_> = lines.iter().map(|line| cells(line)).collect();
    let mut texts: Vec<Vec<&str>> = lines.iter().zip(&all).map(|(line, cells)| cells.iter().map(|cell| &line[words(line, cell)]).collect()).collect();
    let offsets: Vec<_> = places
        .iter()
        .map(|&(row, at)| {
            let cell = cell_at(&all[row], at);
            let words = words(lines[row], &all[row][cell]);
            let end = at.min(all[row][cell].end);
            if end > words.end {
                texts[row][cell] = &lines[row][words.start..end];
            }
            (cell, at.saturating_sub(words.start))
        })
        .collect();
    let columns = all.iter().map(Vec::len).max().unwrap_or(0);
    let widths: Vec<usize> = (0..columns).map(|column| texts.iter().enumerate().filter(|(row, _)| *row != 1).filter_map(|(_, texts)| texts.get(column)).map(|text| width(text)).fold(NARROW, usize::max)).collect();
    let mut starts = vec![Vec::new(); lines.len()];
    let out = texts
        .iter()
        .enumerate()
        .map(|(row, texts)| {
            let mut line = format!("{indent}|");
            for (column, &wide) in widths.iter().enumerate() {
                let text = texts.get(column).copied().unwrap_or("");
                line.push(' ');
                starts[row].push((line.len(), if row == 1 { wide } else { text.len() }));
                if row == 1 {
                    let (left, right) = (text.starts_with(':'), text.ends_with(':'));
                    let dashes = wide - usize::from(left) - usize::from(right);
                    line += &format!("{}{}{}", if left { ":" } else { "" }, "-".repeat(dashes), if right { ":" } else { "" });
                } else {
                    line += text;
                    line += &" ".repeat(wide - width(text));
                }
                line += " |";
            }
            line
        })
        .collect();
    for (place, (cell, offset)) in places.iter_mut().zip(offsets) {
        let (start, size) = starts[place.0][cell];
        place.1 = start + offset.min(size);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of<'a>(line: &'a str) -> Vec<&'a str> {
        cells(line).into_iter().map(|cell| &line[words(line, &cell)]).collect()
    }

    /// The places are written as "^".
    fn after(text: &str) -> String {
        let mut places = Vec::new();
        let lines: Vec<String> = text
            .split('\n')
            .enumerate()
            .map(|(row, line)| {
                places.extend(line.find('^').map(|at| (row, at)));
                line.replacen('^', "", 1)
            })
            .collect();
        let mut out = lined(&lines.iter().map(String::as_str).collect::<Vec<_>>(), &mut places);
        for (row, at) in places {
            out[row].insert(at, '^');
        }
        out.join("\n")
    }

    #[test]
    fn a_line_has_the_cells_between_its_pipes() {
        assert_eq!(of("| a | b |"), ["a", "b"]);
        assert_eq!(of("a|b"), ["a", "b"]);
        assert_eq!(of("  |a\\|b|   |"), ["a\\|b", ""]);
        assert_eq!(of("|"), [""]);
        assert_eq!(words("|     |", &(1..6)), 2..2);
        assert_eq!(cell_at(&cells("|a|b|"), 2), 0);
        assert_eq!(cell_at(&cells("|a|b|"), 3), 1);
    }

    #[test]
    fn a_place_stays_in_the_words_of_a_cell() {
        assert_eq!(inside("| ab | c |", 0), 2);
        assert_eq!(inside("| ab | c |", 5), 4);
        assert_eq!(inside("| ab | c |", 10), 8);
        assert_eq!(inside("| a\\|b |", 4), 3);
    }

    #[test]
    fn a_pipe_that_is_written_in_a_cell_is_escaped() {
        assert_eq!(escape("a|b", ""), "a\\|b");
        assert_eq!(escape("|", "\\"), "|");
        assert_eq!(escape("\\|", ""), "\\|");
        assert_eq!(escape("a\r\nb\nc", ""), "a b c");
    }

    #[test]
    fn wide_letters_take_two_columns() {
        for (text, size) in [("abc", 3), ("ñ", 1), ("n\u{303}", 1), ("漢字", 4), ("ａ", 2), ("한", 2), ("😀", 2), ("👨\u{200d}👩\u{200d}👧", 2), ("👍🏽", 2), ("🇦🇷", 2), ("❤\u{fe0f}", 2), ("→", 1)] {
            assert_eq!(width(text), size, "{text}");
        }
    }

    #[test]
    fn the_columns_are_lined_up() {
        assert_eq!(after("|a|b|\n|-|:-:|\n|long one|漢字|"), "| a        | b    |\n| -------- | :--: |\n| long one | 漢字 |");
        assert_eq!(after("  a|b\n-|-:\n|c|d|e|"), "  | a   | b   |     |\n  | --- | --: | --- |\n  | c   | d   | e   |");
        assert_eq!(after(&format!("|   |\n|---|\n{}", empty_row(1))), "|     |\n| --- |\n|     |");
    }

    #[test]
    fn a_place_stays_after_its_letters() {
        assert_eq!(after("|ab^c|d|\n|-|-|"), "| ab^c | d   |\n| --- | --- |");
        assert_eq!(after("| hello ^  |\n|---|"), "| hello ^ |\n| ------ |");
        assert_eq!(after("|a|^|\n|-|-|"), "| a   | ^    |\n| --- | --- |");
        assert_eq!(after("|a|b|\n|-|-|\n| |x^|"), "| a   | b   |\n| --- | --- |\n|     | x^   |");
    }
}
