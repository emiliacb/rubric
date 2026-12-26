/** What is bold, italic, crossed out, code or a link in random lines is the same as in another reader of Markdown, the one of Bun. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { Note } from "../web/note.js";

const PARTS = [" https://a.b ", "[https://a.b](https://a.b)", "[https://a.b ", "*", "*", "**", "**", "_", "__", "~~", "`", "``", "[", "](u)", "](/u(v) 't')", "\\", " ", " ", "a", "b", "ñ", ".", "(", "é"];
const TAGS = { strong: "bold", em: "italic", del: "strike", code: "code", a: "link" };
const module = new WebAssembly.Module(await Bun.file(join(import.meta.dir, "../dist/rubric.wasm")).arrayBuffer());

/** Each letter with its styles. How many times one is repeated is not told, and blanks have none, because they are not seen. */
const letters = (text, styles) => [...text].filter((letter) => letter !== " ").map((letter) => `${letter} ${styles.sort().join(" ")}`);

function expected(line) {
  const open = [];
  const out = [];
  for (const [, close, tag, text] of Bun.markdown.html(line, { autolinks: true }).matchAll(/<(\/?)(\w+)[^>]*>|([^<]+)/g)) {
    if (text) out.push(...letters(text.replaceAll("&#39;", "'").trimEnd(), [...new Set(open)]));
    else if (!TAGS[tag]) continue;
    else if (close) open.splice(open.lastIndexOf(TAGS[tag]), 1);
    else open.push(TAGS[tag]);
  }
  return out;
}

function found(line) {
  const note = new Note(module, line);
  const [{ parts }] = note.look(0, 1, null);
  return parts.filter(({ hides }) => !hides).flatMap(({ text, style }) => letters(text, note.styles.filter((name, i) => style & 1 << i && Object.values(TAGS).includes(name))));
}

test("random lines are read as Bun reads them", () => {
  let seed = 7;
  const below = (size) => (seed = (seed * 48271) % 2147483647) % size;
  for (let i = 0; i < 3000; i++) {
    const line = `x${Array.from({ length: 1 + below(12) }, () => PARTS[below(PARTS.length)]).join("")}`;
    if (line.includes("[](")) continue; // a link with nothing to read stays as it is written, so that it can be seen
    if (line.includes("\\[https")) continue; // Bun ends an address at any "]", and GitHub only at a blank
    expect({ line, letters: found(line) }).toEqual({ line, letters: expected(line) });
  }
});
