# Rubric

A Markdown editor that shows the text as it will look: the marks hide when the cursor leaves them. It is for a web page and for a desktop window drawn with [Rune](https://github.com/anomalyco/rune). Both share the core, in [Blood](https://github.com/anomalyco/blood), and the plugins.

**Markdown can be written in a page and in a window: headings, bold, italics, strike, code, quotes, lists, tasks, rules, links, tables and pictures. A task is not ticked with a press, and there are no previews yet.** Blood is pre-alpha, and Rubric is not for production.

## The core and the plugins

The core edits plain text and names no plugin. It will have five spaces where a plugin goes in, and has the first two:

| Space | What a plugin gives | Who uses it |
|---|---|---|
| Ranges | what has a style, what hides, what is a link or a picture | `markdown` |
| Complete | the options for what is being written | `links` |
| Card | a title, a text, a picture, a video | `previews`, `pictures` |
| Ask | a question, answered later | `links`, `previews`, `pictures` |
| Command | an action, and its key | `markdown`, `previews`, `pictures` |

A plugin is an address and a manifest in JSON, which says the spaces it fills, what starts it and its routes. The core asks with one function that the app gives, `request(method, path, body)`, and gets JSON. It imports no plugin and runs no code of one, so a plugin can be in any language and is added with no build. It never draws and never depends on another one.

Only `markdown` is compiled with the editor, as a part of its own that the core does not name, because it is asked at each key and the marks have to hide with no wait. It gets a line and answers what has a style and what hides. The core passes its tests without its folder.

What Markdown does not do: emphasis over several lines, a heading underlined with `---`, code by its indentation, and HTML. A table is seen in columns while the cursor is out of it. The columns start all at the left, whatever `:-:` says, and a cell needs a blank at least. A mark that shows makes its own line longer, so a line that was full can fold once more.

## Use it

`./build.sh` makes in `dist/` the three files that a page needs. It needs only Blood, its linker and Bun.

| File | Size | With gzip |
|---|---:|---:|
| `rubric.js` | 28.1 KB | 10.4 KB |
| `rubric.wasm` | 152.8 KB | 54.5 KB |
| `rubric.css` | 8.9 KB | 2.7 KB |

A window needs the crate in `window/`. It builds the core by itself, with the `blood` that is in the `PATH`.

In a page:

```js
import { createEditor } from "./rubric.js";
const editor = await createEditor(element, { core: "/rubric.wasm", text, onChange, onLink, picture, onPictures, request });
editor.note.text; // the text now
editor.marks = true; // the marks are always seen, as in a source; false hides them again
editor.replace(from, to, "[[a note]]"); // two bytes, and the text that goes there
editor.close();
```

A press on a link calls `onLink` with its address as it is written, or with the page of a `[[page]]`. It opens nothing alone. If the cursor is in the link, or its marks are always seen, a press puts the cursor there, and cmd+click calls `onLink`; alt+click always puts the cursor in it. The arrows do too. To select with the mouse, start beside the link or hold alt.

`picture(address)` says what is loaded for `![words](address)`: `{ src, width, height }`, only `src`, or `null` for nothing. Without it no note loads anything, and a picture is seen as a link, as one that does not arrive. With its size nothing moves when it arrives; without it, it gets a place of 16 by 9. It is seen below its words while the cursor is in them, and is at most `--rubric-picture-height` high.

`onPictures(files)` gets the pictures that are pasted or dropped, and answers the text that is written for them, as `![](photo.png)`, or a promise of it, or `null`. It is written where the cursor was, wherever that is by then. Rubric keeps and sends no picture.

`editor.addPlugin(manifest)` adds a plugin at any time, or throws why it cannot:

```json
{ "name": "links", "address": "/links", "complete": [{ "starts": "[[", "ends": "]]", "route": "GET /find?q=" }] }
```

After `[[any wo`, `request("GET", "/links/find?q=any%20wo", null)` answers a promise of `[{ "title": "Any words", "text": "said beside it", "insert": "any-words" }]`. `insert` is what goes between the marks, or the title if it is not there. At most 100 options are seen. With no `ends`, as for `@`, the words end at a blank. What fails, or takes more than 5 seconds, shows no list. The list is `.rubric-options`, and takes the colors and the font of the note.

A plugin gives cards too, with `"card": [{ "starts": "https://", "route": "GET /card?of=" }]`: a link that is alone in its line, and starts so or leads to an address that does, has one below it. `request("GET", "/links/card?of=https%3A%2F%2Fx.org", null)` answers `{ "title": "X", "text": "of X", "picture": "x.png", "isVideo": true }`, where only the title is needed, or `null` for no card. Its picture is what `picture("x.png")` says, and a press on it calls `onLink`, so nothing is loaded that the program did not say. A link among other words shows its card while the mouse rests on it, or after a touch. It is asked once, and what fails shows only the address. The card is `.rubric-card`, with the parts `words`, `title`, `text`, `picture` and `play`.

For a field as the one of a message: `onEnter` answers whether the program took the key, when it is pressed alone and nothing is being composed, `hint` is seen while there is no text, and `editor.open("")` puts another text, with nothing to undo. With `height: auto; max-height: 8lh` it grows from one line up to there, and then scrolls. While a list of options is seen, Enter is of the list. To compile `rubric.wasm` only once, give the same `WebAssembly.Module` to every field.

Enter goes on with a list or a quote, and ends it in an item without words. Shift+Enter only breaks the line.

What is not changed keeps its bytes, also a line break that is `\r\n` or `\r`; a new one is as the one beside it. A place counts each line break as one byte, whatever it is.

`core` can be a `WebAssembly.Module` too. With `height: auto; overflow: visible` the note is as high as its text, and what scrolls around it moves to keep the cursor seen. `scroll-padding` there says how much is covered, as by a header that stays.

In a window, `Field::new("note", &text, markdown::style)`, as in `window/src/main.rs`. `field.shows_marks` and `field::replace` do the same there, and `HasField::text_changed` is called when the text is another one, `HasField::link_pressed` as `onLink`, and `HasField::focus_changed` when the field gets the keys or loses them. `field.picture` is `picture`: it answers an `Image` of Rune, that the app loads and keeps, and its size if it is known. In a table a picture is seen as a link. `field.limit` is the height up to which it grows from one line, and then it scrolls. `HasField::enter_pressed` answers whether the app took Enter, `field.hint` is seen while there is no text, and `field.open("", tx)` puts another text, with nothing to undo. `HasField::takes_pictures` says whether the app wants the pictures that are pasted or dropped, `HasField::pictures_given` gives them with a number, and `given::write_given` writes the text for that number, at once or later. `options::add_plugin(&mut field, manifest)` adds a plugin there. `HasField::request` gets a number with each question, and the app gives the answer with `options::answered` and that number, at once or later. The app puts `options::options(state, cx)`, the list or the card of the link under the mouse, at the root of its view. `field.theme` has the font, the size, the height of a line, the padding, the height of a picture, and the colors for light and dark, which can change at any time. Inside a page of the app that scrolls, `field.scroller` is the key of what scrolls, and the field is as high as its text. The colors and the sizes of a page are variables of CSS, like `--rubric-accent` and `--markdown-heading-1`. The cards of links come with the same manifest, and are asked and answered as the options.

## The tests

`./test.sh` runs `./build.sh` and all the tests. It needs [Blood](https://github.com/anomalyco/blood) 0.0.23, its linker for WebAssembly (`lld`), [Bun](https://bun.sh) and Google Chrome, and Rust.

`cargo run --release -- note.md` in `window/` opens a note in a window, to try it. It saves nothing.

## Folders

Each one arrives with its first file.

- `core/`: the text, undo, movement and the spaces, in Blood
- `plugins/`: the only one that is compiled with the editor, `markdown`, with how it is drawn in a page and in a window
- `editor/`: joins both, and has the calls that a page and a window make
- `web/`: the typing and the drawing in a page, in JavaScript
- `window/`: the same in a desktop window, in Rust
- `tests/`: the cases that both have to pass

`tests/keys.json` has the keys that a person presses, and the text and the selection that they leave, in bytes. `seen` is the text without the marks that hide.

`tests/previews/pages.json` has pages and the card that each one gives. `body` is the page, or `base64` when it is not UTF-8. `card` has only what the page says: nothing else may be shown.

`tests/previews/sizes.json` has the size that each picture gets: whole inside the place of a `card`, or of a photo in a `note`, and never bigger than it is.
