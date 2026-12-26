/** The note in a page: what the keys do, what is drawn, and a core that breaks. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { openBrowser } from "./browser.js";
import cases from "./keys.json";

let browser;
beforeAll(async () => { browser = await openBrowser(); });
beforeEach(() => start(""));
afterAll(() => browser.close());

/** Before its first frame Chrome does not find the lines with the arrows nor with the mouse. */
const FRAME = "new Promise((done) => requestAnimationFrame(() => setTimeout(done)))";
const start = (text) => browser.value(`start(${JSON.stringify(text)}).then(() => ${FRAME})`);

const note = () => browser.value("({ text: note.text, at: [note.anchor, note.head] })");
/** The text that is drawn and the one of the core, which have to be the same. */
const both = () => browser.value('[[...document.querySelectorAll("#note > div > div")].map((line) => line.textContent).join("\\n"), coreText()]');

/** The text of each line without what hides. */
const seen = () => browser.value(`[...document.querySelectorAll("#note > div > div")].map((line) => [...line.childNodes].filter(({ classList }) => !classList?.contains("hidden")).map(({ textContent }) => textContent).join("")).join("\\n")`);

for (const { name, do: steps, text, at, seen: left } of cases) {
  test(name, async () => {
    for (const step of steps) for (const [what, value] of Object.entries(step)) await browser[what](value);
    await browser.value(FRAME); // what the browser says of the selection arrives later than the key
    expect(await note()).toEqual({ text, at });
    expect(await both()).toEqual([text, text]);
    if (left !== undefined) expect(await seen()).toBe(left);
    expect(browser.errors).toEqual([]);
  });
}

test("the other lines do not move when marks show", async () => {
  const lines = ["# a", "## a", "### a", "#### a", "##### a", "###### a #", "a **b** _c_ ~~d~~ `e` [f](g) [[h]] \\*", "> a", ">", "- a", "- [ ] a", "- [x] **a**", "1. a", "---", "```", "# `a` *b*", "<https://a.b>"];
  for (const line of lines) {
    await browser.value(`start(${JSON.stringify(`x\n${line}\nend`)})`);
    const tops = await browser.value(`[...Array(${line.length + 1}).keys()].map((at) => {
      note.select(at + 1, at + 1);
      document.querySelector("#note").dispatchEvent(new Event("focus"));
      return [...document.querySelectorAll("#note > div > div")].at(-1).getBoundingClientRect().top;
    })`);
    expect({ line, tops: [...new Set(tops)] }).toEqual({ line, tops: [tops[0]] });
  }
});

const mouse = (type, [x, y], clickCount = 1) => browser.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount });
const place = (word, at) => browser.value(`(() => {
  const texts = document.createTreeWalker(document.querySelector("#note"), NodeFilter.SHOW_TEXT);
  while (!texts.nextNode().data.includes(${JSON.stringify(word)}));
  const range = document.createRange();
  range.setStart(texts.currentNode, texts.currentNode.data.indexOf(${JSON.stringify(word)}) + ${at});
  const { left, top } = range.getBoundingClientRect();
  return [left, top + 5];
})()`);

test("marks wait for the mouse to be left, and what is under it is what is selected", async () => {
  await start("one **two** three\n- [ ] four");
  await mouse("mousePressed", await place("two", 1));
  await browser.value(FRAME);
  expect(await seen()).toBe("one two three\n four");
  await mouse("mouseReleased", await place("two", 1));
  await browser.value(FRAME);
  expect((await note()).at).toEqual([7, 7]);
  expect(await seen()).toBe("one **two** three\n four");
  await browser.key("cmd+left");
  await mouse("mousePressed", await place("one", 1));
  await mouse("mouseMoved", await place("three", 2));
  await mouse("mouseReleased", await place("three", 2));
  await browser.value(FRAME);
  expect((await note()).at).toEqual([1, 14]);
  expect(await browser.value("getSelection().toString()")).toBe("ne **two** th");
  await browser.type("x");
  expect(await both()).toEqual(["oxree\n- [ ] four", "oxree\n- [ ] four"]);
});

test("nothing is marked as near when the note does not have the keys", async () => {
  await start("# one");
  expect(await seen()).toBe("# one");
  await browser.value("document.activeElement.blur()");
  expect(await seen()).toBe("one");
});

