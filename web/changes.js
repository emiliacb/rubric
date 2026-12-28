/** What changed between two texts of a note, over how both look. The program says which lines and words are other ones, and nothing can be written here. */
import { boxesOf, cellsOf, fit, rowsOf } from "./cells.js";
import { Note, sizeOf } from "./note.js";
import { drawPart } from "./parts.js";

const isChange = (part) => part?.is === "added" || part?.is === "removed";

/** Cuts the parts of a line where the words that changed start and end. A sign, as the box of a task, is drawn whole. */
function cut(parts, words, isSign) {
  const out = [];
  let at = 0;
  for (const part of parts) {
    const end = at + part.text.length;
    const edges = [at, ...isSign(part) ? [] : words.flat().filter((edge) => edge > at && edge < end), end];
    for (const [i, from] of edges.slice(0, -1).entries()) {
      const text = part.text.slice(from - at, edges[i + 1] - at);
      out.push({ ...part, text, size: sizeOf(text), isChanged: words.some(([start, stop]) => from < stop && start < edges[i + 1]) });
    }
    at = end;
  }
  return out;
}

/** An empty text has no lines, so that writing the first one removes nothing. */
const countOf = ({ lines }) => lines.length === 1 && !lines[0].text ? 0 : lines.length;

/**
 * @typedef {{ is: "same" | "folded" | "added" | "removed", count: number, words?: [number, number][][] }} Part some lines that follow each other. `words` has for each one of them where the words that changed start and end, as JavaScript counts
 * @param {{ core: string | URL | WebAssembly.Module, before: string, after: string, parts: Part[], onOpen?: (part: number) => void }} options `parts` goes through all the lines of both texts: the ones that are the same or folded are in both, and the others in one. `onOpen` gets the number of a folded part that was pressed
 */
export async function createChanges(root, { core, onOpen = () => {}, ...what }) {
  const module = core instanceof WebAssembly.Module ? core : await WebAssembly.compileStreaming(fetch(core));
  return new Changes(root, module, onOpen, what);
}

