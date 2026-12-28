/** The changes of a note in a page: what is drawn, that nothing of the text is run, and the ways to go through them. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { openBrowser } from "./browser.js";
import what from "./changes.json";

let browser;
beforeAll(async () => { browser = await openBrowser(); });
beforeEach(() => start(what));
afterAll(() => browser.close());

const start = (changes) => browser.value(`startChanges(${JSON.stringify(changes)})`);
/** Each line as it is seen: its sign, and its text with what changed in brackets and no hidden marks. */
const seen = () => browser.value(`[...document.querySelectorAll("#note > div > *")].map((line) => {
  const copy = line.cloneNode(true);
  for (const part of copy.querySelectorAll(".rubric-hidden:not(.rubric-task)")) part.remove();
  for (const part of copy.querySelectorAll(".rubric-changed")) part.textContent = "{" + part.textContent + "}";
  const cells = [...copy.querySelectorAll(".rubric-box")];
  const sign = line.matches(".rubric-added") ? "+" : line.matches(".rubric-removed") ? "-" : " ";
  return sign + (cells.length ? cells.map((cell) => cell.textContent).join("|") : copy.textContent);
}).filter((line) => line !== " ")`);

test("each line has its format, its sign and the words that changed", async () => {
  expect(await seen()).toEqual([
    "-{#} The boats", "+{##} The boats", "-We have ñandú {🚤} {ten} boats.", "+We have ñandú {🛶} {twelve} boats.", " 6 lines with no changes",
    "-{[ ]} paint the red one", "+{[x]} paint the red one", "  wash it", "+ sell it",
    "-See [the port](https://{old}.example).", "+See [the port](https://{new}.example).",
    " Boat|Owner", "-Ana|{Tom}", "+Ana|{Tomas}", " Rio|Lucy", "+Sol|Ada",
    "-let boats = {10};", "+let boats = {12};", ' <img src=x onerror="window.ran = 1">',
  ]);
  expect(await browser.value("[typeof ran, document.querySelectorAll('#note img').length, document.querySelector('#note').isContentEditable]")).toEqual(["undefined", 0, false]);
  expect(browser.errors).toEqual([]);
});

test("a fold opens when it is pressed, or when the program says", async () => {
  await browser.value("document.querySelector('.rubric-folded').click()");
  expect(await browser.value("opened")).toEqual([5]);
  expect(await seen()).toContain(" three");
  await start(what);
  expect(await browser.value("changes.open(5) ?? [opened, document.querySelectorAll('.rubric-folded').length]")).toEqual([[], 0]);
});

test("a fold that opens leaves the other lines as they are, with their focus and what was scrolled", async () => {
  const row = (word, cells = 12) => `| ${Array(cells).fill(word).join(" | ")} |`;
  const text = `one\ntwo\nthree\n\n${row("a long header", 11)}\n${row("---", 11)}\n${row("words", 11)}\n${row("more", 11)}\n${row("last", 11)}`;
  await start({ before: text, after: text, parts: [{ is: "same", count: 1 }, { is: "folded", count: 2 }, { is: "same", count: 4 }, { is: "folded", count: 1 }, { is: "same", count: 1 }] });
  const rows = () => browser.value('[...document.querySelectorAll(".rubric-row")].map((one) => [one.scrollLeft, one.querySelectorAll(".rubric-box").length])');
  await browser.value('window.line = document.querySelector("#note > div > *"), document.querySelector(".rubric-row").scrollLeft = 80, document.querySelector(".rubric-folded").focus()');
  await browser.key("enter");
  expect(await rows()).toContainEqual([80, 11]);
  expect(await browser.value('[line === document.querySelector("#note > div > *"), document.activeElement.textContent, opened]')).toEqual([true, "two", [1]]);
  await browser.key("tab");
  expect(await browser.value("document.activeElement === document.querySelector('.rubric-row')")).toBe(true); // what comes after it, and not the start of the page
  await browser.value("changes.open(3)"); // in the middle of the table, whose rows then go together
  expect(await rows()).toEqual(Array(4).fill([80, 11]));
});

test("it goes to the next change and to the one before, and around", async () => {
  expect(await browser.value("[changes.go(1), changes.go(1), changes.go(-1), changes.go(-1), changes.go(1)]")).toEqual([0, 3, 0, 19, 0]);
  expect(await browser.value("[...document.querySelectorAll('.rubric-chosen')].map((line) => line.className.match(/added|removed/)[0])")).toEqual(["removed", "added"]);
});

test("a text that had nothing has no line that was removed, and parts that are not of the texts are an error", async () => {
  await start({ before: "", after: "one", parts: [{ is: "added", count: 1 }] });
  expect(await seen()).toEqual(["+one"]);
  await expect(start({ before: "one", after: "one", parts: [{ is: "same", count: 2 }] })).rejects.toThrow("are not the lines");
});

test("the rule of a table goes with its header, also when a column came", async () => {
  await start({ before: "| a |\n| --- |\n| b |", after: "| a | c |\n| --- | --- |\n| b |", parts: [{ is: "removed", count: 2, words: [[], []] }, { is: "added", count: 2, words: [[[6, 7]], [[7, 13]]] }, { is: "same", count: 1 }] });
  expect((await seen()).filter((line) => line.includes("---"))).toEqual([]);
});

test("the sign of a row that scrolls stays, and what is read has contrast", async () => {
  const wide = `| ${Array(12).fill("a long header").join(" | ")} |\n| ${Array(12).fill("---").join(" | ")} |\n| ${Array(12).fill("words").join(" | ")} |`;
  await start({ before: wide, after: `${wide}\n| new |`, parts: [{ is: "same", count: 3 }, { is: "added", count: 1 }] });
  // What is placed by the note is not cut by what scrolls in it.
  expect(await browser.value("(() => { const row = document.querySelector('.rubric-added'); const box = row.querySelector('.rubric-box'); return [row.matches('.rubric-wide'), getComputedStyle(box, '::before').position, getComputedStyle(box).position, getComputedStyle(row).position]; })()")).toEqual([true, "absolute", "static", "static"]);
  await start(what);
  for (const scheme of ["light", "dark"]) {
    await browser.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    const ratios = await browser.value(`(() => {
      const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
      const paint = (colors) => { for (const color of colors) { pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const light = (color) => color.map((n) => n / 255).map((n) => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4).reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
      const all = [];
      for (const part of document.querySelectorAll("#note > div > * :not(br), .rubric-folded")) {
        if (!part.textContent.trim() || part.closest(".rubric-hidden")) continue;
        const backs = [];
        for (let one = part; one; one = one.parentElement) backs.unshift(getComputedStyle(one).backgroundColor);
        const behind = ["${scheme === "light" ? "#fff" : "#121212"}", ...backs];
        const [a, b] = [light(paint(behind)), light(paint([...behind, getComputedStyle(part).color]))].sort((x, y) => y - x);
        all.push((a + 0.05) / (b + 0.05));
      }
      return all;
    })()`);
    expect(ratios.length).toBeGreaterThan(10);
    expect(Math.min(...ratios)).toBeGreaterThan(4.5);
  }
});
