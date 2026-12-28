# Rubric

A Markdown editor that shows the text as it will look: the marks hide when the cursor leaves them. It is for a web page and for a desktop window drawn with [Rune](https://github.com/anomalyco/rune). Both share the core, in [Blood](https://github.com/anomalyco/blood), and the plugins.

**Markdown can be written in a page and in a window: headings, bold, italics, strike, code, quotes, lists, tasks, rules, links, tables and pictures. An address alone is plain text, `[words](address)` is a link, and `![words](address)` is a picture or a card, with what the program says of it. A task is not ticked with a press.** Blood is pre-alpha, and Rubric is not for production.

## The core and the plugins

The core edits plain text and names no plugin. It has three spaces where a plugin goes in:

| Space | What a plugin gives |
|---|---|
| Ranges | what has a style, what hides, what is a link or a picture |
| Complete | the options for what is being written |
| Card | a title, a text and a picture for a link |

A plugin is an address and a manifest in JSON, so it can be in any language and is added with no build. Rubric imports no plugin, runs no code of one and makes no request: the program asks, with one function that it gives. **[How to write a plugin](docs/plugins.md)**.

Only `markdown` is compiled with the editor, as a part of its own that the core does not name, because it is asked at each key and the marks have to hide with no wait. It gets a line and answers what has a style and what hides. The core passes its tests without its folder.

What Markdown does not do: emphasis over several lines, a heading underlined with `---`, code by its indentation, and HTML. The columns of a table start all at the left, whatever `:-:` says. A mark that shows makes its own line longer, so a line that was full can fold once more.

## Use it

`./build.sh` makes in `dist/` the three files that a page needs. It needs only Blood, its linker and Bun.

| File | Size | With gzip |
|---|---:|---:|
| `rubric.js` | 46.9 KB | 16.6 KB |
| `rubric.wasm` | 257.9 KB | 93.1 KB |
| `rubric.css` | 14.5 KB | 3.8 KB |

A window needs the crate in `window/`. It builds the core by itself, with the `blood` that is in the `PATH`.

In a page:

```js
import { createEditor } from "./rubric.js";
const editor = await createEditor(element, { core: "/rubric.wasm", text, onChange, onLink, picture, onPictures, request });
editor.note.text; // the text now
editor.marks = true; // the marks are always seen, as in a source; false hides them again
editor.replace(from, to, "[[a note]]"); // two bytes, and the text that goes there
editor.format("bold"); // gives it to what is selected, or takes it away
editor.missing = new Map([["a page", "It is not there"]]); // the links that lead to nothing, which are quieter, and what each one says under the mouse
editor.now; // ["bold", "bullet"], what all that is selected has
editor.close();
```

While the mouse is over a block of code, or the cursor is in it, a button at its top right copies only the code, and Tab goes to it. It is not there if the marks are always seen.

A press on a link calls `onLink` with its address as it is written, or with the page of a `[[page]]`. It opens nothing alone. If the cursor is in the link, or its marks are always seen, a press puts the cursor there, and cmd+click calls `onLink`; alt+click always puts the cursor in it. The arrows do too. To select with the mouse, start beside the link or hold alt.

`picture(address)` says what is loaded for `![words](address)`: `{ src, width, height }`, only `src`, or `null` for nothing: then it is what [a plugin](docs/plugins.md) says of the address, a card or another picture, or else a link. Without it no note loads anything. One that does not arrive is a link too. With its size nothing moves when it arrives; without it, it gets a place of 16 by 9. It is seen below its words while the cursor is in them, and is at most `--rubric-picture-height` high.

`onPictures(files)` gets the pictures that are pasted or dropped, and answers the text that is written for them, as `![](photo.png)`, or a promise of it, or `null`. It is written where the cursor was, wherever that is by then. Rubric keeps and sends no picture.

`editor.format(style)` is for the buttons of a bar, which are of the program. The styles are `bold`, `italic`, `strike`, `code`, `link`, `picture`, `heading-1` to `heading-6`, `text` for no heading, `bullet`, `number`, `task`, `quote`, `fence`, `table` and `rule`. Without a selection it is for the word or the line of the cursor, or for what is written next. A window has `field::format` and `field.now()`.

`editor.addPlugin(manifest)` adds [a plugin](docs/plugins.md) at any time, or throws why it cannot.

For a field as the one of a message: `onEnter` answers whether the program took the key, when it is pressed alone and nothing is being composed, `hint` is seen while there is no text, and `editor.open("")` puts another text, with nothing to undo. With `height: auto; max-height: 8lh` it grows from one line up to there, and then scrolls. While a list of options is seen, Enter is of the list. To compile `rubric.wasm` only once, give the same `WebAssembly.Module` to every field.

A table is always seen with its cells, in a page and in a window, unless the marks are always seen, and the cursor goes inside of them. A press in a cell that a row lacks writes it. Tab and Shift+Tab go to the next cell and to the one before, Enter to the one below, and Tab in the last cell or Enter in the last row adds a row. The arrows leave the table by its edges, and write a line there if the note has none. Near the table there are buttons to add and remove a row and a column. Each write puts the columns in line with spaces, as a part of the same step to undo, and a `|` that is written in a cell is escaped. A selection that has all the words of its first and of its last cell takes the whole table: it is erased, written over and copied with its bars and its rule. A table that is only read keeps its bytes.

Enter goes on with a list or a quote, and ends it in an item without words. Shift+Enter only breaks the line.

What is not changed keeps its bytes, also a line break that is `\r\n` or `\r`; a new one is as the one beside it. A place counts each line break as one byte, whatever it is.

`core` can be a `WebAssembly.Module` too. With `height: auto; overflow: visible` the note is as high as its text, and what scrolls around it moves to keep the cursor seen. `scroll-padding` there says how much is covered, as by a header that stays.

In a window, `Field::new("note", &text, markdown::style)`, as in `window/src/main.rs`. `field.shows_marks` and `field::replace` do the same there, and `HasField::text_changed` is called when the text is another one, `HasField::link_pressed` as `onLink`, and `HasField::focus_changed` when the field gets the keys or loses them. `field.picture` is `picture`: it answers an `Image` of Rune, that the app loads and keeps, and its size if it is known. In a table a picture is seen as a link. `field.limit` is the height up to which it grows from one line, and then it scrolls. `HasField::enter_pressed` answers whether the app took Enter, `field.hint` is seen while there is no text, and `field.open("", tx)` puts another text, with nothing to undo. `HasField::takes_pictures` says whether the app wants the pictures that are pasted or dropped, `HasField::pictures_given` gives them with a number, and `given::write_given` writes the text for that number, at once or later. `options::add_plugin(&mut field, manifest)` adds a plugin there. `HasField::request` gets a number with each question, and the app gives the answer with `options::answered` and that number, at once or later. The app puts `options::options(state, cx)`, the list or the card of the link under the mouse, at the root of its view. `field.theme` has the styles, which can change at any time, and `field.missing` is `missing`. A code has a button that copies it while the mouse is over it. Inside a page of the app that scrolls, `field.scroller` is the key of what scrolls, and the field is as high as its text.

## What changed

`createChanges` draws what changed between two texts, over how both look: headings, lists, code and tables too. It is only read. What came is green and what went away is red and struck, each with its sign at the side, and the words that changed in a line are marked more. A part with no changes can be folded: it says how many lines it has, and opens when it is pressed. Rubric does not compare the texts: the program says what changed.

```js
import { createChanges } from "./rubric.js";
const changes = await createChanges(element, {
  core: "/rubric.wasm",
  before: "ten boats",
  after: "twelve boats\nand more",
  parts: [
    { is: "removed", count: 1, words: [[[0, 3]]] },
    { is: "added", count: 2, words: [[[0, 6]]] },
  ],
  onOpen,
});
changes.go(1); // marks the next change and scrolls to it, or with -1 the one before
changes.choose(3); // marks the change that starts in that part, or a folded part; null marks none
changes.open(3); // shows the lines of a folded part
changes.show({ before, after, parts }); // others
changes.close();
```

`parts` goes through all the lines of both texts. The ones that are `same` or `folded` are in both, `removed` only in `before`, and `added` only in `after`; a text that is empty has no lines. `words` has, for each line, where the words that changed start and end, as JavaScript counts. If they are in a mark that hides, as the address of a link, the line shows its marks. `onOpen` gets the number of a folded part that was pressed. Nothing of the text is run, and pictures are seen as links.

In a window, `Changes::new("changes", what, markdown::style)` takes the same as JSON, and `changes.view(is_dark, on_open)` is what is drawn. `changes.opened` and `changes.chosen` are of the app, `changes.go` does the same, and `changes.key_of(part)` is what the app scrolls to.

## Its styles

The font, its size and the height of a line are the ones of the element, as anything in CSS. The rest are variables, on `.rubric` or on your element, and `field.theme` has the same in a window:

| In a page | In a window | What it is |
|---|---|---|
| `--rubric-back`, `-fill`, `-line`, `-quiet`, `-accent` | `back`, `fill`, `line`, `quiet`, `accent` | behind the lists and the cards, behind code and what is chosen, the borders, the marks, the links |
| `--rubric-added`, `-removed` | `added`, `removed` | what came and what went away |
| `--rubric-cursor` | `accent` | the cursor |
| `--rubric-selection` | `selection` | behind what is selected |
| `--rubric-radius` | `radius` | the corners of the cards and of the list |
| `--rubric-picture-height` | `picture_height` | the highest that a picture can be |
| `--rubric-card-height`, `-card-width`, `-card-fill` | `card_height`, `card_width`, `card` | a card |
| `--rubric-time-picture` | `time_picture` | how long a picture or a card fades when it arrives |
| `--rubric-time-peek` | `time_peek` | the card under the mouse |
| `--rubric-time-press` | `time_press` | the answer of a card to a press |
| `--markdown-heading-1` to `-6`, `--markdown-code-font` | | the sizes of the headings, and the font of code |

The colors of a window are in `theme.light` and `theme.dark`. The list, `.rubric-options`, and the card, `.rubric-card`, with the parts `words`, `title`, `text`, `picture` and `play`, can have any CSS in a page.

What is written, the cursor, the marks and the list never move with a transition. A time of 0 takes away the others, and a system that asks for less motion leaves only the fades.

## The tests

`./test.sh` runs `./build.sh` and all the tests. It needs [Blood](https://github.com/anomalyco/blood) 0.0.23, its linker for WebAssembly (`lld`), [Bun](https://bun.sh) and Google Chrome, and Rust.

`cargo run --release -- note.md` in `window/` opens a note in a window, to try it. It saves nothing.

## Folders

Each one arrives with its first file.

- `docs/`: how to write a plugin
- `core/`: the text, undo, movement and the spaces, in Blood
- `plugins/`: the only one that is compiled with the editor, `markdown`, with how it is drawn in a page and in a window
- `editor/`: joins both, and has the calls that a page and a window make
- `web/`: the typing and the drawing in a page, in JavaScript
- `window/`: the same in a desktop window, in Rust
- `tests/`: the cases that both have to pass

`tests/keys.json` has the keys that a person presses, and the text and the selection that they leave, in bytes. `seen` is the text without the marks that hide.

`tests/changes.json` has two texts and what changed, which the page and the window draw.

`tests/previews/pages.json` has pages and the card that each one gives. `body` is the page, or `base64` when it is not UTF-8. `card` has only what the page says: nothing else may be shown.

`tests/previews/sizes.json` has the size that each picture gets: whole inside the place of a `card`, or of a photo in a `note`, and never bigger than it is.
