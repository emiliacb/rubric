/** The editor in a page. The browser gives the cursor, the selection and what the keyboard composes; the core has the text, and what is seen is drawn again from it. */
import { ADD_COLUMN, ADD_ROW, ALL, BELOW, ERASES, LEAVE_DOWN, LEAVE_UP, LETTER, LINE, NEXT, Note, PREVIOUS, REMOVE_COLUMN, REMOVE_ROW, WORD, WROTE } from "./note.js";
import { boxAt, boxesOf, cellsOf, fit, isLacking, isRow, rowsOf } from "./cells.js";
import { Cards } from "./cards.js";
export { Cards };
export { createChanges } from "./changes.js";
import { Options } from "./options.js";
import { check, drawPart } from "./parts.js";
import { Peek } from "./peek.js";
import { TableTools } from "./tools.js";
import { CodeCopy } from "./code.js";

const PART = 100; // lines drawn together, so the browser skips the ones that are not seen
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

function drawLine({ text }) {
  const line = document.createElement("div");
  line.append(text || document.createElement("br"));
  return line;
}

/** Its place is kept before it arrives. If nobody says its size, it is one of 16 by 9 where the picture fits whole. */
export function drawPicture({ src, width, height }, words, onFail) {
  const picture = document.createElement("img");
  picture.alt = words;
  picture.draggable = false;
  picture.style.setProperty("--width", width || 16);
  picture.style.setProperty("--height", height || 9);
  picture.classList.toggle("rubric-sized", Boolean(width && height));
  picture.src = src;
  if (!picture.complete) picture.classList.add("rubric-late");
  picture.onload = () => picture.classList.remove("rubric-late");
  picture.onerror = onFail;
  return picture;
}

function picturesOf(data) {
  return [...data.files].filter(({ type }) => type.startsWith("image/"));
}

/** The text of a line where a place is, and the place in it. It is never one that is hidden, where a cursor cannot be. */
function textAt(line, at) {
  if (isRow(line)) {
    const { box, from, at: near } = boxAt(line, at);
    const words = [...box.childNodes];
    const end = words.findIndex(({ nodeName }) => nodeName === "BR");
    return end < 0 ? textAt(box, near - from) : [box, end];
  }
  const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let last = [line, 0];
  while (texts.nextNode()) {
    const { data, parentNode } = texts.currentNode;
    const isHidden = parentNode !== line && parentNode.classList.contains("rubric-hidden");
    if (!isHidden || last[0] === line) last = [texts.currentNode, Math.max(0, Math.min(at, data.length))];
    if (at <= data.length && !isHidden) break;
    at -= data.length;
  }
  return last;
}

/** A place in a line, or the end of the line that is on that side if only marks that hide are left there. */
function pastHidden(line, at) {
  let size = 0;
  let start = null;
  let end = 0;
  for (const part of isRow(line) ? [...line.childNodes].flatMap((node) => node.classList?.contains("rubric-box") ? [...node.childNodes] : node) : line.childNodes) {
    const from = size;
    size += part.textContent.length;
    // A bullet or a box is seen, although its letters hide.
    if (size === from || part.classList?.contains("rubric-hidden") && getComputedStyle(part).display === "none") continue;
    start ??= from;
    end = size;
  }
  if (start === null || line.classList.contains("rubric-blank")) return at;
  if (at <= start) return 0;
  return at >= end ? size : at;
}

/**
 * @param {{ core: string | URL | WebAssembly.Module, text?: string, marks?: boolean, onChange?: () => void, onEnter?: () => boolean, hint?: string, onLink?: (text: string) => void, picture?: (address: string) => { src: string, width?: number, height?: number } | string | null, onPictures?: (pictures: File[]) => string | null | Promise<string | null>, request?: (method: string, path: string, body: unknown) => Promise<unknown> }} options
 * `core` is rubric.wasm or its address, and with `marks` they are always seen. `onEnter` answers whether the program took the key, as to send, and `hint` is seen while there is no text. `onLink` gets the address of a link that is pressed, or the words between "[[" and "]]". `picture` says what is loaded for the address of a picture; without it none is. `onPictures` gets the pictures that are pasted or dropped, and answers what is written for them, at once or later. `request` asks a plugin and answers the JSON that it gives.
 */
export async function createEditor(root, { core, text = "", marks = false, onChange = () => {}, onEnter = () => false, hint = "", onLink = null, picture = () => null, drawn = () => null, onPictures = null, request = async () => [] }) {
  const module = core instanceof WebAssembly.Module ? core : await WebAssembly.compileStreaming(fetch(core));
  return new Editor(root, new Note(module, text), { marks, onChange, onEnter, hint, onLink, picture, drawn, onPictures, request });
}

export class Editor {
  #root;
  #onChange;
  #onEnter;
  /** Whether alt, ctrl or cmd is held. Enter is given to the program only alone. */
  #isHeld = false;
  #onLink;
  #pictureOf;
  #onPictures;
  #missing = new Map();
  /** The addresses of the pictures that did not arrive. They are seen as links. */
  #failed = new Set();
  /** The link that the mouse is pressing. */
  #link = null;
  #marks;
  #lines = [];
  /** Which parts are near what is seen. Only these are drawn with their styles. */
  #seen = new WeakMap();
  /** What each line has drawn: its styles, and its parts. */
  #looks = new WeakMap();
  /** How far the row was scrolled that each new line takes the place of. */
  #slid = new WeakMap();
  /** The width where the tables were fitted. */
  #width = 0;
  /** The selection whose marks are seen. It waits while the mouse is pressed, so that what is under it does not move. */
  #near = null;
  #pressing = false;
  /** The last time that the mouse moved over the note. */
  #over = null;
  #composing = false;
  /** The page as it was before something is composed: its parts, the lines of the ones where that is and what they had, and which lines it can change. */
  #before = null;
  /** Whether the place of the cursor in the page is not the one of the core, which goes past the marks that hide at an end of a line. */
  #isPast = false;
  /** The side where the up and down keys go, while no other key is pressed, and whether the browser forgot it. */
  #column = null;
  #isColumnLost = false;
  #dragging = false;
  #stop = new AbortController();
  #options;
  #cards;
  #peek;
  #tools;
  #code;

