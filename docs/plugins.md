# Plugins

A plugin is an address and a manifest in JSON. It can be a server in any language, or a function of the program. Rubric imports nothing of it and runs none of its code: it says what to ask, the program asks it, and Rubric shows the answer.

**Rubric makes no request.** Each one goes through `request`, that the program gives, so the program decides what is asked, to whom and with which keys. A picture goes through `picture`, and a press on a link through `onLink`.

## The manifest

```json
{
  "name": "notes",
  "address": "/notes",
  "complete": [{ "starts": "[[", "ends": "]]", "route": "GET /find?q=" }],
  "card": [
    { "starts": "[[", "route": "GET /note?of=" },
    { "starts": "https://", "route": "GET /page?of=" }
  ]
}
```

- `address` is a path of the program, or starts with `https://` or `http://`.
- `route` is `GET` and a path. The words that are asked for go at its end, encoded.
- `complete` and `card` are the two spaces. A plugin fills the ones that it wants, and no plugin knows of another one. The first that has something for a place is the one that is asked.

A manifest that cannot be used says why: `editor.addPlugin(manifest)` throws it, and in a window `options::add_plugin(&mut field, manifest)` answers it.

## Complete: the options for what is being written

After `[[any wo` Rubric asks `GET /notes/find?q=any%20wo`. The answer is a list:

```json
[{ "title": "Any words", "text": "said beside it", "insert": "any-words" }]
```

- `insert` goes between `starts` and `ends`. Without it the title does. `text` is seen in small letters below the title, and can be left out.
- `post` is a path that Rubric asks with POST when that option is chosen, for a plugin that has to prepare what the link leads to. What it answers is not used.
- `{ "options": [...], "help": "# for a part" }` is a list with a line of help below it.
- `{ "title": "Text shown", "text": "Any words" }` is for where there is nothing to choose: it is only seen, and Enter leaves the link.
- With `ends`, what is started closes itself: after `[[` there is `[[]]`, with the cursor inside. To write the end goes over it, and Backspace between the two erases both. In a code nothing is closed or asked.
- Without `ends`, as for `@`, the words end at a blank, and `starts` has to be the first of its word.
- At most 100 options are seen. If one is wrong, as with a line break, none is.
- It is asked at each key, up to 200 bytes of words. An answer to an older question is not used.

## Card: what a link leads to

A link gets a card if it starts with `starts`, or if its address does. With `"starts": "!["` only the pictures that the program has not get one, so `![words](address)` shows a page. Rubric asks `GET /notes/page?of=https%3A%2F%2Fx.org`. The answer is a card, or `null` for none:

```json
{ "title": "A page", "text": "what it is about", "picture": "a-page.png", "isVideo": true }
```

- Only `title` is needed. `picture` is an address that the program's `picture` understands, as in `![](a-page.png)`.
- A link that is alone in its line has its card below it, and is asked when it comes into view. Another one shows it while the mouse rests on it, or in a page after a touch.
- `{ "title": "A photo", "picture": "a.png", "isPicture": true, "width": 1200, "height": 630 }` says that the address of a `![words](address)` leads to a picture, which is seen as any other one, and not as a card. With its size nothing below it moves when it is loaded.
- The card of a `![words](address)` is below its line, also among other words, and its words hide while the cursor is away. With `null` it is a link. `![[a note]]` is the same for a note: with `"starts": "![["` only these ones get a card.
- `{ "title": "A note", "isDrawn": true }` says that the program draws it, as high as it is: `drawn(path)` gives a node in a page, and `HasField::drawn` an element in a window. The program changes it later by itself, and has its presses.
- Each path is asked once for as long as the editor is there. An address that is being written is asked when the cursor leaves it.
- A card has the same height before it arrives, so nothing moves.

## What fails

An answer that fails, that is not as said here, or that takes more than 5 seconds shows no list, and a card with only the address. It never stops the writing.

## Previews of other sites

The program reads the page, so it is the one that has to be careful: an address in a note can lead to a machine of its own network. Before each request, and after each redirect, refuse the addresses that are private. Put a limit to the time and to the size, send no cookies, and keep the picture yourself, so that the other site does not learn who reads the note.

`tests/previews/pages.json` has pages with their tags, as `og:title` and `twitter:image`, and the card that each one should give.

## A whole one

The test of this file runs it.

```js
const notes = { "any-words": { title: "Any words", about: "The first note" }, tomatoes: { title: "Tomatoes", about: "How to grow them" } };

export default {
  fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/notes/find") {
      const words = searchParams.get("q").toLowerCase();
      const found = Object.entries(notes).filter(([, { title }]) => title.toLowerCase().includes(words));
      return Response.json(found.map(([name, { title, about }]) => ({ title, text: about, insert: name })));
    }
    if (pathname === "/notes/note") {
      const note = notes[searchParams.get("of")];
      return Response.json(note ? { title: note.title, text: note.about } : null);
    }
    return new Response("nothing here", { status: 404 });
  },
};
```

In the page:

```js
const editor = await createEditor(element, {
  core: "/rubric.wasm",
  text,
  request: async (method, path, body) => {
    const answer = await fetch(path, { method, body });
    if (!answer.ok) throw new Error(answer.statusText);
    return answer.json();
  },
});
editor.addPlugin({ name: "notes", address: "/notes", complete: [{ starts: "[[", ends: "]]", route: "GET /find?q=" }], card: [{ starts: "[[", route: "GET /note?of=" }] });
```

In a window `HasField::request` gets the same method and path, with a number. The app gives the answer with `options::answered`, that number and the JSON, at once or later, or `None` if it failed.

## Markdown

Only `markdown` is compiled with the editor. It is asked at each key and the marks have to hide with no wait. The core does not name it: `editor/exports.blood` joins both, and the core passes its tests without its folder.
