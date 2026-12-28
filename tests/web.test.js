/** The note in a page: what the keys do, what is drawn, and a core that breaks. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { openBrowser } from "./browser.js";
import { join } from "node:path";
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
const seen = () => browser.value(`[...document.querySelectorAll("#note > div > div")].map((line) => {
  const copy = line.cloneNode(true);
  for (const part of copy.querySelectorAll(".rubric-hidden")) part.remove();
  return copy.textContent;
}).join("\\n")`);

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

const mouse = (type, [x, y], clickCount = 1, modifiers = 0) => browser.cdp("Input.dispatchMouseEvent", { type, x, y, modifiers, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount });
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

test("the cursor goes past the marks that hide at an end of a line", async () => {
  for (const [text, keys, at] of [
    ["x **b**", ["cmd+left", "end"], 7],
    ["x **b**", ["cmd+left", "cmd+down"], 7],
    ["x\nx **b**\nx", ["cmd+left", "down", "right", "down", "down"], 11],
    ["a long line\nx **b**\na long line", ["end", "down"], 19],
    ["a long line\nx **b**\na long line", ["end", "down", "down"], 31],
    ["a long line\nx **b**\na long line", ["end", "down", "down", "up", "up"], 11],
    ["**b** x\nx", ["down", "up"], 0],
  ]) {
    await start(text);
    for (const key of keys) {
      await browser.key(key);
      await browser.value(FRAME);
    }
    expect({ text, keys, at: (await note()).at }).toEqual({ text, keys, at: [at, at] });
  }
  await start("x **b**");
  await mouse("mousePressed", [600, 30]);
  await mouse("mouseReleased", [600, 30]);
  await browser.value(FRAME);
  await browser.type("Z");
  expect(await both()).toEqual(["x **b**Z", "x **b**Z"]);
});

test("a bold word at an end is selected without its marks", async () => {
  await start("x **b**\ny");
  const at = await place("b", 0);
  for (const clicks of [1, 2]) for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, [at[0] + 3, at[1]], clicks);
  await browser.value(FRAME);
  expect((await note()).at).toEqual([4, 5]);
});

test("all that is selected goes away, also the marks that hide at its ends", async () => {
  for (const text of ["Fish, near the [[Lisbon trip]]", "**a** b **c**", "**a** b", "**a**", "x\n[[a]]"]) {
    await start(text);
    const at = await place(text[0] === "*" ? "a" : text[0], 0);
    for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, [at[0] + 1, at[1]]);
    await browser.value(FRAME);
    await browser.value('document.execCommand("selectAll")');
    await browser.value(FRAME);
    await browser.type("word");
    expect(await both()).toEqual(["word", "word"]);
  }
});

test("the page can be moved while something is composed over marks", async () => {
  await start(`some **bold** words\n${"line **b**\n".repeat(400)}`);
  await browser.key("alt+right");
  for (let i = 0; i < 9; i++) await browser.key("shift+right");
  await browser.cdp("Input.imeSetComposition", { text: "´", selectionStart: 1, selectionEnd: 1 });
  for (const top of [6000, 0, 3000, 0]) {
    await browser.value(`document.querySelector("#note").scrollTop = ${top}`);
    for (let frame = 0; frame < 3; frame++) await browser.value(FRAME);
  }
  await browser.cdp("Input.insertText", { text: "é" });
  await browser.value(FRAME);
  const [page, core] = await both();
  expect(page).toBe(core);
  expect(core.split("\n")[0]).toBe("someé words");
  expect(browser.errors).toEqual([]);
});

test("a composition over some lines that is cancelled leaves nothing in the ones around", async () => {
  await start("```\none a\ntwo b\n> \nc");
  for (const key of ["down", "down", "cmd+right", "left", "shift+up"]) await browser.key(key);
  await browser.compose(["´", ""]);
  await browser.type("x");
  expect(await browser.value('document.querySelectorAll("#note br").length')).toBe(0);
});

test("what is composed over a selection leaves nothing in memory", async () => {
  await start("one\n".repeat(1000));
  const nodes = async () => {
    await browser.cdp("HeapProfiler.collectGarbage");
    return (await browser.cdp("Memory.getDOMCounters")).nodes;
  };
  const before = await nodes();
  for (let i = 0; i < 20; i++) {
    await browser.key("shift+left");
    await browser.key("shift+left");
    await browser.compose(["´", "é"]);
  }
  expect(await nodes() - before).toBeLessThan(300);
});

test("the marks can be always seen, and nothing is lost when that changes", async () => {
  const text = "# a **b**\n- [x] c\n---\nd";
  await start(`${text}\nñ`);
  await browser.key("cmd+down");
  await browser.type("x");
  await browser.key("shift+left");
  const hidden = await seen();
  expect(hidden).toBe("a b\n c\n\nd\nñx");
  const at = (await note()).at;
  const selected = () => browser.value("[getSelection().toString(), document.activeElement.id]");
  await browser.value("editor.marks = true");
  expect(await seen()).toBe(`${text}\nñx`);
  expect([(await note()).at, await selected()]).toEqual([at, ["x", "note"]]);
  await browser.value('document.querySelector("#note").blur()');
  expect(await seen()).toBe(`${text}\nñx`);
  await browser.value('document.querySelector("#note").focus()');
  await browser.compose(["´", "é"]);
  expect(await seen()).toBe(`${text}\nñé`);
  await browser.value("editor.marks = false");
  expect(await seen()).toBe("a b\n c\n\nd\nñé");
  await browser.key("cmd+z");
  await browser.key("cmd+z");
  expect(await both()).toEqual([`${text}\nñ`, `${text}\nñ`]);
});

test("a program gives the core as a module, says how it is seen and puts a text", async () => {
  await browser.value(`WebAssembly.compileStreaming(fetch("/dist/rubric.wasm")).then((core) => start("", { core, marks: true, onChange: () => { window.changes = (window.changes ?? 0) + 1; } }))`);
  await browser.type("ñ [[wh");
  const changes = await browser.value("changes");
  await browser.value('editor.replace(3, 7, "[[what]]")');
  expect(await browser.value("changes")).toBe(changes + 1);
  expect(await both()).toEqual(["ñ [[what]]", "ñ [[what]]"]);
  expect((await note()).at).toEqual([11, 11]);
  await browser.type(".");
  await browser.key("cmd+z");
  await browser.key("cmd+z");
  expect(await note()).toEqual({ text: "ñ [[wh", at: [7, 7] });
});

test("the cursor stays in the screen when what scrolls is around the note", async () => {
  const sheet = (rules) => browser.value(`document.querySelector("#note").insertAdjacentHTML("beforebegin", "<style id=around>#note { height: auto; overflow: visible } ${rules}</style>")`);
  const height = () => browser.value("(() => { const range = getSelection().getRangeAt(0); const { top, bottom } = range.getClientRects()[0] ?? range.startContainer.getBoundingClientRect(); return [top, innerHeight - bottom]; })()");
  for (const [rules, header] of [["", 0], ["html { scroll-padding-top: 50px; scroll-behavior: smooth } #note { margin-top: 90px }", 50], ["html, body { height: 100% } body { overflow: auto }", 0]]) {
    await start("some words\n".repeat(400));
    await sheet(rules);
    await browser.value(FRAME);
    for (const keys of [["cmd+a", "right"], ["enter", "enter", "enter"], ["cmd+a", "left"], ["cmd+a", "right"]]) {
      for (const key of keys) await browser.key(key);
      for (let frame = 0; frame < 5; frame++) await browser.value(FRAME);
      const [above, below] = await height();
      expect({ rules, keys, above, below, isSeen: above >= header - 1 && below >= -1 }).toMatchObject({ isSeen: true });
    }
    await browser.value('document.querySelector("#around").remove()');
  }
});

const pressAt = async (at) => {
  for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, at);
  await browser.value(FRAME);
};
const keys = async (...names) => {
  for (const name of names) {
    await browser.key(name);
    await browser.value(FRAME);
  }
};
/** The left, the top, the width and the height of each cell, by rows. */
const cells = () => browser.value('[...document.querySelectorAll("#note .rubric-row")].map((row) => [...row.querySelectorAll(".rubric-box")].map((box) => { const { left, top, width, height } = box.getBoundingClientRect(); return [left, top, width, height].map(Math.round); }))');
const middle = ([left, top, width, height]) => [left + width / 2, top + height / 2];
/** The text with "^" where the cursor is, also in the page. */
const withCursor = async () => {
  await browser.value(FRAME);
  const [page, core] = await both();
  expect(page).toBe(core);
  const [text, [anchor, head]] = await browser.value("[note.text, [note.anchor, note.head]]");
  expect(anchor).toBe(head);
  const bytes = Buffer.from(text);
  return `${bytes.subarray(0, head)}^${bytes.subarray(head)}`;
};
const EMPTY = "|     |     |\n| --- | --- |\n|     |     |";

test("a table has its columns in line, and is seen with its cells also where the cursor is", async () => {
  await start("x\n| one | two |\n|--|:-:|\n| **a longer one** | |\n|a|b\n||\n\ny");
  const before = await cells();
  expect(before.map((row) => row.length)).toEqual([2, 2, 2, 2]);
  for (const row of before) {
    expect(row.map(([left, , width]) => [left, width])).toEqual(before[0].map(([left, , width]) => [left, width]));
    for (const [, , width, height] of row) expect(width > 40 && height > 20).toBe(true);
  }
  expect(await seen()).toContain("onetwo\n\na longer one\nab\n\n\ny");
  await pressAt(await place("two", 1));
  expect((await note()).at).toEqual([11, 11]);
  expect(await cells()).toEqual(before);
  await pressAt(await place("longer", 1));
  expect((await browser.value('document.querySelectorAll("#note .rubric-row")[1].innerText')).trim()).toBe("**a longer one**");
  expect(browser.errors).toEqual([]);
});

