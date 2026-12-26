/** The note in a page: what the keys do, what is drawn, and a core that breaks. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { openBrowser } from "./browser.js";
import cases from "./keys.json";

let browser;
beforeAll(async () => { browser = await openBrowser(); });
beforeEach(() => browser.value('start("")'));
afterAll(() => browser.close());

const note = () => browser.value("({ text: note.text, at: [note.anchor, note.head] })");
/** The text that is drawn and the one of the core, which have to be the same. */
const both = () => browser.value('[[...document.querySelectorAll("#note > div > div")].map((line) => line.textContent).join("\\n"), coreText()]');

for (const { name, do: steps, text, at } of cases) {
  test(name, async () => {
    for (const step of steps) for (const [what, value] of Object.entries(step)) await browser[what](value);
    expect(await note()).toEqual({ text, at });
    expect(await both()).toEqual([text, text]);
    expect(browser.errors).toEqual([]);
  });
}

test("what is composed and left without a letter erases what was selected, and undo brings it back", async () => {
  await browser.type("one two");
  await browser.key("alt+shift+left");
  for (const text of ["´", ""]) await browser.cdp("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await browser.type("x");
  expect(await both()).toEqual(["one x", "one x"]);
  await browser.key("cmd+z");
  expect(await note()).toEqual({ text: "one two", at: [7, 4] });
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
  await browser.value('start("one\\n".repeat(100) + "some words ".repeat(1000))');
  await browser.key("cmd+a");
  for (const [key, low, high] of [["right", 400, 600], ["cmd+left", 0, 200], ["cmd+right", 400, 600]]) {
    await browser.key(key);
    await browser.value("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))))");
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
