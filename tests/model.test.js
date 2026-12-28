/** Random documents, selections and actions, where the note has to do the same as a plain text. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { ALL } from "../web/note.js";
import { openBrowser } from "./browser.js";

const ROUNDS = 14;
const STEPS = 25;
const BLOCKS = [
  "|   |   |\n| --- | --- |\n|   |   |", "| a | **b** |\n|---|:-:|\n| ñ | [c](d) |", "a | b\n- | -\n1 | 2",
  "---", "***", "```\n\n```", "```js\nlet a;\n\n  b\n```", "```\nopen",
  "![a](1-1.png)", "a ![](16-9.png) b", "![no](lost)", "[[a note]]", "a ![[b]] c",
  "> a\n> \n> **b**", ">", "- a\n- \n  - b", "- [ ] a\n- [x] ", "1. a\n2. ",
  "# a", "a **b** _c_ `d`", "👩‍👩‍👧 é", "words", "", "",
];
const WRITTEN = ["a", "ñ", "|", "-", "`", " ", "\n", "👩‍👩‍👧", "ab cd"];
const FRAME = "new Promise((done) => requestAnimationFrame(() => setTimeout(done)))";

let browser;
let seed = 7;
const upTo = (count) => (seed = seed * 48271 % 2147483647) % count;
const one = (list) => list[upTo(list.length)];
beforeAll(async () => {
  browser = await openBrowser();
  await browser.value(`document.head.insertAdjacentHTML("beforeend", "<style>body.page { padding: 40px 60px } .page > #note { height: auto; padding: 0; overflow: visible }</style>")`);
});
afterAll(() => browser.close());

/** A plain text with a selection. What is written or erased in a row is undone together, a word at a time. */
class Plain {
  past = [];
  future = [];
  kind = "";
  copied = "";
  constructor(text) {
    this.text = text;
    this.anchor = this.head = 0;
  }
  get ends() {
    return [this.anchor, this.head].sort((a, b) => a - b);
  }
  select(anchor, head) {
    [this.anchor, this.head, this.kind] = [anchor, head, ""];
  }
  write(added, kind = "typed", [from, to] = this.ends) {
    const removed = this.text.slice(from, to);
    if (!added && !removed) return;
    const last = this.past.at(-1);
    const isNext = kind && kind === this.kind;
    if (isNext && kind === "typed" && !removed && !(/^\s/.test(added) && /\S$/.test(last.added))) last.added += added;
    else if (isNext && kind === "erased") Object.assign(last, { at: from, removed: removed + last.removed });
    else this.past.push({ at: from, removed, added, selected: [this.anchor, this.head] });
    this.future = [];
    this.text = this.text.slice(0, from) + added + this.text.slice(to);
    this.anchor = this.head = from + added.length;
    this.kind = kind;
  }
  erase(forward) {
    const [from, to] = this.ends;
    const letters = (text) => [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment.length);
    const by = from < to ? 0 : (forward ? letters(this.text.slice(to))[0] : letters(this.text.slice(0, from)).at(-1)) ?? 0;
    this.write("", forward ? "" : "erased", forward ? [from, to + by] : [from - by, to]);
  }
  cut() {
    const [from, to] = this.ends;
    if (from === to) return;
    this.copied = this.text.slice(from, to);
    this.erase(false);
  }
  undo() {
    const edit = this.past.pop();
    if (!edit) return;
    this.future.push(edit);
    this.text = this.text.slice(0, edit.at) + edit.removed + this.text.slice(edit.at + edit.added.length);
    [this.anchor, this.head] = edit.selected;
    this.kind = "";
  }
  redo() {
    const edit = this.future.pop();
    if (!edit) return;
    this.past.push(edit);
    this.text = this.text.slice(0, edit.at) + edit.added + this.text.slice(edit.at + edit.removed.length);
    this.anchor = this.head = edit.at + edit.added.length;
    this.kind = "";
  }
}

const start = (text, isPage) => browser.value(`(async () => {
  document.body.className = ${isPage} ? "page" : "";
  for (const old of document.querySelectorAll("body > p")) old.remove();
  if (${isPage}) for (const where of ["afterbegin", "beforeend"]) document.body.insertAdjacentHTML(where, "<p>words around</p>");
  await start(${JSON.stringify(text)}, {
    picture: (address) => address.endsWith(".png") ? "/tests/previews/" + address : null,
    request: async () => ({ title: "A card", text: "of a note" }),
  });
  editor.addPlugin({ name: "cards", address: "/cards", card: [{ starts: "[[", route: "GET /note?of=" }, { starts: "![[", route: "GET /note?of=" }] });
  await ${FRAME};
})()`);