test("a new table starts in its first cell, and is written with the keys", async () => {
  await browser.value('editor.format("table")');
  expect(await withCursor()).toBe("| ^    |     |\n| --- | --- |\n|     |     |\n");
  const boxes = (await cells()).flat();
  expect(boxes).toHaveLength(4);
  for (const [, , width, height] of boxes) expect(width > 40 && height > 20).toBe(true);
  await browser.type("hola");
  await keys("tab");
  await browser.type("hola");
  expect(await withCursor()).toBe("| hola | hola^ |\n| ---- | ---- |\n|      |      |\n");
  await keys("tab");
  await browser.type("a | b");
  expect(await withCursor()).toBe("| hola   | hola |\n| ------ | ---- |\n| a \\| b^ |      |\n");
  await keys("tab", "tab");
  await browser.type("日本 👩‍👩‍👧");
  expect(await withCursor()).toBe("| hola    | hola |\n| ------- | ---- |\n| a \\| b  |      |\n| 日本 👩‍👩‍👧^ |      |\n");
  await keys("shift+tab", "shift+tab", "shift+tab");
  expect(await withCursor()).toStartWith("| hola    | hola^ |");
  await keys("enter");
  await browser.type("x");
  expect(await withCursor()).toContain("| a \\| b  | x^    |");
  expect(browser.errors).toEqual([]);
});

test("a blank after the words of a cell is seen while it is written", async () => {
  await start(EMPTY);
  await pressAt(middle((await cells())[1][1]));
  await browser.type("a ");
  const left = () => browser.value('getSelection().getRangeAt(0).getClientRects()[0].left');
  await browser.value(FRAME);
  const wide = await left();
  expect(await withCursor()).toBe("|     |     |\n| --- | --- |\n|     | a ^  |");
  await browser.key("backspace");
  await browser.value(FRAME);
  expect(wide - await left()).toBeGreaterThan(2);
  await browser.type(" b");
  expect(await withCursor()).toBe("|     |     |\n| --- | --- |\n|     | a b^ |");
});

test("each step in a table is undone at once", async () => {
  await start(`${EMPTY}\n`);
  await pressAt(middle((await cells())[0][0]));
  await browser.type("one two");
  await keys("tab");
  await browser.type("x");
  await keys("backspace");
  const steps = [];
  for (let i = 0; i < 5; i++) {
    await keys("cmd+z");
    steps.push((await withCursor()).split("\n")[0]);
  }
  expect(steps).toEqual(["| one two | x^   |", "| one two | ^    |", "| one^ |     |", "| ^    |     |", "| ^    |     |"]);
  await keys("cmd+shift+z", "cmd+shift+z");
  expect((await withCursor()).split("\n")[0]).toBe("| one two^ |     |");
  expect(browser.errors).toEqual([]);
});

test("the arrows go from cell to cell, and leave the table by its edges", async () => {
  const text = "above\n| a | bc |\n| - | - |\n| d | |\n\nbelow";
  for (const [from, names, at] of [
    [0, ["down"], "| ^a"],
    [8, ["down"], "| ^d"],
    [8, ["down", "down"], "| d | |\n^\n"],
    [8, ["up"], "a^bove"],
    [9, ["right", "right", "right", "right"], "| ^d"],
    [12, ["down"], "| d | ^|"],
    [12, ["down", "up"], "| a | ^bc"],
    [28, ["left"], "bc^ |"],
    [28, ["right", "right", "right"], "| d | |\n^\n"],
    [35, ["up"], "| ^d"],
    [8, ["left"], "above^\n"],
    [12, ["end"], "bc^ |"],
    [14, ["home"], "| ^bc"],
  ]) {
    await start(text);
    await browser.value(`editor.select(${from}, ${from})`);
    await browser.value(FRAME);
    await keys(...names);
    expect({ from, names, at: (await withCursor()).includes(at) ? at : await withCursor() }).toEqual({ from, names, at });
    expect(await browser.value("note.text")).toBe(text);
  }
  await start("| a |\n| - |");
  await browser.value("editor.select(2, 2)");
  await keys("down");
  expect(await withCursor()).toBe("| a |\n| - |\n^");
  await browser.type("b");
  expect(await withCursor()).toBe("| a |\n| - |\n\nb^");
  await start("| a |\n| - |");
  await browser.value("editor.select(2, 2)");
  await keys("up");
  expect(await withCursor()).toBe("^\n| a |\n| - |");
  expect(browser.errors).toEqual([]);
});

test("up and down go by the lines of a cell that folds", async () => {
  await start(`| a | b |\n| - | - |\n| ${"many words ".repeat(30)}| c |\n| d | e |`);
  await browser.value("editor.select(3, 3)"); // at the start of a line that folds, the end of the one above is the same place
  await browser.value(FRAME);
  const lines = [];
  for (let i = 0; i < 4; i++) {
    await keys("down");
    lines.push(await browser.value("[note.placeOf(note.head).line, Math.round(getSelection().getRangeAt(0).getBoundingClientRect().top)]"));
  }
  expect(lines[0][0]).toBe(2);
  expect(lines[1][0]).toBe(2);
  expect(lines[1][1]).toBeGreaterThan(lines[0][1]);
  while ((await browser.value("note.placeOf(note.head).line")) === 2) await keys("down");
  expect(await withCursor()).toEndWith("| d^ | e |");
});

test("what is pasted, composed or styled stays in its cell", async () => {
  await start(EMPTY);
  await pressAt(middle((await cells())[0][1]));
  await browser.compose(["に", "日本"]);
  expect(await withCursor()).toBe("|     | 日本^ |\n| --- | ---- |\n|     |      |");
  await browser.type("c");
  await keys("tab");
  await browser.compose(["´", "é"]);
  expect(await withCursor()).toBe("|     | 日本c |\n| --- | ----- |\n| é^   |       |");
  await keys("tab");
  await browser.value('navigator.clipboard.writeText("a|b\\nc")');
  await browser.key("cmd+v");
  expect(await withCursor()).toBe("|     | 日本c  |\n| --- | ------ |\n| é   | a\\|b c^ |");
  await keys("shift+left");
  await browser.value('editor.format("bold")');
  expect((await both())[0]).toContain("| a\\|b **c** |");
  await keys("cmd+z", "cmd+z");
  expect((await both())[0]).toBe("|     | 日本c |\n| --- | ----- |\n| é   |       |");
  expect(browser.errors).toEqual([]);
});

test("the buttons of a table are seen only near it, and add and remove a row and a column", async () => {
  await start("| a | b |\n| --- | --- |\n| c | d |\n\nend");
  const isSeen = () => browser.value('document.querySelector(".rubric-tools:popover-open") !== null');
  const press = async (says) => pressAt(await browser.value(`(() => { const { x, y, width, height } = document.querySelector('.rubric-tools [title="${says}"]').getBoundingClientRect(); return [x + width / 2, y + height / 2]; })()`));
  const move = async (at) => browser.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1] });
  await move([500, 500]);
  expect(await isSeen()).toBe(false);
  const over = await cells();
  await move(middle(over[1][0]));
  expect(await isSeen()).toBe(true);
  await press("Add a row below this one");
  expect(await withCursor()).toBe("| a   | b   |\n| --- | --- |\n| c   | d   |\n| ^    |     |\n\nend");
  await press("Remove this row");
  expect(await withCursor()).toBe("| a   | b   |\n| --- | --- |\n| ^c   | d   |\n\nend");
  await press("Add a column after this one");
  expect(await withCursor()).toBe("| a   |     | b   |\n| --- | --- | --- |\n| c   | ^    | d   |\n\nend");
  await browser.type("x");
  expect(await isSeen()).toBe(false);
  await move(middle((await cells())[1][2]));
  await press("Remove this column");
  expect(await withCursor()).toBe("| a   |     |\n| --- | --- |\n| c   | ^x   |\n\nend");
  await keys("cmd+z", "cmd+z", "cmd+z");
  expect((await both())[0]).toBe("| a   | b   |\n| --- | --- |\n| c   | d   |\n\nend");
  await move([500, 500]);
  expect(await isSeen()).toBe(false);
  expect(browser.errors).toEqual([]);
});

test("a cell that a row lacks is written when it is pressed", async () => {
  await start("| a | b |\n|---|---|\n| c |\n\nend");
  await pressAt(middle((await cells())[1][1]));
  expect(await withCursor()).toBe("| a   | b   |\n| --- | --- |\n| c   | ^    |\n\nend");
  await browser.type("x");
  await keys("cmd+z", "cmd+z");
  expect((await both())[0]).toBe("| a | b |\n|---|---|\n| c |\n\nend");
  await pressAt(middle((await cells())[1][0]));
  expect(await withCursor()).toContain("\n| c^ |\n");
  expect(browser.errors).toEqual([]);
});

test("down over a cell that is missing goes to the last one of the row", async () => {
  await start("|a|b|c|\n|-|-|-|\n|d|e|\n|f|g|h|");
  await browser.value("editor.select(5, 5)");
  await browser.value(FRAME);
  await keys("down");
  expect(await withCursor()).toMatch(/^\|d\|\^?e\^?\|$/m);
  expect(await withCursor()).toMatch(/\^/);
  expect(browser.errors).toEqual([]);
});