  constructor(root, note, { marks, onChange, onEnter, hint, onLink, picture, drawn, onPictures, request }) {
    this.#root = root;
    this.#marks = marks;
    note.hasCells = !marks;
    this.#onChange = onChange;
    this.#onEnter = onEnter;
    this.#onLink = onLink;
    this.#pictureOf = picture;
    this.#onPictures = onPictures;
    this.note = note;
    this.#options = new Options(root, note, {
      request,
      cursor: () => this.#cursor(),
      write: (call) => {
        this.#take();
        this.#draw(call());
      },
      signal: this.#stop.signal,
    });
    this.#cards = new Cards(note, {
      request,
      picture,
      drawn,
      onOther: () => {
        if (!this.#composing) this.#dress();
      },
    });
    this.#peek = new Peek(root, { linkOf: (event) => this.#peekOf(event), cards: this.#cards, onLink, signal: this.#stop.signal });
    this.#tools = new TableTools(root, {
      does: (box, what) => this.#changeTable(box, { addRow: ADD_ROW, addColumn: ADD_COLUMN, removeRow: REMOVE_ROW, removeColumn: REMOVE_COLUMN }[what]),
      signal: this.#stop.signal,
    });
    this.#code = new CodeCopy(root, note, { lines: () => this.#lines, hasMarks: () => this.#marks, cursor: () => this.#pressing ? -1 : note.placeOf(note.head).line, signal: this.#stop.signal });
    root.classList.add("rubric");
    root.contentEditable = "true";
    root.role = "textbox";
    root.ariaMultiLine = "true";
    this.hint = hint;
    this.#drawAll();
    this.#dress();
    const on = (target, type, does) => target.addEventListener(type, does, { signal: this.#stop.signal });
    on(document, "selectionchange", () => {
      if (this.#composing) return;
      this.#take();
      this.#dress();
      if (!this.#pressing) {
        this.#enter();
        this.#code.look();
      }
      this.#options.look(false);
    });
    on(root, "focus", () => {
      this.#dress();
      if (!this.#pressing) this.#code.look();
    });
    on(root, "blur", () => this.#dress());
    on(root, "pointerdown", () => {
      this.#pressing = true;
      this.#column = null;
    });
    for (const type of ["pointerup", "pointercancel"]) {
      on(document, type, () => {
        const wasPressing = this.#pressing;
        this.#pressing = false;
        this.#dress();
        if (wasPressing) this.#code.look();
      });
    }
    on(root, "mousedown", (event) => {
      this.#link = this.#linkOf(event);
      if (this.#link) event.preventDefault(); // the cursor stays where it is
    });
    on(root, "click", (event) => {
      const link = this.#link;
      this.#link = null;
      if (!link) return void setTimeout(() => this.#clickCell(event)); // what was pressed stays in the page while others hear of it
      if (event.detail > 1 || this.#linkOf(event)?.from !== link.from) return;
      const peek = event.pointerType === "touch" && this.#peekOf(event);
      if (peek) this.#peek.open({ ...peek, stays: true });
      else this.#onLink(link.text);
    });
    on(root, "pointermove", (event) => this.#follow(event));
    root.addEventListener("scroll", ({ target }) => {
      if (target !== root && isRow(target)) for (const row of rowsOf(target)) row.scrollLeft = target.scrollLeft;
    }, { capture: true, signal: this.#stop.signal });
    const resized = new ResizeObserver(() => {
      if (!this.#composing && root.clientWidth !== this.#width) this.#dress();
    });
    resized.observe(root);
    this.#stop.signal.addEventListener("abort", () => resized.disconnect());
    on(root, "contentvisibilityautostatechange", ({ target, skipped }) => {
      // Chrome says it of every new part, also of the ones that are seen, so then it is measured.
      if (skipped) this.#seen.delete(target);
      else {
        this.#seen.set(target, true);
        if (!this.#composing) this.#take();
        this.#dress();
      }
    });
    on(root, "beforeinput", (event) => this.#input(event));
    on(root, "input", () => {
      if (this.#composing) return;
      this.#drawAll();
      this.#show();
    });
    on(root, "keydown", (event) => this.#key(event));
    on(root, "copy", (event) => this.#copy(event));
    on(root, "cut", (event) => {
      this.#copy(event);
      if (note.anchor !== note.head) this.#draw(note.erase(LETTER, false));
    });
    on(root, "dragstart", () => { this.#dragging = true; });
    on(root, "dragend", () => {
      this.#dragging = this.#pressing = false;
      this.#dress();
    });
    on(root, "dragover", (event) => {
      if (event.dataTransfer.types.includes("Files")) event.preventDefault(); // without it the browser opens the file
    });
    on(root, "drop", (event) => this.#drop(event));
    on(root, "paste", (event) => {
      const { clipboardData } = event;
      // Office copies a text with its styles and a picture of it. A file comes with its name as a text.
      const isText = clipboardData.getData("text/plain") && clipboardData.getData("text/html");
      if (!isText && this.#give(clipboardData)) event.preventDefault();
    });
    on(root, "compositionstart", () => {
      this.#recover();
      this.#take();
      this.#enter();
      this.#composing = true;
      this.#options.close();
      root.classList.remove("rubric-empty");
      const { from, to } = this.#selected();
      const parts = new Set(this.#lines.slice(from, to + 1).map((line) => line.parentNode));
      this.#before = { from, to, parts: [...root.children], lines: new Map([...parts].map((part) => [part, new Map([...part.children].map((line) => [line, [...line.childNodes]]))])) };
    });
    on(root, "compositionend", (event) => this.#composed(event.data));
  }

  close() {
    this.#stop.abort();
    this.#root.contentEditable = "false";
  }

  /** Another text, as when a message was sent: nothing of the one before can be undone. `onChange` is not called. */
  open(text) {
    if (this.#composing) this.#restore();
    this.note.open(text);
    this.#options.close();
    this.#drawAll();
    if (document.activeElement === this.#root) this.#show();
    else this.#dress();
    this.#code.look();
  }

  get hint() {
    return this.#root.dataset.hint;
  }

  set hint(hint) {
    this.#root.dataset.hint = this.#root.ariaPlaceholder = hint;
  }

  /** Whether the marks are always seen. */
  get marks() {
    return this.#marks;
  }

  set marks(marks) {
    this.settle();
    this.#marks = marks;
    this.note.hasCells = !marks;
    this.#dress();
    this.#code.look();
  }

  /** The addresses of the links that lead to nothing, each with what is said of it under the mouse. */
  set missing(missing) {
    this.#missing = missing;
    this.#dress();
  }

  /** Adds a plugin by its manifest, or throws why it cannot be used. */
  addPlugin(manifest) {
    const { complete = [], card = [] } = manifest;
    const [options, cards] = [complete, card].map((space) => this.note.manifestOf(manifest, space));
    this.#options.add(options);
    this.#cards.add(cards);
    this.#dress();
  }

  /** Writes a text where the one between two bytes was, and leaves the cursor after it. */
  replace(from, to, text) {
    this.settle();
    this.#draw(this.note.replace(from, to, text));
  }

  /** Gives a style to what is selected, or takes it away if all of it has it: "bold", "italic", "strike", "code", "link", "picture", "heading-1" to "-6", "text" for no heading, "bullet", "number", "task", "quote", "fence", "table" or "rule". Without a selection it is for the word or the line where the cursor is, or for what is written next. It can be undone at once. */
  format(style) {
    this.settle();
    this.#take();
    this.#draw(this.note.format(style));
  }

  /** The names of the styles that all that is selected has, as `format` has them. */
  get now() {
    if (!this.#composing) this.#take();
    return this.note.now();
  }

  /** Selects what is between two bytes. The note keeps it until it gets the keys. */
  select(from, to) {
    this.settle();
    this.note.select(from, to);
    if (document.activeElement === this.#root) this.#show();
    else this.#dress();
  }

  /** Another line, which goes on with a list, as Enter makes it when the program does not take it. */
  enter() {
    this.settle();
    this.#take();
    this.#draw(this.note.enter());
  }

  /** What is seen, also what is being composed and is not in the note yet. Each line break is one letter, and `from` and `to` are the letters before the two ends of the selection. */
  get written() {
    const { note } = this;
    const lines = note.lines.map((line) => line.text);
    const lettersOf = ({ line, at }) => lines.slice(0, line).reduce((sum, { length }) => sum + length + 1, at);
    const { focusNode, focusOffset } = getSelection();
    const { line } = note.placeOf(note.head);
    if (this.#composing && this.#isIn(line, focusNode)) {
      lines[line] = this.#lines[line].textContent;
      const at = lettersOf({ line, at: this.#lettersBefore(line, focusNode, focusOffset) });
      return { text: lines.join("\n"), from: at, to: at };
    }
    if (!this.#composing) this.#take();
    const [from, to] = [note.anchor, note.head].sort((a, b) => a - b).map((byte) => lettersOf(note.placeOf(byte)));
    return { text: lines.join("\n"), from, to };
  }

  /** What is being composed is written as it is now, as when a button sends it. */
  settle() {
    if (!this.#composing) return;
    const { line } = this.note.placeOf(this.note.head);
    if (this.#isIn(line, getSelection().focusNode)) this.#composed("");
    else this.#recover();
  }

  /** Whether what is composed is all in a line. */
  #isIn(line, node) {
    return this.note.anchor === this.note.head && this.#lines[line].contains(node);
  }

  #byteOf(node, offset) {
    const place = this.#placeOf(node, offset);
    return place && this.note.byteOf(place);
  }

  /** The byte that is at a point of the window, or null if none of the note is. */
  #byteAt(x, y) {
    const { offsetNode, offset } = document.caretPositionFromPoint(x, y) ?? {};
    return this.#byteOf(offsetNode, offset);
  }

  #placeOf(node, offset) {
    if (!node || !this.#root.contains(node)) return null;
    if (node === this.#root || node.parentNode === this.#root) {
      // Between lines, as when a browser selects all of it.
      const next = node.childNodes[offset];
      if (next) return this.#placeOf(next, 0);
      return this.#placeOf(node.lastChild, node.lastChild.childNodes.length);
    }
    let line = node;
    while (line.parentNode.parentNode !== this.#root) line = line.parentNode;
    const index = this.#lines.indexOf(line);
    if (index < 0) return null;
    const before = document.createRange();
    before.setStart(line, 0);
    before.setEnd(node, offset);
    return { line: index, at: before.toString().length };
  }

  /** The first line that is selected, and the last one. */
  #selected() {
    const [from, to] = [this.note.anchor, this.note.head].map((byte) => this.note.placeOf(byte).line).sort((a, b) => a - b);
    return { from, to };
  }

  /** Takes the selection of the page to the core. */
  #take() {
    const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection();
    const ends = [this.#placeOf(anchorNode, anchorOffset), this.#placeOf(focusNode, focusOffset)];
    const isOut = ends.includes(null);
    if (isOut && (document.activeElement !== this.#root || !ends.some(Boolean))) return;
    const anchor = ends[0] ?? this.#edgeBeside(anchorNode, anchorOffset);
    const head = ends[1] ?? this.#edgeBeside(focusNode, focusOffset);
    const places = [this.#past(anchor, head), this.#past(head, anchor)];
    this.#isPast = isOut || places[0].at !== anchor.at || places[1].at !== head.at;
    this.note.select(...places.map((place) => this.note.byteOf(place)));
  }

  /** The end of the note that is on the side of a place out of it. A browser can leave there one end of what is selected, and then it says nothing of the keys. */
  #edgeBeside(node, offset) {
    const all = document.createRange();
    all.selectNodeContents(this.#root);
    if (all.comparePoint(node, offset) < 0) return { line: 0, at: 0 };
    const line = this.#lines.length - 1;
    return { line, at: this.note.lines[line].text.length };
  }

  /** What is selected inside of one line stays as it is, so that a bold word is selected without its marks. One that starts or ends where the line does, and has all that is seen of it, is the whole line, as when a browser selects all. */
  #past({ line, at }, other) {
    const element = this.#lines[line];
    if (isRow(element) && line === other.line) return { line, at: boxAt(element, at).at };
    const past = pastHidden(element, at);
    if (line !== other.line || at === other.at) return { line, at: past };
    const size = element.textContent.length;
    const ends = [past, pastHidden(element, other.at)];
    const isWhole = ends.includes(0) && ends.includes(size) && [at, other.at].some((one) => one === 0 || one === size);
    return { line, at: isWhole ? past : at };
  }

  /** The link that the mouse opens: one where the cursor is not, or any with the command key. With alt the cursor goes in it. */
  #linkOf({ target, clientX, clientY, button, altKey, shiftKey, ctrlKey, metaKey }) {
    if (this.#onLink && button <= 0 && target.matches(".rubric-card:not(.rubric-drawn)")) {
      return { from: target, text: target.target };
    }
    // A link always has a style, so it is never a text alone in its line.
    if (!this.#onLink || button > 0 || altKey || shiftKey || !this.#isPart(target)) return null;
    const byte = this.#byteAt(clientX, clientY);
    const link = byte === null ? null : this.note.linkAt(byte);
    if (!link || (isMac ? metaKey : ctrlKey)) return link;
    const [from, to] = [this.note.anchor, this.note.head].sort((a, b) => a - b);
    const isInside = document.activeElement === this.#root && from <= link.to && to >= link.from;
    return this.#marks || isInside ? null : link;
  }

  /** Says in the page whether a press opens the link that is under the mouse. */
  #follow(event) {
    this.#over = event;
    this.#root.classList.toggle("rubric-opens", Boolean(this.#linkOf(event)));
  }

  /** Whether a node of the page is a part of a line that has a style. */
  #isPart(target) {
    const around = target.parentElement;
    const line = around?.classList.contains("rubric-box") ? around.parentElement : around;
    return !target.classList.contains("rubric-box") && line?.parentElement?.parentElement === this.#root;
  }

  /** The link under the mouse that has a card which is not in its line. */
  #peekOf({ target, clientX, clientY }) {
    if (this.#marks || this.#composing || this.#cards.isEmpty || !this.#isPart(target)) return null;
    if (target.parentNode.querySelector(":scope > .rubric-card")) return null;
    const byte = this.#byteAt(clientX, clientY);
    const link = byte === null ? null : this.note.linkAt(byte);
    const path = link && this.#cards.pathOf(byte, false);
    if (!path) return null;
    const { left, top, bottom } = target.getBoundingClientRect();
    return { ...link, path, left, top, bottom };
  }

  /** Draws the styles of the lines that are seen, and hides their marks or shows them. */
  #dress() {
    const { note } = this;
    this.#root.classList.toggle("rubric-empty", !this.#composing && note.lines.length === 1 && !note.lines[0].text);
    if (this.#marks) this.#near = [0, 0xffff_ffff];
    else if (document.activeElement !== this.#root) this.#near = null;
    else if (!this.#pressing) this.#near = [note.anchor, note.head];
    let first = 0;
    let isLost = this.#isPast;
    const before = this.#composing ? this.#before : null;
    const isResized = this.#root.clientWidth !== this.#width;
    this.#width = this.#root.clientWidth;
    const tables = new Map();
    for (const part of before?.parts ?? this.#root.children) {
      const count = before?.lines.get(part)?.size ?? part.childElementCount;
      if (this.#isSeen(part)) {
        let columns = 0;
        for (const [i, look] of note.look(first, count, this.#near).entries()) {
          const line = first + i;
          const row = this.#rowOf(line, look);
          columns = Math.max(row?.count ?? 0, look.style & this.#bit("header") ? 0 : columns);
          if (row) row.count = columns;
          // The browser changes the lines where something is composed, and can join them with the ones around.
          if (before && line >= before.from - 1 && line <= before.to + 1) continue;
          const isNew = this.#dressLine(line, row ? { ...look, parts: row.parts } : look, row);
          isLost ||= isNew;
          if (row && (isNew || isResized)) tables.set(rowsOf(this.#lines[line])[0], part);
        }
      }
      first += count;
    }
    for (const [row, part] of tables) {
      const rows = rowsOf(row);
      const left = Math.max(...rows.map((one) => this.#slid.get(one) ?? one.scrollLeft));
      for (const one of rows) this.#slid.delete(one);
      fit(rows, part.clientWidth, left);
    }
    if (isLost && !this.#composing && !this.#pressing && document.activeElement === this.#root) this.#select();
    // The cursor can be in the link now, with the mouse still.
    if (this.#root.classList.contains("rubric-opens")) this.#follow(this.#over);
  }

  #bit(name) {
    return 1 << this.note.styles.indexOf(name);
  }

  /** The cells of a line of a table, or null if it is not one. The rule has none. */
  #rowOf(index, { style, parts }) {
    if (this.#marks || !(style & this.#bit("table")) || style & this.#bit("rule")) return null;
    const cells = this.note.cellsOf(index);
    const cursor = this.#near && this.#near[0] === this.#near[1] ? this.#near[0] - this.note.byteOf({ line: index, at: 0 }) : -1;
    return cells.length ? { parts: cellsOf(parts, cells, cursor), count: cells.length } : null;
  }

  #isSeen(part) {
    if (!this.#seen.has(part)) {
      const { top, bottom } = part.getBoundingClientRect();
      const { top: start, bottom: end } = this.#root.getBoundingClientRect();
      this.#seen.set(part, bottom >= Math.max(start, 0) && top <= Math.min(end, innerHeight));
    }
    return this.#seen.get(part);
  }

  /** Answers whether the cursor may have been lost, because its text was drawn again. */
  #dressLine(index, { style, parts }, row) {
    const line = this.#lines[index];
    const names = (bits) => this.note.styles.filter((_, i) => bits & 1 << i).map((name) => `rubric-${name}`).join(" ");
    const isWords = (bits) => !["fence", "code", "mark"].some((name) => bits & 1 << this.note.styles.indexOf(name));
    const pictures = this.#picturesIn(index, parts, style);
    const card = row ? null : this.#cardIn(index, parts);
    const key = `${row?.count} ${card?.path} ${style} ${parts.map((part) => `${part.text.length} ${part.style}`)} ${pictures.map(({ text, found }) => `${text} ${Boolean(found)}`)}`;
    const old = this.#looks.get(line);
    const isNew = old ? old.key !== key : style || parts.some((part) => part.style);
    const nodes = isNew ? parts.map((part) => drawPart(part, names, isWords)) : old?.nodes ?? [];
    if (isNew) {
      line.className = names(style);
      line.classList.toggle("rubric-row", Boolean(row));
      check(line, isWords(style));
      if (parts.length) line.replaceChildren(...(row ? boxesOf(parts, nodes, row.count) : nodes));
      for (const { text, found, words, last } of pictures.filter((one) => one.found)) {
        nodes[last].append(drawPicture(found, words, () => {
          this.#failed.add(text);
          if (!this.#composing) this.#dress();
        }));
      }
      for (const { path, words, text } of [...pictures.filter(({ found }) => !found), ...(card ? [card] : [])]) line.append(this.#cards.draw(path, words || text, text));
    }
    this.#looks.set(line, { key, nodes });
    const link = 1 << this.note.styles.indexOf("link");
    let byte = this.note.byteOf({ line: index, at: 0 });
    for (const [i, { style: has, hides, size }] of parts.entries()) {
      const isPicture = pictures.some(({ first, last, isAway }) => isAway && first <= i && i <= last);
      const node = nodes[i];
      if (has) node.classList.toggle("rubric-hidden", hides || isPicture);
      if (has & link) {
        const says = this.#missing.size ? this.#missing.get(this.note.linkAt(byte + 1)?.text.trim()) : undefined;
        node.classList.toggle("rubric-missing", says !== undefined);
        node.title = says ?? "";
      }
      byte += size;
    }
    line.classList.toggle("rubric-blank", parts.length > 0 && !row && !pictures.length && parts.every(({ hides }) => hides));
    return isNew;
  }

  /** The card of a link that is alone in its line. One that is being written has none until the cursor leaves it. */
  #cardIn(index, parts) {
    const { note } = this;
    const [link, picture] = ["link", "picture"].map((name) => 1 << note.styles.indexOf(name));
    if (this.#marks || this.#cards.isEmpty || !parts.some(({ style }) => style & link) || parts.some(({ style }) => style & picture)) return null;
    const { text } = note.lines[index];
    const [from, to] = [text.length - text.trimStart().length, text.trimEnd().length].map((at) => note.byteOf({ line: index, at }));
    const alone = note.linkAt(from);
    if (alone?.from !== from || alone.to !== to) return null;
    const near = this.#near ? [...this.#near].sort((a, b) => a - b) : null;
    const path = this.#cards.pathOf(from, near && near[0] <= to && near[1] >= from);
    return path ? { ...alone, path } : null;
  }

  /** The pictures of a line that can be loaded, with the first and the last of the parts where each one is written. One that the program has not is what a plugin says of it: another picture, or the `path` of a card, which has no room in a table. */
  #picturesIn(index, parts, looks) {
    const { note } = this;
    const [bit, mark, table] = ["picture", "mark", "table"].map((name) => 1 << note.styles.indexOf(name));
    if (!parts.some(({ style }) => style & bit)) return [];
    const [low, high] = this.#near ? [Math.min(...this.#near), Math.max(...this.#near)] : [1, 0];
    const pictures = [];
    let start = note.byteOf({ line: index, at: 0 });
    let next = start;
    for (const [i, { size, style }] of parts.entries()) {
      const end = start + size;
      for (const picture of pictures) if (picture.to > start && picture.from < end) picture.last = i;
      // Two that follow each other can share a part.
      for (next = Math.max(next, start); style & bit && next < end;) {
        const link = note.linkAt(next + 1);
        if (!link || link.to <= next) break;
        next = link.to;
        const isAway = low > high || high < link.from || low > link.to;
        const hasFailed = this.#failed.has(link.text);
        const own = hasFailed ? null : this.#pictureOf(link.text);
        const path = own || hasFailed || this.#marks || looks & table ? "" : this.#cards.pathOf(link.from + 1, !isAway);
        const found = own ?? this.#cards.pictureOf(path);
        pictures.push({ ...link, found: typeof found === "string" ? { src: found } : found, path, first: i, last: i, isAway });
      }
      start = end;
    }
    return pictures.filter(({ found, path }) => found || path).map((one) => {
      const words = one.first === one.last ? "" : parts.slice(one.first, one.last + 1).filter(({ hides, style }) => !hides && !(style & mark)).map((part) => part.text).join("");
      return { ...one, words };
    });
  }

  /** Between lines, as when the note gets the keys, a browser would compose outside of them. */
  #enter() {
    const { focusNode } = getSelection();
    if (focusNode === this.#root || focusNode?.parentNode === this.#root) this.#select();
  }

  #select() {
    const [anchor, head] = [this.note.anchor, this.note.head].map((byte) => {
      const { line, at } = this.note.placeOf(byte);
      return textAt(this.#lines[line], at);
    });
    getSelection().setBaseAndExtent(...anchor, ...head);
    this.#isPast = false;
    this.#isColumnLost = true;
  }

  /** Puts the selection of the core in the page, where the cursor can be seen. */
  #show() {
    this.#dress();
    this.#select();
    this.#scroll();
  }

  /** Where the cursor is in the window, or null if it is not in the note. */
  #cursor() {
    const { focusNode, focusOffset } = getSelection();
    if (!this.#root.contains(focusNode)) return null;
    const cursor = document.createRange();
    cursor.setStart(focusNode, focusOffset);
    return cursor.getClientRects()[0] ?? (focusNode.nodeType === Node.TEXT_NODE ? focusNode.parentElement : focusNode).getBoundingClientRect(); // a text that is not seen has none
  }

  /** Goes to the end of the row that is seen, or to its start. A sign, as the one of a list, is a box where the browser would stay. */
  #goToEdge(forward, extend) {
    const selection = getSelection();
    let sign = null;
    for (;;) {
      selection.modify(extend ? "extend" : "move", forward ? "forward" : "backward", "lineboundary");
      const before = sign;
      sign = selection.focusNode.parentElement;
      const beside = forward ? sign.nextSibling : sign.previousSibling;
      if (!beside || sign === before || getComputedStyle(sign).display !== "inline-block") break;
      // Chrome takes the place just beside it as one in it.
      const { line, at } = this.#placeOf(forward ? beside : sign, 0);
      const place = textAt(this.#lines[line], forward ? at + 1 : at - 1);
      if (extend) selection.extend(...place);
      else selection.collapse(...place);
    }
    this.#scroll();
  }

  /** The card that the cursor meets on its way up or down, where the browser would stop. */
  #cardBeside(down) {
    const line = this.#lines[this.note.placeOf(this.note.head).line - (down ? 0 : 1)];
    return line?.querySelector(":scope > .rubric-card");
  }

  /** Answers false if the browser has to do it, as at the two ends of the note and of what is seen. */
  #goUpOrDown(down, extend) {
    this.#take();
    const { note } = this;
    const cursor = this.#cursor();
    if (!cursor) return false;
    let y = down ? cursor.bottom + cursor.height / 2 : cursor.top - cursor.height / 2;
    const card = this.#cardBeside(down)?.getBoundingClientRect();
    if (card && down && y > card.top - cursor.height / 2) y = card.bottom + cursor.height;
    if (card && !down && y < card.bottom + cursor.height / 2) y = card.top - cursor.height / 2;
    const { offsetNode, offset } = document.caretPositionFromPoint(this.#column, y) ?? {};
    if (offsetNode === this.#root || offsetNode?.parentNode === this.#root) return false;
    const { line } = note.placeOf(note.head);
    // One that is higher than the window has the other line outside of it.
    const isFar = card && (y < 0 || y >= innerHeight) && this.#lines[line + (down ? 1 : -1)];
    const place = isFar ? { line: line + (down ? 1 : -1), at: 0 } : this.#placeOf(offsetNode, offset);
    if (!place) return false;
    const head = note.byteOf(this.#past(place, extend ? note.placeOf(note.anchor) : place));
    if (down ? head <= note.head : head >= note.head) return false;
    note.select(extend ? note.anchor : head, head);
    this.#show();
    return true;
  }

  /** Goes up or down in a table, into one or out of it, by its rows. Answers false where there is none. */
  #goInTable(down, extend) {
    this.#take();
    const { note } = this;
    const cursor = this.#cursor();
    const { line, at } = note.placeOf(note.head);
    const own = this.#lines[line];
    const step = down ? 1 : -1;
    let next = line + step;
    if (this.#lines[next]?.matches(".rubric-table.rubric-blank")) next += step; // its rule
    const target = this.#lines[next];
    const box = isRow(own) ? boxAt(own, at).box : null;
    if (!cursor || !box && !(target && isRow(target))) return false;
    const wordsOf = (node) => {
      const words = document.createRange();
      words.selectNodeContents(node);
      return words.getBoundingClientRect();
    };
    const { top, bottom } = wordsOf(box ?? own);
    // Between two lines of the same words the browser knows on which one the cursor is.
    if (down ? bottom > cursor.bottom + cursor.height / 2 : top < cursor.top - cursor.height / 2) return false;
    if (!target) {
      if (!extend) this.#draw(note.inTable(down ? LEAVE_DOWN : LEAVE_UP));
      return true;
    }
    const x = this.#column ?? cursor.left;
    let into = target;
    if (isRow(target)) {
      const boxes = [...target.querySelectorAll(":scope > .rubric-box")].filter((one) => !isLacking(one));
      const its = box ? [...own.querySelectorAll(":scope > .rubric-box")].indexOf(box) : boxes.findIndex((one) => x < one.getBoundingClientRect().right);
      into = boxes[its] ?? boxes.at(-1);
    }
    into.scrollIntoView({ block: "nearest" }); // no place out of the window can be found
    const { left, right } = into.getBoundingClientRect();
    const words = wordsOf(into);
    const y = down ? words.top + 5 : words.bottom - 5;
    const { offsetNode, offset } = document.caretPositionFromPoint(Math.max(left + 1, Math.min(x, right - 1)), y) ?? {};
    const place = into.contains(offsetNode) ? this.#placeOf(offsetNode, offset) : this.#placeOf(into, 0);
    const head = note.byteOf(this.#past(place, extend ? note.placeOf(note.anchor) : place));
    note.select(extend ? note.anchor : head, head);
    this.#show();
    return true;
  }

  #goToCell(box) {
    const row = box.parentNode;
    this.#draw(this.note.toCell(this.#lines.indexOf(row), [...row.querySelectorAll(":scope > .rubric-box")].indexOf(box)));
  }

  /** A press in a cell that its row lacks writes it. What was pressed can be drawn again by now, so it is found by its place. */
  #clickCell({ clientX, clientY }) {
    if (this.#stop.signal.aborted) return;
    const box = document.elementFromPoint(clientX, clientY)?.closest(".rubric-box");
    if (box && this.#root.contains(box) && isLacking(box) && this.note.anchor === this.note.head) this.#goToCell(box);
  }

  /** Does what a button of a table says for the cell of a box, and answers the box where the cursor is then. */
  #changeTable(box, what) {
    this.settle();
    if (!this.#lines.includes(box.parentNode)) return null;
    this.#root.focus({ preventScroll: true });
    this.#goToCell(box);
    this.#draw(this.note.inTable(what));
    const { line, at } = this.note.placeOf(this.note.head);
    const row = this.#lines[line];
    return isRow(row) ? boxAt(row, at).box : null;
  }

  /** A part that comes into view gets its real height some frames later, and moves what is below. */
  #scroll(frames = 3) {
    const cursor = this.#cursor();
    if (!cursor) return;
    let { top, bottom } = cursor;
    const row = this.#lines[this.note.placeOf(this.note.head).line];
    if (row.classList.contains("rubric-wide")) {
      const { left, right } = row.getBoundingClientRect();
      const beside = 12; // the space at the sides of a cell
      row.scrollLeft += Math.min(cursor.left - left - beside, Math.max(cursor.left - right + beside, 0));
    }
    let isFar = false;
    let isMoved = false;
    // What scrolls can be the root or something around it.
    for (let box = this.#root; box; box = box.parentElement) {
      const seen = box === document.scrollingElement ? { top: 0, bottom: innerHeight } : box.getBoundingClientRect();
      const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(box);
      const above = top - seen.top - (parseFloat(scrollPaddingTop) || 0);
      const below = bottom - seen.bottom + (parseFloat(scrollPaddingBottom) || 0);
      const by = Math.min(above, Math.max(below, 0));
      if (Math.abs(by) < 1) continue;
      isFar = true;
      const before = box.scrollTop;
      box.scrollTo({ top: before + by, behavior: "instant" });
      const moved = box.scrollTop - before;
      top -= moved;
      bottom -= moved;
      isMoved ||= Math.abs(moved) >= 1;
    }
    if (isFar && frames) requestAnimationFrame(() => this.#scroll(isMoved ? 3 : frames - 1));
  }

  #parts(lines) {
    const parts = document.createDocumentFragment();
    for (let i = 0; i < lines.length; i += PART) {
      const part = document.createElement("div");
      part.append(...lines.slice(i, i + PART));
      parts.append(part);
    }
    return parts;
  }

  #drawAll() {
    this.#lines = this.note.lines.map(drawLine);
    this.#root.replaceChildren(this.#parts(this.#lines));
  }

  /** Draws what an edit changed. One that is undone was already in line. */
  #draw(change, isUndone = false) {
    this.#redraw(change);
    if (change?.added && !isUndone) this.#redraw(this.note.align());
    this.#show();
    if (!change?.added) return;
    this.#onChange();
    this.#options.look(true);
  }

  #redraw(change) {
    if (change?.added) {
      const { first, removed, added } = change;
      const old = this.#lines.slice(first, first + removed);
      const lines = this.note.lines.slice(first, first + added).map(drawLine);
      const part = old[0].parentNode;
      const fresh = document.createDocumentFragment();
      const left = Math.max(...old.map((line) => this.#slid.get(line) ?? line.scrollLeft));
      for (const line of lines) {
        fresh.append(line);
        this.#slid.set(line, left);
      }
      old[0].before(fresh);
      for (const line of old) {
        const its = line.parentNode;
        line.remove();
        if (!its.firstChild) its.remove();
      }
      if (part.childElementCount > PART * 2) part.replaceWith(this.#parts([...part.children]));
      this.#lines = [...this.#lines.slice(0, first), ...lines, ...this.#lines.slice(first + removed)];
    }
  }

  /** What was in the page before something was composed, but the lines that the browser changed have to be drawn again. */
  #restore() {
    const { parts, lines } = this.#before;
    this.#before = null;
    this.#composing = false;
    const put = (node, its) => {
      if (node.childNodes.length !== its.length || its.some((child, i) => child !== node.childNodes[i])) node.replaceChildren(...its);
    };
    put(this.#root, parts);
    for (const [part, its] of lines) {
      put(part, [...its.keys()]);
      for (const [line, nodes] of its) put(line, nodes);
    }
  }

  /** When nothing is left in a line, Chrome can join it with the ones around, so these are drawn too. */
  #drawAround({ first, removed, added }, isUndone) {
    const above = Math.min(first, 1);
    const around = above + Math.min(this.note.lines.length - first - added, 1);
    this.#draw({ first: first - above, removed: removed + around, added: added + around }, isUndone);
  }

  /** Chrome drops a composition over several lines without a word, after it changed the page. */
  #recover() {
    if (!this.#composing) return;
    this.#restore();
    this.#drawAround(this.note.insert(""), true);
  }

  #input(event) {
    if (event.isComposing) return;
    // Safari corrects what is composed just before it ends, and Enter is for what is composed.
    if (this.#composing && /^insert(ReplacementText|Paragraph)$/.test(event.inputType)) return event.preventDefault();
    this.#recover();
    event.preventDefault();
    this.#take();
    const { note } = this;
    const type = event.inputType;
    if (type === "insertReplacementText") {
      const [range] = event.getTargetRanges();
      note.select(this.#byteOf(range.startContainer, range.startOffset), this.#byteOf(range.endContainer, range.endOffset));
    }
    if (type === "historyUndo") this.#draw(note.undo(), true);
    else if (type === "historyRedo") this.#draw(note.redo(), true);
    else if (type.startsWith("delete")) this.#draw(type === "deleteContentBackward" && this.#options.pair(ERASES) || note.erase(/Line/.test(type) ? LINE : /Word/.test(type) ? WORD : LETTER, type.endsWith("Forward")));
    else if (type === "insertLineBreak") this.#draw(note.inTable(BELOW) ?? note.insert("\n"));
    else if (type === "insertParagraph") {
      if (this.#isHeld || !this.#onEnter()) this.#draw(note.enter());
    }
    else {
      const text = event.data ?? event.dataTransfer?.getData("text/plain");
      const isTyped = type === "insertText" && [...text ?? ""].length === 1;
      if (type.startsWith("insert") && text) this.#draw(isTyped && this.#options.pair(text) || note.insert(text));
      const closed = isTyped && this.#options.pair(WROTE);
      if (closed) this.#draw(closed);
    }
  }

  #key(event) {
    this.#isHeld = event.altKey || event.ctrlKey || event.metaKey;
    if (event.isComposing || event.defaultPrevented) return; // the program can take a key before the note
    this.#recover();
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;
    const { note } = this;
    const command = isMac ? metaKey : ctrlKey;
    const letter = key.toLowerCase();
    const isUpOrDown = (key === "ArrowUp" || key === "ArrowDown") && !altKey && !ctrlKey && !metaKey;
    if (!isUpOrDown && key !== "Shift") this.#column = null;
    if (command && !altKey && (letter === "z" || letter === "y" && !isMac)) {
      event.preventDefault();
      this.#draw(shiftKey || letter === "y" ? note.redo() : note.undo(), true);
    } else if (key === "Enter" && shiftKey && event.keyCode !== 229) {
      // Safari says the same of it as of Enter alone. A key that ends what is composed is 229.
      event.preventDefault();
      this.#take();
      this.#draw(note.inTable(BELOW) ?? note.insert("\n"));
    } else if (key === "Tab" && !altKey && !ctrlKey && !metaKey) {
      this.#take();
      const change = note.inTable(shiftKey ? PREVIOUS : NEXT);
      if (!change) return;
      event.preventDefault();
      this.#draw(change);
    } else if (command && letter === "a") {
      // A browser leaves out the marks that hide at the two ends.
      event.preventDefault();
      note.move(ALL, false, false);
      note.move(ALL, true, true);
      this.#dress();
      this.#select();
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      // The core moves, because a browser and a window do not agree on what one emoji is.
      event.preventDefault();
      this.#take();
      this.#draw(note.move(isMac && metaKey ? LINE : (isMac ? altKey : ctrlKey) ? WORD : LETTER, key === "ArrowRight", shiftKey));
    } else if ((key === "Home" || key === "End") && !altKey && !ctrlKey && !metaKey) {
      event.preventDefault();
      this.#take();
      if (isRow(this.#lines[note.placeOf(note.head).line])) this.#draw(note.move(LINE, key === "End", shiftKey));
      else this.#goToEdge(key === "End", shiftKey);
    } else if (isUpOrDown) {
      if (this.#column === null) {
        this.#column = this.#cursor()?.left ?? null;
        this.#isColumnLost = false;
      }
      const down = key === "ArrowDown";
      if (this.#goInTable(down, shiftKey)) event.preventDefault();
      else if ((this.#isColumnLost || this.#cardBeside(down)) && this.#goUpOrDown(down, shiftKey)) event.preventDefault();
    }
  }

  /** What is dragged from the note itself is moved. */
  #drop(event) {
    event.preventDefault();
    const { note } = this;
    let at = this.#byteAt(event.clientX, event.clientY);
    // A table that is moved goes whole.
    if (this.#dragging) note.takeTables();
    const text = this.#dragging ? note.selected : event.dataTransfer.getData("text/plain");
    if (at === null) return;
    if (!this.#dragging && picturesOf(event.dataTransfer).length) {
      const [from, to] = [note.anchor, note.head].sort((a, b) => a - b);
      if (at >= from && at <= to) at = to;
      note.select(at, at);
      this.#show();
      this.#give(event.dataTransfer);
      return;
    }
    if (!text) return;
    if (this.#dragging) {
      const [from, to] = [note.anchor, note.head].sort((a, b) => a - b);
      if (at >= from && at <= to) return;
      this.#draw(note.erase(LETTER, false));
      if (at > to) at -= to - from;
    }
    note.select(at, at);
    this.#draw(note.insert(text));
    this.#root.focus();
  }

  /** Gives the pictures to the program, and answers whether there was one. What it answers is written where the cursor was, wherever that is by then. */
  #give(data) {
    const pictures = picturesOf(data);
    if (!this.#onPictures || !pictures.length) return false;
    this.#recover();
    this.#take();
    const { anchor, head } = this.note;
    if (anchor !== head) {
      const end = Math.max(anchor, head);
      this.note.select(end, end);
      this.#show();
    }
    this.#write(this.note.wait(), pictures);
    return true;
  }

  async #write(place, pictures) {
    let text = null;
    try {
      text = await this.#onPictures(pictures);
    } catch (error) {
      console.warn(`A picture was not kept: ${error?.message}`);
    }
    while (this.#composing) await new Promise((done) => setTimeout(done, 50));
    if (this.#stop.signal.aborted) return;
    const change = this.note.settle(place, text ?? "");
    if (!change?.added) return;
    this.#redraw(change);
    this.#redraw(this.note.align());
    // The keys can be in another part of the page by now.
    if (document.activeElement === this.#root) this.#show();
    else this.#dress();
    this.#onChange();
    this.#options.look(false);
  }

  #copy(event) {
    event.preventDefault();
    this.#take();
    if (this.note.anchor !== this.note.head) event.clipboardData.setData("text/plain", this.note.selected);
  }

  /** While something is composed the browser writes in the page alone, so what it wrote is taken when it ends. */
  #composed(data) {
    if (!this.#composing) return;
    const { note } = this;
    const { line } = note.placeOf(note.head);
    const { focusNode, focusOffset } = getSelection();
    // Safari takes an empty line out of the page and writes in its place, and it can write beside a line.
    // What is composed over a table that is taken whole goes where it was.
    if (note.takeTables() || !this.#isIn(line, focusNode)) {
      this.#restore();
      this.#drawAround(note.insert(data));
      return;
    }
    const cursor = this.#lettersBefore(line, focusNode, focusOffset);
    const before = [...note.lines[line].text];
    const after = [...this.#lines[line].textContent];
    const head = [...note.lines[line].text.slice(0, note.placeOf(note.head).at)].length;
    let start = 0;
    while (start < head && before[start] === after[start]) start++;
    let end = 0;
    while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end++;
    this.#restore();
    let change = null;
    const byteAt = (letters) => note.byteOf({ line, at: before.slice(0, letters).join("").length });
    if (before.join("") !== after.join("")) {
      note.select(byteAt(start), byteAt(before.length - end));
      change = note.insert(after.slice(start, after.length - end).join(""));
    }
    // A style that waited for it added its marks, and then the cursor is already between them.
    if (note.lines[line].text === after.join("")) {
      const at = note.byteOf({ line, at: cursor });
      note.select(at, at);
    }
    this.#drawAround(change?.added ? change : { first: line, removed: 1, added: 1 });
  }

  #lettersBefore(line, node, offset) {
    const before = document.createRange();
    before.setStart(this.#lines[line], 0);
    before.setEnd(node, offset);
    return before.toString().length;
  }
}
