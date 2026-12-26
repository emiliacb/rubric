//! A window with a note, to try the field: `cargo run --release -- note.md`. It saves nothing.
use rubric_window::field::{Field, HasField, view};
use rubric_window::markdown;
use rune::{App, AppSpec, Ime, Tx};

struct Ui {
    field: Field,
}

impl HasField for Ui {
    fn field(&self) -> &Field {
        &self.field
    }
    fn field_mut(&mut self) -> &mut Field {
        &mut self.field
    }
}

fn open() -> Ui {
    let text = std::env::args().nth(1).map_or_else(String::new, |path| std::fs::read_to_string(path).expect("the note cannot be read"));
    Ui { field: Field::new("note", &text, markdown::style) }
}

fn main() {
    let app = App::new(AppSpec::new("Rubric", (800.0, 600.0), open, view)).on_ime(|ui: &mut Ui, event: &Ime, tx: &mut Tx| ui.field.ime(event, tx));
    app.handle().update(|_, tx| tx.focus("note", false));
    app.run();
}