test("a table that does not fit scrolls in its place, all its rows at once, and goes with the cursor", async () => {
  const row = (word) => `|${` ${word} |`.repeat(12)}`;
  await start([row("alongword"), row("---"), row("some"), row("other"), "", "end"].join("\n"));
  const lefts = () => browser.value('[...document.querySelectorAll(".rubric-row")].map((one) => one.scrollLeft)');
  const isIn = () => browser.value('(() => { const { width } = document.querySelector(".rubric-row").getBoundingClientRect(); const root = document.querySelector("#note"); return width <= root.clientWidth && root.scrollWidth <= root.clientWidth; })()');
  expect(await isIn()).toBe(true);
  expect(await browser.value('new Set([...document.querySelectorAll(".rubric-row")].map((one) => one.offsetHeight)).size')).toBeLessThanOrEqual(2);
  expect(await browser.value('document.querySelector(".rubric-row").offsetHeight')).toBeLessThan(50);
  expect(await lefts()).toEqual([0, 0, 0]);
  await browser.value(`document.querySelectorAll(".rubric-row")[1].scrollLeft = 90, ${FRAME}`);
  expect(await lefts()).toEqual([90, 90, 90]);
  await browser.value(`editor.select(note.text.indexOf("some") + 4, note.text.indexOf("some") + 4)`);
  await browser.value(FRAME);
  await browser.type("x");
  await browser.value(FRAME);
  const [left, ...others] = await lefts();
  expect(others).toEqual([left, left]);
  for (let i = 0; i < 11; i++) await browser.key("Tab");
  await browser.type("y");
  await browser.value(FRAME);
  expect((await lefts())[0]).toBeGreaterThan(200);
  expect(new Set(await lefts()).size).toBe(1);
  const sides = await browser.value('(() => { const row = document.querySelectorAll(".rubric-row")[1].getBoundingClientRect(); const { left, right } = getSelection().getRangeAt(0).getBoundingClientRect(); return [left - row.left, row.right - right]; })()');
  expect(Math.min(...sides)).toBeGreaterThan(0);
  expect(await isIn()).toBe(true);
  expect(browser.errors).toEqual([]);
});

test("a table is seen as it is written while all the marks are", async () => {
  await start("| a | b |\n|---|---|\n| c | |");
  await browser.value("editor.marks = true");
  expect(await seen()).toBe("| a | b |\n|---|---|\n| c | |");
  await browser.value("editor.select(3, 3)");
  await browser.type("|");
  expect((await both())[0]).toBe("| a| | b |\n|---|---|\n| c | |");
  await keys("cmd+z");
  await browser.value("editor.marks = false");
  expect((await cells()).map((row) => row.length)).toEqual([2, 2]);
  expect(browser.errors).toEqual([]);
});

test("a table that is written by hand is one when its rule is", async () => {
  await browser.type("| a | b |");
  await keys("enter");
  await browser.type("| --- | --- |");
  expect(await withCursor()).toBe("| a | b |\n| --- | --- |^");
  await keys("enter");
  await browser.type("c");
  expect(await withCursor()).toBe("| a   | b   |\n| --- | --- |\n| c^   |     |");
  expect(browser.errors).toEqual([]);
});

const SIZES = await Bun.file(join(import.meta.dir, "previews/sizes.json")).json();
/** The page gives a picture of the tests for each address, and its size if `isKnown`. */
const startPictures = (text, isKnown = true) => browser.value(`start(${JSON.stringify(text)}, { picture(address) {
  const its = ${JSON.stringify(SIZES.pictures)}.find(({ file }) => address === file);
  const src = "/tests/previews/" + address;
  return address === "no" ? null : ${isKnown} && its ? { src, width: its.is[0], height: its.is[1] } : src;
} }).then(() => ${FRAME})`);
const ARRIVED = 'Promise.all([...document.querySelectorAll("#note img")].map((img) => img.complete || new Promise((done) => { img.addEventListener("load", done); img.addEventListener("error", done); })))';
const boxes = () => browser.value('[...document.querySelectorAll("#note img")].map((img) => [img.offsetWidth, img.offsetHeight])');

test("a picture is seen with its size before it arrives, and never bigger than it is", async () => {
  const pictures = SIZES.pictures.filter(({ refused }) => !refused);
  const text = "x\n" + pictures.map(({ file }) => `![${file}](${file})`).join("\n");
  await startPictures(text);
  await browser.value('document.querySelector("#note").style.width = "680px"');
  const wanted = pictures.map(({ note: size }) => size);
  for (const [i, box] of (await boxes()).entries()) for (const side of [0, 1]) expect(Math.abs(box[side] - wanted[i][side])).toBeLessThanOrEqual(1);
  expect(await boxes()).toHaveLength(pictures.length);
  const before = await boxes();
  await browser.value(ARRIVED);
  expect(await boxes()).toEqual(before);
  expect((await both())[0]).toBe(text);
});

test("a picture is seen as it is written where the cursor is", async () => {
  const text = "x\n![a dot](1-1.png)\na ![](16-9.png)![two](9-16.png) b\n![no](no) ![](no)\n![lost](lost.png)";
  await startPictures(text, false);
  await browser.value(ARRIVED);
  await browser.value(FRAME);
  expect(await browser.value('[...document.querySelectorAll("#note img")].map((img) => [img.alt, img.src.split("/").at(-1)])')).toEqual([["a dot", "1-1.png"], ["", "16-9.png"], ["two", "9-16.png"]]);
  expect(await seen()).toBe("x\n\na  b\nno ![](no)\nlost");
  expect(await both()).toEqual([text, text]);
  await browser.key("down");
  await browser.value(FRAME);
  expect(await seen()).toBe("x\n![a dot](1-1.png)\na  b\nno ![](no)\nlost");
  await browser.key("cmd+right");
  await browser.key("left");
  await browser.key("left");
  await browser.type("s");
  expect((await both())[0]).toBe(text.replace("1-1.png", "1-1.pnsg"));
});

const LINKS = { name: "links", address: "/links", complete: [{ starts: "[[", ends: "]]", route: "GET /find?q=" }, { starts: "@", route: "GET /names?q=" }] };
/** A page where each question waits in `asked` until the test answers it. The browser waits less than a person does. */
const startOptions = (text) => browser.value(`start(${JSON.stringify(text)}, { request: (method, path, body) => new Promise((answer, fail) => asked.push({ said: [method, path, body], answer, fail })) }).then(() => {
  window.asked = [];
  const { setTimeout: wait } = window;
  window.limit = 100;
  window.isFast ||= Boolean(window.setTimeout = (does, time) => wait(does, time === 5000 ? window.limit : time));
  editor.addPlugin(${JSON.stringify(LINKS)});
})`);
const answer = async (i, value) => {
  await browser.value(`asked[${i}].answer(${typeof value === "string" ? value : JSON.stringify(value)})`);
  await browser.value(FRAME);
};
const asked = () => browser.value("asked.map(({ said }) => said.join(' '))");
/** The options that are seen, with "> " before the chosen one. */
const options = () => browser.value(`[...document.querySelectorAll(".rubric-options:popover-open > div")].map((one) => (one.ariaSelected === "true" ? "> " : "") + [...one.children].map((part) => part.textContent).join(", "))`);

test("a link is completed with what a plugin answers", async () => {
  await startOptions("a  b");
  await browser.key("right");
  await browser.key("right");
  await browser.type("[[tw o");
  expect(await asked()).toEqual(["", "t", "tw", "tw%20", "tw%20o"].map((words) => `GET /links/find?q=${words} `));
  expect(await options()).toEqual([]);
  await answer(4, [{ title: "Two <b>", text: "in one", insert: "two" }, { title: "Three" }, { title: "Four" }]);
  expect(await options()).toEqual(["> Two <b>, in one", "Three", "Four"]);
  for (const key of ["down", "down", "down", "up", "up"]) await browser.key(key);
  expect(await options()).toEqual(["Two <b>, in one", "> Three", "Four"]);
  expect((await note()).at).toEqual([8, 8]);
  await browser.key("enter");
  expect(await options()).toEqual([]);
  expect(await both()).toEqual(["a [[Three]] b", "a [[Three]] b"]);
  expect((await note()).at).toEqual([11, 11]);
  await browser.key("cmd+z");
  expect((await note()).text).toBe("a [[tw o]] b");
  expect(await browser.errors).toEqual([]);
});

test("an option that is chosen can ask its plugin to do something", async () => {
  await startOptions("");
  await browser.type("[[a");
  await answer(1, [{ title: "Ann" }, { title: "Ana", post: "/links/make?of=ana" }]);
  expect((await asked()).length).toBe(2);
  await browser.key("down");
  await browser.key("enter");
  expect([(await note()).text, (await asked()).slice(2)]).toEqual(["[[Ana]]", ["POST /links/make?of=ana "]]);
  await browser.value('asked[2].fail(new Error("no"))');
  await browser.type(" [[b");
  await answer(4, [{ title: "b", post: 7 }]);
  expect([await options(), await browser.errors]).toEqual([[], []]);
});

test("a link closes itself, and its end is gone over and erased", async () => {
  await startOptions("");
  await browser.type("a [[");
  expect(await note()).toEqual({ text: "a [[]]", at: [4, 4] });
  await browser.key("backspace");
  expect(await note()).toEqual({ text: "a ", at: [2, 2] });
  await browser.type("[[b]] c");
  expect(await both()).toEqual(["a [[b]] c", "a [[b]] c"]);
  await browser.key("cmd+a");
  await browser.type("`x` [[");
  await browser.key("cmd+z");
  expect((await note()).text).toBe("`x`");
  await startOptions("```\n");
  await browser.key("cmd+down");
  await browser.type("[[a");
  expect((await note()).text).toBe("```\n[[a");
  expect(await asked()).toEqual([]);
  expect(await browser.errors).toEqual([]);
});

test("a line of help is below the list, and an answer can only say something", async () => {
  await startOptions("");
  await browser.type("[[a");
  await answer(1, { options: [{ title: "Ann", text: "People" }, { title: "Ana" }], help: "# for a part" });
  expect(await options()).toEqual(["> Ann, People", "Ana"]);
  const help = () => browser.value('document.querySelector(".rubric-options:popover-open > p")?.textContent ?? ""');
  expect(await help()).toBe("# for a part");
  await browser.key("up");
  expect(await options()).toEqual(["Ann, People", "> Ana"]);
  await browser.type("|b");
  await answer(3, { title: "Text shown", text: "Ann" });
  expect([await options(), await help()]).toEqual([["Text shown, Ann"], ""]);
  await browser.key("enter");
  expect([await options(), await note()]).toEqual([[], { text: "[[a|b]]", at: [7, 7] }]);
  await browser.key("left");
  await browser.key("left");
  await browser.type("c");
  await answer(4, { title: "Text shown" });
  await browser.key("escape");
  expect([await options(), (await note()).text]).toEqual([[], "[[a|bc]]"]);
  expect(await browser.errors).toEqual([]);
});