export class Changes {
  #root;
  #module;
  #onOpen;
  #notes;
  #parts = [];
  /** What is drawn of each part. */
  #drawn = [];
  /** What makes the lines of each folded part that was not opened. */
  #folds = new Map();
  #chosen = null;
  #width = 0;
  #resized = new ResizeObserver(() => {
    if (this.#root.clientWidth !== this.#width) this.#fit();
  });

  constructor(root, module, onOpen, what) {
    this.#root = root;
    this.#module = module;
    this.#onOpen = onOpen;
    root.classList.add("rubric", "rubric-changes");
    this.show(what);
    this.#resized.observe(root);
  }

  close() {
    this.#resized.disconnect();
    this.#root.classList.remove("rubric", "rubric-changes");
    this.#root.replaceChildren();
  }

  /** Other changes, with what has none folded again. */
  show({ before, after, parts }) {
    const notes = { before: new Note(this.#module, before), after: new Note(this.#module, after) };
    const linesIn = (other) => parts.reduce((sum, { is, count }) => sum + (is === other ? 0 : count), 0);
    if (linesIn("added") !== countOf(notes.before) || linesIn("removed") !== countOf(notes.after)) throw new Error("the parts of the changes are not the lines of their texts");
    notes.before.hasCells = notes.after.hasCells = true;
    this.#notes = notes;
    this.#parts = parts;
    this.#chosen = null;
    this.#draw();
  }

  /** Shows the lines of a folded part in the place of its button. The others stay as they are, with their focus and what was scrolled. */
  open(part) {
    const linesOf = this.#folds.get(part);
    if (!linesOf) return;
    this.#folds.delete(part);
    const [button] = this.#drawn[part];
    const isFocused = button === document.activeElement;
    const lines = this.#drawn[part] = linesOf();
    button.replaceWith(...lines);
    this.#fit();
    this.#mark();
    if (!isFocused || !lines.length) return;
    lines[0].tabIndex = -1; // the next Tab goes on from here, and not from the start of the page
    lines[0].focus({ preventScroll: true });
  }

  /** Marks the change that starts in a part, or a folded part, and scrolls to it. With null none is marked. */
  choose(part) {
    this.#chosen = part;
    this.#mark();
    this.#drawn[part]?.[0]?.scrollIntoView({ block: "nearest" });
  }

  /** Marks the change after the one that is marked, or with -1 the one before, and answers the number of its part. It goes around at the two ends. */
  go(step) {
    const starts = [...this.#parts.keys()].filter((i) => isChange(this.#parts[i]) && !isChange(this.#parts[i - 1]));
    if (!starts.length) return null;
    const from = this.#chosen ?? (step > 0 ? -1 : this.#parts.length);
    const next = step > 0 ? starts.find((start) => start > from) ?? starts[0] : starts.findLast((start) => start < from) ?? starts.at(-1);
    this.choose(next);
    return next;
  }

  #mark() {
    let isMarked = false;
    for (const [i, nodes] of this.#drawn.entries()) {
      isMarked = i === this.#chosen || isMarked && isChange(this.#parts[i]) && isChange(this.#parts[this.#chosen]);
      for (const node of nodes) node.classList.toggle("rubric-chosen", isMarked);
    }
  }

  #draw() {
    const at = { before: 0, after: 0 };
    const changed = { before: new Set(), after: new Set() };
    for (const { is, count } of this.#parts) {
      for (let i = 0; i < count; i++) {
        if (is === "removed") changed.before.add(at.before + i);
        if (is === "added") changed.after.add(at.after + i);
      }
      if (is !== "added") at.before += count;
      if (is !== "removed") at.after += count;
    }
    at.before = at.after = 0;
    this.#folds.clear();
    this.#drawn = this.#parts.map((part, i) => {
      const { is, count, words = [] } = part;
      const its = is === "removed" ? "before" : "after";
      const first = at[its];
      if (is !== "added") at.before += count;
      if (is !== "removed") at.after += count;
      const linesOf = () => Array.from({ length: count }, (_, line) => this.#line(this.#notes[its], first + line, isChange(part) && is, words[line] ?? [], changed[its]));
      if (is !== "folded") return linesOf();
      this.#folds.set(i, linesOf);
      return [this.#fold(i, count)];
    });
    const lines = document.createElement("div");
    lines.append(...this.#drawn.flat());
    this.#root.replaceChildren(lines);
    this.#fit();
    this.#mark();
  }

  #fold(part, count) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "rubric-folded";
    button.textContent = `${count} ${count === 1 ? "line" : "lines"} with no changes`;
    button.onclick = () => {
      this.open(part);
      this.#onOpen(part);
    };
    return button;
  }

  #line(note, index, is, words, changed) {
    const has = (style, ...names) => names.some((name) => style & 1 << note.styles.indexOf(name));
    const names = (bits) => note.styles.filter((_, i) => bits & 1 << i).map((name) => `rubric-${name}`).join(" ");
    const [{ style, parts: all }] = note.look(index, 1, null);
    const line = document.createElement("div");
    line.className = names(style);
    if (is) {
      line.classList.add(`rubric-${is}`);
      line.role = is === "added" ? "insertion" : "deletion";
    }
    const isTable = has(style, "table");
    const isRule = has(style, "rule");
    const isSign = (part) => has(part.style, "bullet", "task");
    let parts = cut(all, words, isSign);
    // Marks that changed are seen, or nothing would say what did. The rule of a table goes with its header.
    const isWithHeader = isTable && isRule && changed.has(index - 1);
    const isOnlyMarks = is && parts.length > 0 && parts.every(({ hides }) => hides) && (isRule ? isTable : !parts.some(isSign));
    if (!isWithHeader && (isOnlyMarks || parts.some((part) => part.isChanged && part.hides && !isSign(part)))) parts = parts.map((part) => ({ ...part, hides: part.hides && isSign(part) }));
    const cells = isTable && !isRule ? note.cellsOf(index) : [];
    if (cells.length) parts = cellsOf(parts, cells, -1);
    const nodes = parts.map((part) => {
      const node = drawPart(part, names);
      if (part.style) node.classList.toggle("rubric-hidden", part.hides);
      return node;
    });
    line.classList.toggle("rubric-row", cells.length > 0);
    line.classList.toggle("rubric-blank", !cells.length && parts.length > 0 && parts.every(({ hides }) => hides));
    line.cells = { parts, nodes, count: cells.length };
    if (!cells.length) line.append(...nodes.length ? nodes : [document.createElement("br")]);
    return line;
  }

  /** Gives the rows of each table the same cells, and scrolls the ones that do not fit. */
  #fit() {
    this.#width = this.#root.clientWidth;
    const done = new Set();
    for (const line of this.#drawn.flat()) {
      if (!line.classList.contains("rubric-row") || done.has(line)) continue;
      const rows = rowsOf(line);
      const count = Math.max(...rows.map(({ cells }) => cells.count));
      const left = Math.max(...rows.map(({ scrollLeft }) => scrollLeft)); // the ones that came from a fold are at the start
      for (const row of rows) {
        done.add(row);
        row.onscroll = () => { for (const other of rows) other.scrollLeft = row.scrollLeft; };
        if (row.cells.boxes !== count) row.replaceChildren(...boxesOf(row.cells.parts, row.cells.nodes, count));
        row.cells.boxes = count;
      }
      fit(rows, line.parentNode.clientWidth, left);
    }
  }
}
