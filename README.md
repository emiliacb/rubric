# Rubric

A Markdown editor that shows the text as it will look: the marks hide when the cursor leaves them. It is for a web page and for a desktop window drawn with [Rune](https://github.com/anomalyco/rune). Both share the core, in [Blood](https://github.com/anomalyco/blood), and the plugins.

**Nothing works yet.** Here are only the first cases of its tests. Blood is pre-alpha, and Rubric is not for production.

## The core and the plugins

The core edits plain text and names no plugin. It has five spaces where a plugin goes in:

| Space | What a plugin gives | Who uses it |
|---|---|---|
| Ranges | what has a style, what hides, what is a link or a picture | `markdown` |
| Complete | the options for what is being written | `links` |
| Card | a title, a text, a picture, a video | `previews`, `pictures` |
| Ask | a question for the app, which answers later | `links`, `previews`, `pictures` |
| Command | an action, and its key | `markdown`, `previews`, `pictures` |

`links`, `previews` and `pictures` are folders in JavaScript that are loaded while the app is open. `markdown` is compiled, so the marks hide with no delay. A plugin never draws and never depends on another one, and what can be linked is what the app says. It can do all that the app can, so install only what you trust.

## Folders

Each one arrives with its first file.

- `core/`: the text, undo, movement and the spaces, in Blood
- `plugins/`: one folder for each plugin
- `web/`: the typing and the drawing in a page, in JavaScript
- `window/`: the same in a desktop window, in Rust
- `tests/`: the cases that both have to pass

`tests/previews/pages.json` has pages and the card that each one gives. `body` is the page, or `base64` when it is not UTF-8. `card` has only what the page says: nothing else may be shown.

`tests/previews/sizes.json` has the size that each picture gets: whole inside the place of a `card`, or of a photo in a `note`, and never bigger than it is.