test("the list is chosen with the mouse, and with a name that has no end", async () => {
  await startOptions("");
  await browser.type("hi @an");
  await answer(2, [{ title: "Ann", insert: "ann" }, { title: "Andy", insert: "andy" }]);
  const at = await browser.value('(({ left, top }) => [left + 5, top + 5])(document.querySelector(".rubric-options > :last-child").getBoundingClientRect())');
  await mouse("mousePressed", at);
  await mouse("mouseReleased", at);
  await browser.value(FRAME);
  expect((await note()).text).toBe("hi @andy");
  expect(await options()).toEqual([]);
  expect(await browser.value('document.activeElement.id')).toBe("note");
  await browser.type(" @");
  expect((await asked()).at(-1)).toBe("GET /links/names?q= ");
});

test("a list that is not there leaves the keys to the note", async () => {
  await startOptions("");
  await browser.type("[[a");
  await browser.key("enter");
  expect((await note()).text).toBe("[[a\n]]");
  await answer(1, [{ title: "late" }]);
  expect(await options()).toEqual([]);
  await browser.type("[[b");
  await answer(3, [{ title: "b" }]);
  await browser.key("escape");
  expect(await options()).toEqual([]);
  await browser.type("c");
  expect(await asked()).toHaveLength(4);
  await browser.key("enter");
  expect((await note()).text).toBe("[[a\n[[bc\n]]");
  // To go by a question does not start it.
  await browser.key("up");
  await browser.value(FRAME);
  expect(await asked()).toHaveLength(4);
});

test("an answer that is late, wrong or never comes changes nothing", async () => {
  await startOptions("");
  await browser.type("[[ab");
  await answer(2, [{ title: "ab" }]);
  await answer(1, [{ title: "a" }]);
  expect(await options()).toEqual(["> ab"]);
  const wrong = ["null", "undefined", "7", "'[]'", "{}", "[null]", "[{}]", "[{ title: 7 }]", "[{ title: '' }]", "[{ title: 'a', insert: null }]", "[{ title: 'a\\nb' }]", "[{ title: 'a'.repeat(2e6) }]", "(() => { const all = []; all[0] = all; return all; })()"];
  for (const [i, one] of wrong.entries()) {
    await browser.type("c");
    await answer(3 + i, one);
    expect(await options()).toEqual([]);
  }
  await browser.type("d");
  await browser.value("asked.at(-1).fail(new Error('no'))");
  await browser.value(FRAME);
  expect(await options()).toEqual([]);
  await browser.type("e");
  await browser.value("new Promise((done) => setTimeout(done, 200))");
  await answer((await asked()).length - 1, [{ title: "too late" }]);
  expect(await options()).toEqual([]);
  // What would close the link is not written.
  await browser.type("f");
  await answer((await asked()).length - 1, [{ title: "x]]y" }]);
  await browser.key("enter");
  expect((await note()).text).toBe(`[[ab${"c".repeat(wrong.length)}def]]`);
  expect(await browser.errors).toEqual([]);
});

test("a core that breaks keeps the plugins, and a bad manifest is told", async () => {
  await startOptions("");
  await browser.type("[[a");
  await browser.value("breakNext()");
  await browser.type("b");
  browser.errors.length = 0;
  await browser.type("c");
  await answer((await asked()).length - 1, [{ title: "abc" }]);
  await browser.key("tab");
  expect((await note()).text).toBe("[[abc]]");
  const why = (manifest) => browser.value(`(() => { try { editor.addPlugin(${manifest}); return ""; } catch (error) { return error.message; } })()`);
  expect(await why('{ name: "x", address: "/x", complete: [{ starts: "@", route: "POST /a" }] }')).toBe("The plugin x cannot be added: a route is not as GET /find?q=");
  for (const one of ["null", "{}", '{ name: "x" }', '{ name: 7, address: "/x" }', '{ name: "x", address: "/x", complete: 7 }']) expect(await why(one)).not.toBe("");
});

test("a list goes away when something is composed or another question starts", async () => {
  await startOptions("");
  await browser.type("[[a");
  await answer(1, [{ title: "note-a" }]);
  expect(await options()).toEqual(["> note-a"]);
  await browser.type("bc");
  expect(await options()).toEqual([]);
  await browser.key("enter");
  expect(await both()).toEqual(["[[abc\n]]", "[[abc\n]]"]);
  await startOptions("");
  await browser.type("[[");
  await answer(0, [{ title: "a" }]);
  await browser.cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  expect(await options()).toEqual([]);
  await browser.value('document.querySelector(".rubric-options > div").click()');
  await browser.cdp("Input.insertText", { text: "你" });
  await browser.value(FRAME);
  expect(await both()).toEqual(["[[你]]", "[[你]]"]);
  expect(await browser.errors).toEqual([]);
});

test("what is composed is not asked until it ends, and the list goes away with the note", async () => {
  await startOptions("");
  await browser.type("[[");
  await browser.cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  expect(await asked()).toHaveLength(1);
  await browser.cdp("Input.insertText", { text: "你" });
  await browser.value(FRAME);
  expect((await asked()).at(-1)).toBe("GET /links/find?q=%E4%BD%A0 ");
  await answer(1, [{ title: "你好" }]);
  expect(await options()).toEqual(["> 你好"]);
  await browser.value("editor.close()");
  expect(await browser.value('document.querySelectorAll(".rubric-options").length')).toBe(0);
});

/** A field as the one of a message: it grows from one line to four, and Enter sends. */
const startMessage = (options = "") => browser.value(`(window.sent = [], start("", { hint: "Write a message", onEnter: () => {
  if (!note.text) return false;
  sent.push(note.text);
  editor.open("");
  return true;
}, ${options} }).then(() => { document.querySelector("#note").style.cssText = "height: auto; max-height: 108px; padding: 0; line-height: 27px; width: 300px"; return ${FRAME}; }))`);
const height = () => browser.value('document.querySelector("#note").offsetHeight');

test("a field grows from one line up to a limit, and the cursor stays seen", async () => {
  await startMessage();
  expect(await height()).toBe(27);
  await browser.type("one");
  expect(await height()).toBe(27);
  await browser.type("\ntwo");
  expect(await height()).toBe(54);
  await browser.type("\n3\n4\n5\n6");
  await browser.value(FRAME);
  expect(await height()).toBe(108);
  const [top, bottom, low, high] = await browser.value('(() => { const box = document.querySelector("#note").getBoundingClientRect(); const cursor = getSelection().getRangeAt(0).getClientRects()[0]; return [box.top, box.bottom, cursor.top, cursor.bottom]; })()');
  expect(low).toBeGreaterThanOrEqual(top);
  expect(high).toBeLessThanOrEqual(bottom);
  await browser.key("cmd+a");
  await browser.key("backspace");
  expect(await height()).toBe(27);
});