/** What the note has, what is drawn, and the selection of the note and the one of the page, in letters. */
const state = () => browser.value(`(async () => {
  await ${FRAME};
  const { note } = editor;
  const lines = [...document.querySelectorAll("#note > div > div")];
  const sum = (line) => lines.slice(0, line).reduce((all, { textContent }) => all + textContent.length + 1, 0);
  const letters = (byte) => { const { line, at } = note.placeOf(byte); return sum(line) + at; };
  const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection();
  const inPage = (node, offset) => {
    const line = lines.findIndex((one) => one.contains(node));
    if (line < 0) return null;
    const before = document.createRange();
    before.setStart(lines[line], 0);
    before.setEnd(node, offset);
    return sum(line) + before.toString().length;
  };
  return {
    texts: [note.text, coreText(), lines.map(({ textContent }) => textContent).join("\\n")],
    at: [letters(note.anchor), letters(note.head)],
    page: [inPage(anchorNode, anchorOffset), inPage(focusNode, focusOffset)],
  };
})()`);

const mouse = (type, [x, y], clickCount = 1, modifiers = 0) => browser.cdp("Input.dispatchMouseEvent", { type, x, y, modifiers, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount });

/** A press that starts in the note, and goes to any place, also out of it. On what is selected it would move it. */
async function drag() {
  if (!await browser.value("getSelection().isCollapsed")) await browser.key("left");
  const [left, top, right, bottom] = await browser.value(`(() => {
    const lines = [...document.querySelectorAll("#note > div > div")].map((line) => line.getBoundingClientRect());
    return [lines[0].left, Math.max(lines[0].top, 0), lines[0].right, Math.min(lines.at(-1).bottom, innerHeight - 30)];
  })()`);
  const x = () => left + upTo(one([4, 60, 200, right - left]));
  const from = [x(), top + 2 + upTo(bottom - top - 4)];
  const to = [x() - one([0, 0, 25]), Math.max(1, top - 30 + upTo(bottom - top + 55))];
  const clicks = one([1, 1, 1, 2, 3]);
  const held = one([0, 0, 0, 8]);
  for (let click = 1; click < clicks; click++) for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, from, click, held);
  await mouse("mousePressed", from, clicks, held);
  for (const part of [0.5, 1]) await mouse("mouseMoved", from.map((side, i) => side + (to[i] - side) * part), clicks, held);
  await mouse("mouseReleased", to, clicks, held);
}

test("any selection is erased, written over, cut and put back as in a plain text", async () => {
  for (let round = 0; round < ROUNDS; round++) {
    const text = Array.from({ length: 1 + upTo(6) }, () => one(BLOCKS)).join(one(["\n", "\n\n"]));
    const isPage = round % 2 === 1;
    await start(text, isPage);
    const plain = new Plain(text);
    const steps = [];
    for (let step = 0; step < STEPS; step++) {
      const selects = one(["mouse", "mouse", "mouse", "keys", "all", "none"]);
      if (selects === "mouse") await drag();
      else if (selects === "all") await browser.key("cmd+a");
      else if (selects === "keys") for (let i = upTo(5); i >= 0; i--) await browser.key(one(["shift+left", "shift+right", "shift+up", "shift+down", "down", "left"]));
      const before = await state();
      const told = { round, isPage, text, steps, selects };
      expect({ ...told, texts: before.texts, page: before.page }).toEqual({ ...told, texts: Array(3).fill(plain.text), page: before.at });
      if (selects === "all") expect({ ...told, at: before.at }).toEqual({ ...told, at: [0, plain.text.length] });
      if (selects !== "none") {
        // One that went away and came back starts another edit, which cannot be seen from here.
        await browser.value(`(({ note, note: { anchor, head } }) => { note.select(0, 0); note.move(${ALL}, true, false); note.select(anchor, head); })(editor)`);
        plain.select(...before.at);
      }

      const does = one(["backspace", "delete", "backspace", "delete", "type", "cut", "paste", "undo", "undo", "redo"]);
      const written = one(WRITTEN);
      steps.push([selects, before.at, does, does === "type" ? written : ""]);
      if (does === "type") {
        await browser.type(written);
        for (const { segment } of new Intl.Segmenter().segment(written)) plain.write(segment);
      } else if (does === "cut") {
        await browser.key("cmd+x");
        plain.cut();
      } else if (does === "paste") {
        if (!plain.copied) continue;
        await browser.key("cmd+v");
        plain.write(plain.copied);
      } else if (does === "undo") {
        await browser.key("cmd+z");
        plain.undo();
      } else if (does === "redo") {
        await browser.key("cmd+shift+z");
        plain.redo();
      } else {
        await browser.key(does);
        plain.erase(does === "delete");
      }
      const { texts, at, page } = await state();
      expect({ ...told, texts, at, page }).toEqual({ ...told, texts: Array(3).fill(plain.text), at: [plain.anchor, plain.head], page: at });
    }
  }
  expect(browser.errors).toEqual([]);
});