test("a word that is dragged is moved, and a text from outside is inserted where it falls", async () => {
  const drag = (types, text, at) => browser.value(`(() => {
    const range = document.createRange();
    range.setStart(document.querySelector("#note > div > div").firstChild, ${at});
    const { x, y } = range.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "${text}");
    for (const type of ${JSON.stringify(types)}) document.querySelector("#note").dispatchEvent(new DragEvent(type, { dataTransfer, clientX: x + 1, clientY: y + 5, bubbles: true, cancelable: true }));
  })()`);
  await browser.type("one two three");
  await browser.key("alt+shift+left");
  await drag(["dragstart", "drop", "dragend"], "three", 0);
  expect(await both()).toEqual(["threeone two ", "threeone two "]);
  await browser.key("alt+shift+left");
  await drag(["dragstart", "drop", "dragend"], "three", 9);
  expect(await both()).toEqual(["one threetwo ", "one threetwo "]);
  await drag(["drop"], "ñ", 3);
  expect(await both()).toEqual(["oneñ threetwo ", "oneñ threetwo "]);
});

test("a core that breaks loses the edit that broke it, and nothing else", async () => {
  await browser.type("one two");
  await browser.key("left");
  await browser.value("breakNext()");
  await browser.type("x");
  expect(browser.errors.splice(0)[0]).toContain("RuntimeError");
  expect(await note()).toEqual({ text: "one two", at: [6, 6] });
  await browser.type("yz");
  expect(await note()).toEqual({ text: "one twyzo", at: [8, 8] });
  expect(await both()).toEqual(["one twyzo", "one twyzo"]);
});

test("a selection between lines, as Firefox makes it, is of the lines", async () => {
  await browser.type("one\ntwo");
  await browser.value('getSelection().selectAllChildren(document.querySelector("#note"))');
  await browser.type("x");
  expect(await both()).toEqual(["x", "x"]);
});

test("the cursor is seen in a line that is taller than the page", async () => {
  await start("one\n".repeat(100) + "some words ".repeat(1000));
  await browser.key("cmd+a");
  for (const [key, low, high] of [["right", 400, 600], ["cmd+left", 0, 200], ["cmd+right", 400, 600]]) {
    await browser.key(key);
    for (let frame = 0; frame < 5; frame++) await browser.value(FRAME); // the parts that come into view get their height first
    const top = await browser.value("getSelection().getRangeAt(0).getClientRects()[0].top");
    expect({ key, isSeen: top >= low && top <= high, top }).toMatchObject({ isSeen: true });
  }
});

test("a note of a megabyte is written in, in its middle and across its parts", async () => {
  const line = "Some words of a note, with an ñ and an 👩‍👩‍👧.";
  await browser.value(`start(Array(18_000).fill(${JSON.stringify(line)}).join("\\n"))`);
  await browser.value('getSelection().collapse(document.querySelectorAll("#note > div > div")[9000].firstChild, 4)');
  await browser.type("\nab");
  const { text } = await note();
  expect(text.split("\n").slice(9000, 9003)).toEqual(["Some", `ab${line.slice(4)}`, line]);
  const [page, core] = await both();
  expect(page === text && core === text).toBe(true);
  await browser.key("cmd+a");
  await browser.type("x");
  expect(await both()).toEqual(["x", "x"]);
});

test("what is left drawn after random keys is the same as in a new page", async () => {
  const parts = ["*", "**", "_", "`", "~~", "[a](b)", "# ", "> ", "- ", "[x] ", "```\n", "\n", "a b", "ñ", "👩‍👩‍👧"];
  const keys = ["left", "right", "up", "down", "alt+left", "shift+left", "shift+up", "cmd+left", "backspace", "delete", "alt+backspace", "cmd+z", "cmd+shift+z", "enter", "cmd+a"];
  const composed = [["´", "é"], ["´", ""], ["k", "か"]];
  const drawn = 'document.querySelector("#note").innerHTML.replaceAll(\' class=""\', "")';
  let seed = 7;
  const one = (list) => list[(seed = seed * 48271 % 2147483647) % list.length];
  for (let round = 0; round < 15; round++) {
    await start("");
    const steps = Array.from({ length: 40 }, () => one([["type", one(parts)], ["type", one(parts)], ["key", one(keys)], ["compose", one(composed)]]));
    for (const [what, value] of steps) await browser[what](value);
    await browser.value(FRAME);
    const { text, at: [anchor, head] } = await note();
    const old = await browser.value(drawn);
    const fresh = await browser.value(`start(${JSON.stringify(text)}).then(() => {
      note.select(${anchor}, ${head});
      document.querySelector("#note").dispatchEvent(new Event("focus"));
      return ${drawn};
    })`);
    expect({ steps, drawn: old }).toEqual({ steps, drawn: fresh });
  }
});