test("the program can take Enter, and what was sent does not come back", async () => {
  await startMessage('request: async () => [{ title: "Ann" }]');
  await browser.key("enter");
  expect((await note()).text).toBe("\n");
  await browser.key("backspace");
  await browser.type("- a\nb");
  await browser.key("enter");
  expect(await browser.value("sent")).toEqual(["- a\nb"]);
  expect(await both()).toEqual(["", ""]);
  await browser.key("cmd+z");
  await browser.type("c");
  expect(await both()).toEqual(["c", "c"]);
  // Enter is not of the program while something is composed.
  await browser.cdp("Input.imeSetComposition", { text: "n", selectionStart: 1, selectionEnd: 1 });
  await browser.key("enter");
  expect(await browser.value("[sent.length, document.querySelector('#note').textContent]")).toEqual([1, "cn"]);
  await browser.cdp("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  await browser.value(FRAME);
  expect(await both()).toEqual(["c", "c"]);
  // What ends a composition is not sent.
  await browser.compose(["に", "日"]);
  expect(await browser.value("sent.length")).toBe(1);
  await browser.key("enter");
  expect(await browser.value("sent")).toEqual(["- a\nb", "c日"]);
  // A list that is seen has the key before the program.
  await browser.value(`editor.addPlugin(${JSON.stringify(LINKS)})`);
  await browser.type("@a");
  await browser.value(FRAME);
  await browser.key("enter");
  expect(await both()).toEqual(["@Ann", "@Ann"]);
  await browser.key("enter");
  expect((await browser.value("sent")).at(-1)).toBe("@Ann");
  expect(await browser.errors).toEqual([]);
});

test("a hint is seen while there is no text", async () => {
  await startMessage();
  const hint = () => browser.value('getComputedStyle(document.querySelector("#note"), "::before").content');
  expect(await hint()).toBe('"Write a message"');
  await browser.cdp("Input.imeSetComposition", { text: "n", selectionStart: 1, selectionEnd: 1 });
  expect(await hint()).toBe("none");
  await browser.cdp("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  await browser.value(FRAME);
  expect(await hint()).toBe('"Write a message"');
  await browser.type("a");
  expect(await hint()).toBe("none");
  await browser.key("backspace");
  expect(await hint()).toBe('"Write a message"');
  await browser.type("\n");
  expect(await hint()).toBe("none");
  await browser.value('editor.open(""), editor.hint = "Other"');
  expect(await hint()).toBe('"Other"');
  expect(await both()).toEqual(["", ""]);
});

/** A note where each picture that is given waits in `given` until the test says what is written for it. */
const startGiven = (text) => browser.value(`(window.given = [], window.changes = 0, start(${JSON.stringify(text)}, { onChange: () => changes++, onPictures: (pictures) => new Promise((write, fail) => given.push({ names: pictures.map(({ name }) => name), write, fail })) }))`);
const paste = (files, text = "", html = "") => browser.value(`(() => {
  const clipboardData = new DataTransfer();
  for (const [name, type] of ${JSON.stringify(files)}) clipboardData.items.add(new File(["x"], name, { type }));
  if (${JSON.stringify(text)}) clipboardData.setData("text/plain", ${JSON.stringify(text)});
  if (${JSON.stringify(html)}) clipboardData.setData("text/html", ${JSON.stringify(html)});
  return document.querySelector("#note").dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
})()`);
const given = () => browser.value("given.map(({ names }) => names.join(' '))");
const say = (i, text) => browser.value(`(given[${i}].write(${JSON.stringify(text)}), new Promise((done) => setTimeout(done, 80)))`);

test("a picture that is pasted is written where it was, whatever is written before the program answers", async () => {
  await startGiven("one two");
  await browser.key("right");
  await browser.key("shift+right");
  expect(await paste([["a.png", "image/png"], ["b.txt", "text/plain"], ["c.svg", "image/svg+xml"]])).toBe(false);
  expect(await given()).toEqual(["a.png c.svg"]);
  // What was selected stays, since the program can answer nothing.
  expect(await note()).toEqual({ text: "one two", at: [2, 2] });
  await browser.type("X");
  await paste([["d.png", "image/png"]]);
  await browser.type("Y");
  await say(1, "![d]()");
  expect(await both()).toEqual(["onX![d]()Ye two", "onX![d]()Ye two"]);
  await browser.type("Z");
  await say(0, "![a]()");
  expect(await both()).toEqual(["on![a]()X![d]()YZe two", "on![a]()X![d]()YZe two"]);
  expect((await note()).at).toEqual([17, 17]);
  await browser.key("cmd+z");
  expect((await note()).text).toBe("onX![d]()YZe two");
  expect(await browser.errors).toEqual([]);
});

test("what is not kept writes nothing, nor what comes after the message was sent", async () => {
  await startGiven("ab");
  for (let i = 0; i < 4; i++) await paste([["a.png", "image/png"]]);
  await browser.value("given[0].fail(new Error('no room'))");
  await say(1, null);
  expect((await note()).text).toBe("ab");
  // What is composed is not touched until it ends.
  await browser.cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  await say(2, "P");
  expect(await browser.value('document.querySelector("#note").textContent')).toBe("niab");
  await browser.cdp("Input.insertText", { text: "你" });
  await browser.value("new Promise((done) => setTimeout(done, 80))");
  expect(await both()).toEqual(["P你ab", "P你ab"]);
  // The keys stay in another field.
  await browser.value('(window.other = document.body.appendChild(document.createElement("input"))).focus()');
  await browser.value('editor.open("new")');
  await say(3, "late");
  expect((await note()).text).toBe("new");
  await paste([["a.png", "image/png"]]);
  await say(4, "Q");
  expect((await note()).text).toBe("Qnew");
  expect(await browser.value("document.activeElement === other && (other.remove(), true)")).toBe(true);
  // A text that comes with a picture of it is the text.
  expect(await paste([["a.png", "image/png"]], "words", "<b>words</b>")).toBe(true);
  expect(await given()).toHaveLength(5);
  expect(await paste([["a.png", "image/png"]], "a.png")).toBe(false);
  await browser.value('start("ab")');
  expect(await paste([["a.png", "image/png"]])).toBe(true);
  browser.errors.length = 0;
});

test("a file that is dropped is written where it falls, and never opens", async () => {
  await startGiven("one two");
  const drop = async (path) => {
    const [x, y] = await browser.value('(() => { const place = document.createRange(); place.setStart(document.querySelector("#note > div > div").firstChild, 3); const { x, y } = place.getBoundingClientRect(); return [x, y + 5]; })()');
    const data = { items: [], files: [path], dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver", "drop"]) await browser.cdp("Input.dispatchDragEvent", { type, x, y, data });
  };
  await drop(join(import.meta.dir, "previews/dot.png"));
  expect(await given()).toEqual(["dot.png"]);
  await say(0, "![]()");
  expect(await both()).toEqual(["one![]() two", "one![]() two"]);
  await drop(import.meta.path);
  expect(await given()).toHaveLength(1);
  expect((await note()).text).toBe("one![]() two");
  // Over a selection it goes to its end.
  await browser.value('editor.open("one two")');
  await browser.key("cmd+a");
  await drop(join(import.meta.dir, "previews/dot.png"));
  expect(await note()).toEqual({ text: "one two", at: [7, 7] });
});

const CARDS = { name: "cards", address: "/cards", card: [{ starts: "[[", route: "GET /note?of=" }, { starts: "![[", route: "GET /note?of=" }, { starts: "https://", route: "GET /page?of=" }] };
/** A note where each card waits in `asked` until the test answers it. */
const startCards = async (text) => {
  await browser.value(`(window.limit = 5000, window.asked = [], start(${JSON.stringify(text)}, { picture: (address) => address.endsWith("no") ? null : "/tests/previews/" + address, drawn: (path) => Object.assign(document.createElement("section"), { innerHTML: path + "<button>open</button><p style='height: 300px'>", onclick: () => links.push("own") }), request: (method, path) => new Promise((answer, fail) => asked.push({ said: [method, path], answer, fail })) }).then(() => { document.activeElement.blur(); editor.addPlugin(${JSON.stringify(CARDS)}); }))`);
  await browser.value(FRAME);
};
/** Each card that is seen: its words, and what else it has. */
const cards = () => browser.value('[...document.querySelectorAll(".rubric-card")].map(({ shadowRoot }) => [...shadowRoot.querySelectorAll("[part=title], [part=text]")].map((part) => part.textContent).concat([...shadowRoot.querySelectorAll("img, [part=play]")].map((part) => part.part.value)).join(", "))');
const tops = () => browser.value('[...document.querySelectorAll("#note > div > div")].map((line) => line.getBoundingClientRect().top)');

test("a link that is alone in its line has a card below it", async () => {
  await startCards("[[a b]]\nand [[c]]\n  <https://x.org/é>  \n[[none]]\n[[bad]]\n![p](1-1.png)\n[x](https://y.org)\nend");
  expect(await asked()).toEqual(["GET /cards/note?of=a%20b", "GET /cards/page?of=https%3A%2F%2Fx.org%2F%C3%A9", "GET /cards/note?of=none", "GET /cards/note?of=bad", "GET /cards/page?of=https%3A%2F%2Fy.org"]);
  expect(await cards()).toEqual(["a b", "https://x.org/é", "none", "bad", "https://y.org"]);
  const before = await tops();
  await answer(0, { title: "A <b>\n note", text: "of words ".repeat(60), picture: "16-9.png" });
  await answer(1, { title: "X", text: 7, picture: "no", isVideo: true });
  await answer(3, { text: "no title" });
  await browser.value("asked[4].fail(new Error('no'))");
  await browser.value(FRAME);
  expect(await tops()).toEqual(before);
  await answer(2, null);
  expect(await cards()).toEqual(["A <b>\n note, " + "of words ".repeat(60) + ", picture", "X, play", "bad", "https://y.org"]);
  // The words of a card are not of the note, and the ones that are known are not asked again.
  expect((await both())[0]).toBe((await note()).text);
  await browser.value("editor.marks = true");
  expect(await cards()).toEqual([]);
  await browser.value("editor.marks = false");
  expect((await cards()).length).toBe(4);
  expect((await asked()).length).toBe(5);
  expect(await browser.errors).toEqual([]);
});

test("a picture that the program has not is the card or the picture that a plugin says", async () => {
  const text = "![a page](https://x.org/no)\na ![](https://x.org/2/no) b\n![gone](https://x.org/3/no)\n[a link](https://y.org) https://z.org\nend";
  await startCards(text);
  expect(await asked()).toEqual(["", "2%2F", "3%2F"].map((name) => `GET /cards/page?of=https%3A%2F%2Fx.org%2F${name}no`));
  expect(await cards()).toEqual(["a page", "https://x.org/2/no", "gone"]);
  expect(await seen()).toBe("\na  b\n\na link https://z.org\nend");
  const before = await tops();
  await answer(0, { title: "A page", text: "said" });
  expect(await tops()).toEqual(before);
  await answer(1, { title: "A photo", picture: "16-9.png", isPicture: true, width: 320, height: 180 });
  await answer(2, null);
  await browser.value(ARRIVED);
  await browser.value(FRAME);
  expect(await cards()).toEqual(["A page, said"]);
  expect(await boxes()).toEqual([[320, 180]]);
  expect(await seen()).toBe("\na  b\ngone\na link https://z.org\nend");
  const [x, y] = await browser.value('(() => { const { x, y } = document.querySelector(".rubric-card").getBoundingClientRect(); return [x + 20, y + 20]; })()');
  for (const type of ["mousePressed", "mouseReleased"]) await browser.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  expect(await browser.value("links")).toEqual(["https://x.org/no"]);
  // Where the cursor is, it is seen as it is written, and its card stays.
  await browser.value('document.querySelector("#note").focus()');
  await browser.key("cmd+up");
  await browser.value(FRAME);
  expect(await seen()).toBe("![a page](https://x.org/no)\na  b\ngone\na link https://z.org\nend");
  expect(await cards()).toEqual(["A page, said"]);
  expect(await both()).toEqual([text, text]);
  expect(await browser.errors).toEqual([]);
});

test("a note that is shown inside of another one is drawn by the program, as high as it is", async () => {
  const text = "a ![[b#no]] d\nend";
  await startCards(text);
  await answer(0, { title: "B", isDrawn: true });
  await browser.value(FRAME);
  expect(await asked()).toEqual(["GET /cards/note?of=b%23no"]);
  expect(await seen()).toBe("a  d\nend");
  expect(await browser.value('(({ shadowRoot, offsetHeight }) => [shadowRoot.querySelector("section").textContent, offsetHeight > 300])(document.querySelector(".rubric-card"))')).toEqual(["/cards/note?of=b%23noopen", true]);
  const [x, y] = await browser.value('(({ x, y }) => [x + 5, y + 5])(document.querySelector(".rubric-card").shadowRoot.querySelector("button").getBoundingClientRect())');
  for (const type of ["mousePressed", "mouseReleased"]) await browser.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  expect(await browser.value("links")).toEqual(["own"]);
  await browser.value('document.querySelector("#note").focus()');
  await browser.key("cmd+up");
  await browser.key("right");
  await browser.key("right");
  await browser.value(FRAME);
  expect(await seen()).toBe(text);
  await browser.key("down");
  await browser.key("x");
  expect((await both())[0]).toMatch(/^a !\[\[b#no\]\] d\n.*x/);
  await browser.value('document.querySelector(".rubric-card").shadowRoot.querySelector("p").style.height = "3000px"');
  for (const [key, line] of [["up", 0], ["down", 1]]) {
    await browser.key(key);
    await browser.value(FRAME);
    expect(await browser.value("editor.note.placeOf(editor.note.head).line")).toBe(line);
  }
  expect(await browser.errors).toEqual([]);
});

test("what the program has not gets no card in a table", async () => {
  await startCards("| a |\n|---|\n| ![[b no]] |\nend");
  expect([await asked(), await cards()]).toEqual([[], []]);
});

test("a card of a link after blanks opens it", async () => {
  await startCards("   [[a]]\nend");
  await answer(0, { title: "A" });
  const [x, y] = await browser.value('(() => { const { x, y } = document.querySelector(".rubric-card").getBoundingClientRect(); return [x + 20, y + 20]; })()');
  for (const type of ["mousePressed", "mouseReleased"]) await browser.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  expect(await browser.value("links")).toEqual(["a"]);
});

test("a card with a long text keeps only its start", async () => {
  await startCards("[[a]]\nend");
  await answer(0, { title: "😀".repeat(5000), text: "ñ".repeat(5000) });
  expect((await cards())[0]).toBe(`${"😀".repeat(300)}, ${"ñ".repeat(1000)}`);
});

test("a card stays while the cursor is in its link, and an address is not asked while it is written", async () => {
  await startCards("[[a]]\nb");
  await answer(0, { title: "A" });
  await browser.value('document.querySelector("#note").focus()');
  const before = await tops();
  await browser.key("right");
  expect(await tops()).toEqual(before);
  for (const key of ["down", "end"]) await browser.key(key);
  expect((await note()).at).toEqual([7, 7]);
  await browser.key("up");
  expect((await note()).at).toEqual([5, 5]);
  await browser.key("cmd+down");
  await browser.type("\n<https://x.org/ab>");
  expect((await asked()).length).toBe(1);
  await browser.key("up");
  await browser.value(FRAME);
  expect((await asked()).slice(1)).toEqual(["GET /cards/page?of=https%3A%2F%2Fx.org%2Fab"]);
  await answer(1, { title: "X" });
  // A press on it is one on its link, also with the cursor in it.
  const press = async (i) => {
    const [x, y] = await browser.value(`(() => { const { x, y } = document.querySelectorAll(".rubric-card")[${i}].getBoundingClientRect(); return [x + 20, y + 20]; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await browser.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  const { at } = await note();
  await press(1);
  await press(0);
  expect(await browser.value("links")).toEqual(["https://x.org/ab", "a"]);
  expect((await note()).at).toEqual(at);
});

test("a link among other words has its card while the mouse rests on it", async () => {
  const wait = (time) => browser.value(`new Promise((done) => setTimeout(done, ${time}))`);
  await startCards("see [[a]] and [[none]] or <https://x.org/v>, with words");
  expect(await asked()).toEqual([]);
  const move = async (words) => {
    const [x, y] = await browser.value(`(() => { for (const part of document.querySelector("#note > div > div").childNodes) if (part.textContent === "${words}") { const place = document.createRange(); place.selectNodeContents(part); const { x, y, width, height } = place.getBoundingClientRect(); return [x + Math.min(width / 2, 20), y + height / 2]; } })()`);
    await browser.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    return [x, y];
  };
  const peek = () => browser.value('document.querySelector(".rubric-peek:popover-open .rubric-card")?.shadowRoot.textContent ?? null');
  await move("a");
  await wait(100);
  await move("see ");
  await wait(350);
  expect(await asked()).toEqual([]);
  await move("a");
  await wait(350);
  expect(await asked()).toEqual(["GET /cards/note?of=a"]);
  expect(await peek()).toBe(null);
  await answer(0, { title: "A", text: "said" });
  expect(await peek()).toBe("Asaid");
  // The mouse can go to it, and a press on it is one on the link.
  const [x, y] = await browser.value('(() => { const { x, y } = document.querySelector(".rubric-peek").getBoundingClientRect(); return [x + 30, y + 30]; })()');
  await browser.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await wait(250);
  expect(await peek()).toBe("Asaid");
  for (const type of ["mousePressed", "mouseReleased"]) await browser.cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  expect(await browser.value("links")).toEqual(["a"]);
  expect(await peek()).toBe(null);
  // One with no card, or that is left before it arrives, shows nothing.
  await move("none");
  await wait(350);
  await answer(1, null);
  expect(await peek()).toBe(null);
  await move("https://x.org/v");
  await wait(350);
  await move(", with words");
  await wait(200);
  await answer(2, { title: "V" });
  expect(await peek()).toBe(null);
  await move("a");
  await wait(350);
  expect(await peek()).toBe("Asaid");
  await browser.value('document.querySelector("#note").focus()');
  await browser.key("right");
  expect(await peek()).toBe(null);
  expect((await asked()).length).toBe(3);
  await browser.value("editor.close()");
  expect(await browser.value('document.querySelectorAll(".rubric-peek").length')).toBe(0);
  expect(await browser.errors).toEqual([]);
});

test("a touch on a link shows its card, and a touch on the card opens it", async () => {
  await startCards("see [[a]] here");
  const tap = async (what) => {
    const [x, y] = await browser.value(`(() => { const { x, y, width, height } = ${what}.getBoundingClientRect(); return [x + Math.min(20, width / 2), y + Math.min(20, height / 2)]; })()`);
    await browser.cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await browser.cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await browser.value("new Promise((done) => setTimeout(done, 100))");
  };
  await tap('document.querySelector("#note .rubric-link:not(.rubric-hidden)")');
  expect(await asked()).toEqual(["GET /cards/note?of=a"]);
  await answer(0, { title: "A" });
  expect(await browser.value("links")).toEqual([]);
  // A mouse that is somewhere else does not close it.
  for (const x of [30, 32]) await browser.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: 30 });
  await browser.value("new Promise((done) => setTimeout(done, 250))");
  await tap('document.querySelector(".rubric-peek:popover-open")');
  expect(await browser.value("links")).toEqual(["a"]);
});

test("the styles of the program are the ones of the cards, the list and what is selected", async () => {
  await startCards("[[a]]\nsee [[b]] too");
  await answer(0, { title: "A" });
  await browser.value(`(() => { for (const [name, value] of Object.entries({ back: "rgb(1, 2, 3)", accent: "rgb(9, 9, 9)", radius: "3px", "card-height": "50px", "card-width": "200px", "time-press": "70ms", "time-peek": "80ms" })) editor.note && document.querySelector("#note").style.setProperty("--rubric-" + name, value); })()`);
  const look = (what, part, names) => browser.value(`(() => { const style = getComputedStyle(document.querySelector("${what}"), ${part}); return ${JSON.stringify(names)}.map((name) => style[name]); })()`);
  const card = ["200px", "50px", "3px", "rgb(1, 2, 3)", "0.07s"];
  const names = ["width", "height", "borderRadius", "backgroundColor", "transitionDuration"];
  expect(await look("#note .rubric-card", null, names)).toEqual(card);
  expect(await look("#note > div > div", '"::selection"', ["backgroundColor"])).toEqual(["color(srgb 0.0352941 0.0352941 0.0352941 / 0.3)"]);
  const [x, y] = await browser.value('(() => { const { x, y } = document.querySelectorAll("#note .rubric-link:not(.rubric-hidden)")[1].getBoundingClientRect(); return [x + 3, y + 8]; })()');
  await browser.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await browser.value("new Promise((done) => setTimeout(done, 350))");
  await answer(1, { title: "B" });
  await browser.value("new Promise((done) => setTimeout(done, 150))");
  expect(await look(".rubric-peek .rubric-card", null, names)).toEqual(card);
  expect((await look(".rubric-peek", null, ["transitionDuration"]))[0]).toContain("0.08s");
});

test("the plugin of the document works as it says", async () => {
  const text = await Bun.file(join(import.meta.dir, "../docs/plugins.md")).text();
  const [server, page] = [...text.matchAll(/```js\n([^]*?)```/g)].map(([, code]) => code);
  const { default: plugin } = await import(`data:text/javascript,${encodeURIComponent(server)}`);
  const manifest = page.match(/addPlugin\((.*)\);/)[1];
  await browser.value(`(window.limit = 5000, window.asked = [], start("[[tomatoes]]\\n[[lost]]\\n", { request: (method, path) => new Promise((answer, fail) => asked.push({ said: [method, path], answer, fail })) }).then(() => editor.addPlugin(${manifest})))`);
  const reply = async (i) => {
    const [, path] = (await asked())[i].split(" ");
    await answer(i, await (await plugin.fetch(new Request(`http://localhost${path}`))).json());
  };
  await browser.value("document.activeElement.blur()");
  await browser.value(FRAME);
  await reply(0);
  await reply(1);
  expect(await cards()).toEqual(["Tomatoes, How to grow them"]);
  expect(await browser.errors).toEqual([]);
  // The first manifest of the document is one that can be used.
  await browser.value(`editor.addPlugin(${text.match(/```json\n([^]*?)```/)[1]})`);
  await start("");
  await browser.value(`(window.asked = [], start("", { request: (method, path) => new Promise((answer, fail) => asked.push({ said: [method, path], answer, fail })) }).then(() => editor.addPlugin(${manifest})))`);
  await browser.type("[[any w");
  await reply((await asked()).length - 1);
  await browser.key("enter");
  expect((await note()).text).toBe("[[any-words]]");
});

test("every class that is put in a page has a name that no program uses", async () => {
  await browser.value(`start(${JSON.stringify("# a **b** *c* ~~d~~ `e`\n- [x] f [g](h)\n1. i\n> j\n```\nk\n```\n---\n|l|m|\n|-|-|\n|n|o|\n![p](1-1.png)![q](9-16.png)")}, { picture: (address) => ({ src: "/tests/previews/" + address, width: 9, height: 9 }) })`);
  await browser.value(FRAME);
  const names = await browser.value('[...new Set([...document.querySelectorAll("#note, #note *")].flatMap(({ classList }) => [...classList]))].sort()');
  expect(names.filter((name) => !name.startsWith("rubric"))).toEqual([]);
  for (const name of ["bar", "code", "done", "heading-1", "hidden", "link", "picture", "quote", "sized", "table"]) expect(names).toContain(`rubric-${name}`);
  await browser.value('document.querySelector("#note").blur()');
  await start("");
  await browser.value('document.querySelector("#note").blur()');
  expect(await browser.value('document.querySelector("#note").className')).toBe("rubric rubric-empty");
});

test("the browser does not check the letters of code nor of marks", async () => {
  await start("wrods\n```js\nwrods\n```\na `wrods` [wrods](adress) **wrods**");
  await browser.value('document.querySelector("#note").blur()');
  const checked = () => browser.value('[...document.querySelectorAll("#note > div > div")].map((line) => line.spellcheck ? [...line.childNodes].filter((part) => part.spellcheck !== false).map((part) => part.textContent).join("") : "")');
  expect(await checked()).toEqual(["wrods", "", "", "", "a  wrods wrods"]);
  // A line that is no more of code is checked again.
  await browser.value('document.querySelector("#note").focus()');
  await browser.value("editor.replace(6, 11, '')");
  await browser.value(FRAME);
  expect((await checked())[2]).toBe("wrods");
});

test("the files that are built are enough", async () => {
  const seen = await browser.value(`(async () => {
    const { createEditor } = await import("/dist/rubric.js");
    const root = document.body.appendChild(document.createElement("div"));
    const other = await createEditor(root, { core: "/dist/rubric.wasm", text: "a **b**" });
    const bold = root.querySelector(".rubric-bold").textContent;
    other.close();
    root.remove();
    const styles = await (await fetch("/dist/rubric.css")).text();
    return [bold, ".rubric .rubric-hidden {", ".rubric .rubric-bold {"].map((part, i) => i ? styles.includes(part) : part);
  })()`);
  expect(seen).toEqual(["b", true, true]);
});

test("the line breaks that are not touched keep their bytes", async () => {
  const text = "- a\r\nb\rc\n\r\r\n\nñ\r\n";
  await start(text);
  expect((await note()).text).toBe(text);
  await browser.key("cmd+right");
  await browser.key("enter");
  await browser.type("x");
  expect(await note()).toEqual({ text: "- a\r\n- x\r\nb\rc\n\r\r\n\nñ\r\n", at: [7, 7] });
  await browser.key("cmd+a");
  expect(await browser.value("note.selected")).toBe("- a\n- x\nb\nc\n\n\n\nñ\n");
  await browser.key("backspace");
  await browser.key("cmd+z");
  await browser.key("cmd+z");
  expect((await note()).text).toBe(text);
  // What is left between two of them does not make them one.
  await browser.value('note.replace(4, 5, ""), note.replace(4, 6, "\\r")');
  expect(await browser.value("new note.constructor(module, note.text).lines.length === note.lines.length")).toBe(true);
});

test("what is left after any edit has the same lines when it is opened again", async () => {
  await start("a\r\rb\n");
  await browser.value('note.replace(3, 4, "")');
  expect(await note()).toEqual({ text: "a\r\r\r\n", at: [3, 3] });
  const lost = await browser.value(`(() => {
    let seed = 7;
    const next = (limit) => (seed = seed * 48271 % 2147483647) % limit;
    const all = ["a", "\\r", "\\n", "\\r\\n", "", "\\r\\r", "\\n\\n"];
    for (let i = 0; i < 3000; i++) {
      const size = note.lines.reduce((sum, line) => sum + line.size + 1, -1);
      const from = next(size + 1);
      const to = Math.min(size, from + next(4));
      note.replace(from, to, size > 40 ? "" : all[next(all.length)]);
      const again = new note.constructor(module, note.text);
      if (JSON.stringify(again.lines.map((line) => line.text)) !== JSON.stringify(note.lines.map((line) => line.text))) return JSON.stringify(note.text);
    }
    return "";
  })()`);
  expect(lost).toBe("");
});

test("the rows of a table that start with no pipe have the same columns", async () => {
  for (const text of ["|one|two|\n|--|--|\na longer cell|b\n|c|d|\nlast|e|", "one|two\n--|--\n|a longer cell|b|\nc|d"]) {
    await start("x\n" + text);
    const sides = await browser.value(`[...document.querySelectorAll("#note .rubric-table:not(.rubric-rule)")].map((row) => {
      const bars = [...row.querySelectorAll(".rubric-bar")];
      return Math.round(bars[row.textContent.startsWith("|") ? 1 : 0].getBoundingClientRect().left);
    })`);
    expect(new Set(sides).size).toBe(1);
  }
});

test("a link is told when it is pressed", async () => {
  const text = "x\none [two](https://a.b) three\n[[a page|four]]\n<www:a.b>";
  await start(text);
  const links = () => browser.value("links");
  const press = async ([x, y], modifiers) => {
    for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, [x, y], 1, modifiers);
    await browser.value(FRAME);
  };
  const at = async (word) => {
    const [x, y] = await place(word, 1);
    return [x + 2, y];
  };
  await press(await at("two"));
  await press(await at("four"));
  await press(await at("www"));
  expect(await links()).toEqual(["https://a.b", "a page", "www:a.b"]);
  expect((await note()).at).toEqual([0, 0]);
  await browser.value('document.querySelector("#note").blur()');
  await press(await at("four"));
  expect(await links()).toHaveLength(4);
  expect(await browser.value("document.activeElement.id")).toBe("");
  // Beside a link, and in one where the cursor is.
  const [, low] = await at("four");
  await press([400, low]);
  expect((await note()).at).toEqual([46, 46]);
  await press(await at("four"));
  await press(await at("three"));
  await press(await at("two"), 1);
  expect(await links()).toHaveLength(4);
  expect((await note()).at[0]).toBeWithin(7, 10);
  await press(await at("two"), 4);
  expect(await links()).toHaveLength(5);
  await browser.value("editor.marks = true");
  await press(await at("four"));
  expect(await links()).toHaveLength(5);
  expect(await both()).toEqual([text, text]);
});

test("a link has the pointer only where a press opens it", async () => {
  await start("x\nand [a link](https://a.b) here");
  const over = async (modifiers = 0) => {
    const [x, y] = await place("link", 1);
    await browser.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
    return browser.value('getComputedStyle(document.querySelector("#note .rubric-link:not(.rubric-hidden)")).cursor');
  };
  expect(await over()).toBe("pointer");
  await browser.value("editor.select(8, 8)");
  await browser.value(FRAME);
  expect(await over()).not.toBe("pointer");
  expect(await over(4)).toBe("pointer");
  await browser.value("editor.select(0, 0)");
  expect(await over()).toBe("pointer");
  await browser.value("editor.marks = true");
  await browser.value(FRAME);
  expect(await over()).not.toBe("pointer");
});

test("a link that leads to nothing is quieter, and says why under the mouse", async () => {
  await start("x\n[[a page|four]] and [five](https://a.b) and **[[ñoño]]**");
  const missing = () => browser.value('[...document.querySelectorAll(".rubric-missing:not(.rubric-hidden)")].map(({ textContent, title }) => [textContent, title])');
  expect(await missing()).toEqual([]);
  await browser.value('editor.missing = new Map([["a page", "Not there"], ["ñoño", "Neither"]])');
  expect(await missing()).toEqual([["four", "Not there"], ["ñoño", "Neither"]]);
  await browser.value("editor.missing = new Map()");
  expect(await missing()).toEqual([]);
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

const TABLE = "| a | b |\n|---|---|\n| c | d |";
const AROUND = `one\n\n${TABLE}\n\nend`;

test("a table that is selected whole goes away or is written over, and one undo brings it back", async () => {
  // The two ends of what is selected, and the text that is left.
  for (const [from, to, left] of [[7, 32, ["one\n\n", "\n\nend"]], [5, 34, ["one\n\n", "\n\nend"]], [1, 32, ["o", "\n\nend"]], [7, 37, ["one\n\n", "nd"]]]) {
    for (const [anchor, head] of [[from, to], [to, from]]) for (const key of ["backspace", "delete", "xy", "enter", "á"]) {
      await start(AROUND);
      await browser.value(`editor.select(${anchor}, ${head})`);
      await browser.value(FRAME);
      const written = { xy: "xy", enter: "\n", "á": "á" }[key];
      if (key === "xy") await browser.type(key);
      else if (key === "á") await browser.compose(["´", key]);
      else await browser.key(key);
      await browser.value(FRAME);
      const now = left.join(written ?? "");
      expect({ anchor, head, key, both: await both() }).toEqual({ anchor, head, key, both: [now, now] });
      await browser.key("cmd+z");
      expect({ anchor, head, key, both: await both() }).toEqual({ anchor, head, key, both: [AROUND, AROUND] });
    }
  }
});

test("a table that is selected from its first cell to its last one with the mouse goes away", async () => {
  for (const table of [TABLE, EMPTY]) for (const isUp of [false, true]) {
    await start(`one\n\n${table}\n\nend`);
    const all = await cells();
    const [left, top, , height] = all[0][0];
    const [x, y, width, tall] = all.at(-1).at(-1);
    const ends = [[left + 2, top + height / 2], [x + width - 2, y + tall / 2]];
    if (isUp) ends.reverse();
    await mouse("mousePressed", ends[0]);
    await mouse("mouseMoved", ends[1]);
    await mouse("mouseReleased", ends[1]);
    await browser.value(FRAME);
    await browser.key("backspace");
    expect({ table, isUp, both: await both() }).toEqual({ table, isUp, both: ["one\n\n\n\nend", "one\n\n\n\nend"] });
  }
});

const BLOCKS = ["|   |   |\n| --- | --- |\n|   |   |", "---\n\n|   |   |\n| --- | --- |\n|   |   |", TABLE, "---", "```\na\n\n```", "![a](1-1.png)", "[[a]]", "> \n> a", "- \n- [ ] a\n1. b"];

test("a block that is selected with the mouse goes away, from above and from below", async () => {
  for (const block of BLOCKS) for (const key of ["backspace", "delete"]) for (const isUp of [false, true]) {
    await start(`one\n\n${block}\n\nend`);
    const ends = await browser.value(`[1, -2].map((at) => { const { top, height } = [...document.querySelectorAll("#note > div > div")].at(at).getBoundingClientRect(); return [21, top + height / 2]; })`);
    if (isUp) ends.reverse();
    await mouse("mousePressed", ends[0]);
    await mouse("mouseMoved", ends[1]);
    await mouse("mouseReleased", ends[1]);
    await browser.value(FRAME);
    const { text, at } = await note();
    const [from, to] = at.toSorted((a, b) => a - b);
    expect({ block, isUp, isSelected: from < to }).toEqual({ block, isUp, isSelected: true });
    await browser.key(key);
    const left = text.slice(0, from) + text.slice(to);
    expect({ block, isUp, both: await both() }).toEqual({ block, isUp, both: [left, left] });
  }
});

test("a selection that ends out of the note is of the note up to there", async () => {
  await browser.value('document.body.insertAdjacentHTML("afterbegin", "<p class=around>above</p>"); document.body.insertAdjacentHTML("beforeend", "<p class=around>below</p>")');
  for (const block of BLOCKS) for (const key of ["backspace", "delete", "x"]) for (const isBelow of [true, false]) for (const isBack of [false, true]) {
    await start(`one\n${block}\nend`);
    await browser.value(`(() => {
      const lines = [...document.querySelectorAll("#note > div > div")];
      const ends = [[lines.at(${isBelow ? 1 : -1}), 0], [document.querySelectorAll(".around")[${Number(isBelow)}].firstChild, 2]];
      if (${isBack}) ends.reverse();
      getSelection().setBaseAndExtent(...ends[0], ...ends[1]);
      return ${FRAME};
    })()`);
    await browser.key(key);
    const written = key === "x" ? "x" : "";
    const left = isBelow ? `one\n${written}` : `${written}end`;
    expect({ block, key, isBelow, isBack, both: await both() }).toEqual({ block, key, isBelow, isBack, both: [left, left] });
  }
  await browser.value('for (const one of document.querySelectorAll(".around")) one.remove()');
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

test("the program reads what is being composed, selects, and adds a line", async () => {
  await start("one\n- two");
  await browser.value("editor.select(8, 9)"); // the last letter
  expect(await browser.value("editor.written")).toEqual({ text: "one\n- two", from: 8, to: 9 });
  await browser.value("editor.select(9, 9)");
  await browser.cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  expect(await browser.value("editor.written")).toEqual({ text: "one\n- twoni", from: 11, to: 11 });
  expect(await browser.value("note.text")).toBe("one\n- two");
  await browser.value("editor.enter()"); // what is composed is written first
  expect(await browser.value("note.text")).toBe("one\n- twoni\n- ");
  expect(await both()).toEqual(["one\n- twoni\n- ", "one\n- twoni\n- "]);
  expect(browser.errors).toEqual([]);
});

test("a style is given to what is selected, says that it is on, and is undone at once", async () => {
  await start("one two\n");
  await browser.value('editor.select(4, 7)');
  await browser.value('editor.format("bold"); editor.format("italic")');
  expect(await both()).toEqual(["one ***two***\n", "one ***two***\n"]);
  expect(await browser.value("[editor.now, getSelection().toString()]")).toEqual([["bold", "italic"], "two"]);
  await browser.value('editor.format("bullet")');
  await browser.key("cmd+z");
  await browser.key("cmd+z");
  expect(await note()).toEqual({ text: "one **two**\n", at: [6, 9] });
  await browser.value('editor.format("table"); editor.format("nothing")');
  expect(await browser.value("editor.now")).toEqual(["table"]);
  expect(browser.errors).toEqual([]);
});

test("a style without a selection is for what is written next, also if it is composed", async () => {
  for (const write of [() => browser.type("ab"), () => browser.compose(["に", "日本"])]) {
    await start("a ");
    await browser.value('editor.select(2, 2)');
    await browser.value('editor.format("strike")');
    expect(await browser.value("editor.now")).toEqual(["strike"]);
    await write();
    await browser.value('editor.format("strike")');
    await browser.type("c");
    expect((await both())[0]).toMatch(/^a ~~(ab|日本)~~c$/);
  }
  expect(browser.errors).toEqual([]);
});

const copyButton = () => browser.value(`(() => {
  const button = document.querySelector(".rubric-copy-code:popover-open");
  if (!button) return null;
  const { left, top, width, height } = button.getBoundingClientRect();
  return { at: [left + width / 2, top + height / 2], says: button.ariaLabel, gap: document.querySelector("#note > div").getBoundingClientRect().right - left - width };
})()`);
const lineTop = (line) => browser.value(`document.querySelectorAll("#note > div > div")[${line}].getBoundingClientRect().top`);

test("a code is copied with the button that the mouse shows", async () => {
  const text = "one\n```js\n  a();\n\n~~~\n```\n```\nb\n```\n> ```\n> c\n\n- ```\n    d\n  e\n  ```\n```\n\n```";
  await start(text);
  await browser.value("note.select(1, 1), document.querySelector('#note').blur(), document.querySelector('#note').focus()");
  await browser.value(FRAME);
  const before = await note();
  const button = copyButton;
  const over = async (line) => {
    const y = await browser.value(`(() => { const { top, height } = document.querySelectorAll("#note > div > div")[${line}].getBoundingClientRect(); return top + height / 2; })()`);
    await browser.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 400, y });
    return button();
  };
  for (const [line, code] of [[2, "  a();\n\n~~~"], [5, "  a();\n\n~~~"], [6, "b"], [8, "b"], [10, "c"], [13, "  d\ne"]]) {
    const { at, gap } = await over(line);
    expect(gap).toBeLessThan(1);
    for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, at);
    expect(await browser.value("navigator.clipboard.readText()")).toBe(code);
    expect((await button()).says).toBe("Copied");
  }
  expect(await note()).toEqual(before);
  expect(await browser.value("document.activeElement.id")).toBe("note");
  await browser.value("new Promise((done) => setTimeout(done, 2100))");
  expect((await button()).says).toBe("Copy");
  // Out of a code, in one without words, and where the marks are always seen.
  for (const line of [0, 17]) expect(await over(line)).toBe(null);
  await browser.value("editor.marks = true");
  expect(await over(2)).toBe(null);
  expect(browser.errors).toEqual([]);
});

test("the button of a code can be reached with the keys", async () => {
  await start("one\n```\na\n```\ntwo");
  expect(await copyButton()).toBe(null);
  for (const line of ["```", "a"]) {
    await browser.key("down");
    await browser.value(FRAME);
    expect({ line, isSeen: Boolean(await copyButton()) }).toEqual({ line, isSeen: true });
  }
  await browser.key("tab");
  expect(await browser.value("document.activeElement.className")).toBe("rubric-copy-code");
  await browser.key("enter");
  expect(await browser.value("navigator.clipboard.readText()")).toBe("a");
  expect((await copyButton()).says).toBe("Copied");
  await browser.key("shift+tab");
  expect(await browser.value("document.activeElement.id")).toBe("note");
  await browser.type("b");
  await browser.value(FRAME);
  expect((await note()).text).toBe("one\n```\nba\n```\ntwo");
  expect(await copyButton()).not.toBe(null);
  for (let i = 0; i < 2; i++) await browser.key("down");
  await browser.value(FRAME);
  expect(await copyButton()).toBe(null);
  expect(browser.errors).toEqual([]);
});

test("the button of a code stays after a touch when the keys of a phone come in", async () => {
  const size = (height) => browser.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height, deviceScaleFactor: 1, mobile: true });
  try {
    await size(800);
    await start("one" + "\n".repeat(16) + "```\na\n```" + "\ntwo".repeat(60));
    await browser.value("document.activeElement.blur()");
    const y = await lineTop(17) + 10;
    await browser.cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 60, y }] });
    await browser.cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await browser.value(FRAME);
    expect(await browser.value("document.activeElement.id")).toBe("note");
    expect(await copyButton()).not.toBe(null);
    await size(400);
    await browser.value('document.querySelector("#note").scrollTop = 200');
    await browser.value(FRAME);
    const shown = await copyButton();
    expect(shown).not.toBe(null);
    const top = await lineTop(16);
    expect(shown.at[1]).toBeGreaterThan(top);
    expect(shown.at[1]).toBeLessThan(top + 27);
    await browser.value("document.activeElement.blur()");
    expect(await copyButton()).toBe(null);
  } finally {
    await browser.cdp("Emulation.clearDeviceMetricsOverride");
  }
  expect(browser.errors).toEqual([]);
});

test("a code that is not closed ends with its quote, and the next one is copied alone", async () => {
  const text = "> ~~~\n> a\n~~~\nb\n~~~";
  await start(text);
  const starts = text.split("\n").map((_, line, all) => all.slice(0, line).join("\n").length + Math.min(line, 1));
  for (const [line, code] of [[1, "a"], [2, "b"], [3, "b"], [4, "b"]]) {
    await browser.value(`note.select(${starts[line]}, ${starts[line]}), document.querySelector("#note").blur(), document.querySelector("#note").focus()`);
    await browser.value(FRAME);
    const { at } = await copyButton();
    for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, at);
    expect({ line, code: await browser.value("navigator.clipboard.readText()") }).toEqual({ line, code });
  }
});

test("the program can take a key before the note", async () => {
  await start("one");
  await browser.value('document.addEventListener("keydown", (event) => event.preventDefault(), { capture: true, once: true })');
  await browser.key("Backspace");
  expect(await browser.value("note.text")).toBe("one");
  expect(browser.errors).toEqual([]);
});
