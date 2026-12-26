/** The editor in a page. The browser gives the cursor, the selection and what the keyboard composes; the core has the text, and what is seen is drawn again from it. */
import { ALL, LETTER, LINE, Note, WORD } from "./note.js";

const PART = 100; // lines drawn together, so the browser skips the ones that are not seen
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

function drawLine({ text }) {
  const line = document.createElement("div");
  line.append(text || document.createElement("br"));
  return line;
}

function drawPart({ text, style }, names) {
  if (!style) return document.createTextNode(text);
  const part = document.createElement("span");
  part.className = names(style);
  part.append(text);
  return part;
}

/** The text of a line where a place is, and the place in it. It is never one that is hidden, where a cursor cannot be. */
function textAt(line, at) {
  const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let last = [line, 0];
  while (texts.nextNode()) {
    const { data, parentNode } = texts.currentNode;
    const isHidden = parentNode !== line && parentNode.classList.contains("hidden");
    if (!isHidden || last[0] === line) last = [texts.currentNode, Math.max(0, Math.min(at, data.length))];
    if (at <= data.length && !isHidden) break;
    at -= data.length;
  }
  return last;
}

/** @param {{ core: string | URL, text?: string, onChange?: () => void }} options `core` is the address of rubric.wasm. */
export async function createEditor(root, { core, text = "", onChange = () => {} }) {
  const module = await WebAssembly.compileStreaming(fetch(core));
  return new Editor(root, new Note(module, text), onChange);
}

export class Editor {
  #root;
  #onChange;
  #lines = [];
  /** Which parts are near what is seen. Only these are drawn with their styles. */
  #seen = new Map();
  /** What each line has drawn: its styles, and its parts. */
  #looks = new WeakMap();
  /** The selection whose marks are seen. It waits while the mouse is pressed, so that what is under it does not move. */
  #near = null;
  #pressing = false;
  #composing = false;
  /** The parts, and the lines of the one where something is composed, as they were before. */
  #before;
  #dragging = false;
  #stop = new AbortController();

  constructor(root, note, onChange) {
    this.#root = root;
    this.#onChange = onChange;
    this.note = note;
    root.classList.add("rubric");
    root.contentEditable = "true";
    root.role = "textbox";
    root.ariaMultiLine = "true";
    this.#drawAll();
    this.#dress();
    const on = (target, type, does) => target.addEventListener(type, does, { signal: this.#stop.signal });
    on(document, "selectionchange", () => {
      if (this.#composing) return;
      this.#take();
      this.#dress();
      if (!this.#pressing) this.#enter();
    });
    on(root, "focus", () => this.#dress());
    on(root, "blur", () => this.#dress());
    on(root, "pointerdown", () => { this.#pressing = true; });
    for (const type of ["pointerup", "pointercancel"]) {
      on(document, type, () => {
        this.#pressing = false;
        this.#dress();
      });
    }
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
    on(root, "drop", (event) => this.#drop(event));
    on(root, "compositionstart", () => {
      this.#recover();
      this.#take();
      this.#enter();
      this.#composing = true;
      const part = this.#lines[note.placeOf(note.head).line].parentNode;
      this.#before = { parts: [...root.children], part, lines: [...part.children] };
    });
    on(root, "compositionend", (event) => this.#composed(event.data));
  }

  close() {
    this.#stop.abort();
    this.#root.contentEditable = "false";
  }

  #byteOf(node, offset) {
    if (!node || !this.#root.contains(node)) return null;
    if (node === this.#root || node.parentNode === this.#root) {
      // Between lines, as when a browser selects all of it.
      const next = node.childNodes[offset];
      if (next) return this.#byteOf(next, 0);
      return this.#byteOf(node.lastChild, node.lastChild.childNodes.length);
    }
    let line = node;
    while (line.parentNode.parentNode !== this.#root) line = line.parentNode;
    const index = this.#lines.indexOf(line);
    if (index < 0) return null;
    const before = document.createRange();
    before.setStart(line, 0);
    before.setEnd(node, offset);
    return this.note.byteOf({ line: index, at: before.toString().length });
  }

  /** Takes the selection of the page to the core. */
  #take() {
    const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection();
    const anchor = this.#byteOf(anchorNode, anchorOffset);
    const head = this.#byteOf(focusNode, focusOffset);
    if (anchor !== null && head !== null) this.note.select(anchor, head);
  }

  /** Draws the styles of the lines that are seen, and hides their marks or shows them. */
  #dress() {
    const { note } = this;
    if (document.activeElement !== this.#root) this.#near = null;
    else if (!this.#pressing) this.#near = [note.anchor, note.head];
    let first = 0;
    let isLost = false;
    for (const part of this.#root.children) {
      const count = part.childElementCount;
      if (this.#isSeen(part)) for (const [i, look] of note.look(first, count, this.#near).entries()) isLost = this.#dressLine(this.#lines[first + i], look) || isLost;
      first += count;
    }
    if (isLost && !this.#composing && document.activeElement === this.#root) this.#select();
  }

  #isSeen(part) {
    if (!this.#seen.has(part)) {
      const { top, bottom } = part.getBoundingClientRect();
      const { top: start, bottom: end } = this.#root.getBoundingClientRect();
      this.#seen.set(part, bottom >= start && top <= end);
    }
    return this.#seen.get(part);
  }

  /** Answers whether the cursor may have been lost, because its text was drawn again. */
  #dressLine(line, { style, parts }) {
    const names = (bits) => this.note.styles.filter((_, i) => bits & 1 << i).join(" ");
    const key = `${style} ${parts.map((part) => `${part.text.length} ${part.style}`)}`;
    const old = this.#looks.get(line);
    const isNew = old ? old !== key : style || parts.some((part) => part.style);
    if (isNew) {
      line.className = names(style);
      if (parts.length) line.replaceChildren(...parts.map((part) => drawPart(part, names)));
    }
    this.#looks.set(line, key);
    for (const [i, { style: has, hides }] of parts.entries()) if (has) line.childNodes[i].classList.toggle("hidden", hides);
    line.classList.toggle("blank", parts.length > 0 && parts.every(({ hides }) => hides));
    return isNew;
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
  }

  /** Puts the selection of the core in the page, where the cursor can be seen. */
  #show() {
    this.#dress();
    this.#select();
    this.#scroll();
  }

  #scroll() {
    const { focusNode, focusOffset } = getSelection();
    if (!this.#root.contains(focusNode)) return;
    const cursor = document.createRange();
    cursor.setStart(focusNode, focusOffset);
    const { top, bottom } = cursor.getClientRects()[0] ?? focusNode.getBoundingClientRect();
    const seen = this.#root.getBoundingClientRect();
    const by = Math.min(top - seen.top, Math.max(bottom - seen.bottom, 0));
    if (Math.abs(by) < 1) return;
    this.#root.scrollTop += by;
    requestAnimationFrame(() => this.#scroll()); // the parts that come into view get their real height, and move what is below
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

  #draw(change) {
    if (change?.added) {
      const { first, removed, added } = change;
      const old = this.#lines.slice(first, first + removed);
      const lines = this.note.lines.slice(first, first + added).map(drawLine);
      const part = old[0].parentNode;
      const fresh = document.createDocumentFragment();
      for (const line of lines) fresh.append(line);
      old[0].before(fresh);
      for (const line of old) {
        const its = line.parentNode;
        line.remove();
        if (!its.firstChild) its.remove();
      }
      if (part.childElementCount > PART * 2) part.replaceWith(this.#parts([...part.children]));
      this.#lines = [...this.#lines.slice(0, first), ...lines, ...this.#lines.slice(first + removed)];
    }
    this.#show();
    if (change?.added) this.#onChange();
  }

  /** Chrome drops a composition over several lines without a word, after it changed the page. */
  #recover() {
    if (!this.#composing) return;
    this.#composing = false;
    this.#drawAll();
    this.#draw(this.note.insert(""));
  }

  #input(event) {
    if (event.isComposing) return;
    if (this.#composing && event.inputType === "insertReplacementText") return event.preventDefault(); // Safari corrects what is composed just before it ends
    this.#recover();
    event.preventDefault();
    this.#take();
    const { note } = this;
    const type = event.inputType;
    if (type === "insertReplacementText") {
      const [range] = event.getTargetRanges();
      note.select(this.#byteOf(range.startContainer, range.startOffset), this.#byteOf(range.endContainer, range.endOffset));
    }
    if (type === "historyUndo") this.#draw(note.undo());
    else if (type === "historyRedo") this.#draw(note.redo());
    else if (type.startsWith("delete")) this.#draw(note.erase(/Line/.test(type) ? LINE : /Word/.test(type) ? WORD : LETTER, type.endsWith("Forward")));
    else {
      const text = /^insert(Paragraph|LineBreak)$/.test(type) ? "\n" : event.data ?? event.dataTransfer?.getData("text/plain");
      if (type.startsWith("insert") && text) this.#draw(note.insert(text));
    }
  }

  #key(event) {
    if (event.isComposing) return;
    this.#recover();
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;
    const { note } = this;
    const command = isMac ? metaKey : ctrlKey;
    const letter = key.toLowerCase();
    if (command && !altKey && (letter === "z" || letter === "y" && !isMac)) {
      event.preventDefault();
      this.#draw(shiftKey || letter === "y" ? note.redo() : note.undo());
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
      note.move(isMac && metaKey ? LINE : (isMac ? altKey : ctrlKey) ? WORD : LETTER, key === "ArrowRight", shiftKey);
      this.#show();
    }
  }

  /** What is dragged from the note itself is moved. */
  #drop(event) {
    event.preventDefault();
    const { note } = this;
    const { offsetNode, offset } = document.caretPositionFromPoint(event.clientX, event.clientY) ?? {};
    let at = this.#byteOf(offsetNode, offset);
    const text = this.#dragging ? note.selected : event.dataTransfer.getData("text/plain");
    if (at === null || !text) return;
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

  #copy(event) {
    event.preventDefault();
    this.#take();
    if (this.note.anchor !== this.note.head) event.clipboardData.setData("text/plain", this.note.selected);
  }

  /** While something is composed the browser writes in the page alone, so what it wrote is taken when it ends. */
  #composed(data) {
    this.#composing = false;
    const { note } = this;
    const { line } = note.placeOf(note.head);
    // Safari takes an empty line out of the page, and writes in its place.
    if (note.anchor !== note.head || !this.#root.contains(this.#lines[line])) {
      this.#drawAll();
      this.#draw(note.insert(data));
      return;
    }
    const { focusNode, focusOffset } = getSelection();
    const cursor = this.#byteOfWritten(line, focusNode, focusOffset);
    const before = [...note.lines[line].text];
    const after = [...this.#lines[line].textContent];
    const head = [...note.lines[line].text.slice(0, note.placeOf(note.head).at)].length;
    let start = 0;
    while (start < head && before[start] === after[start]) start++;
    let end = 0;
    while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end++;
    const byteAt = (letters) => note.byteOf({ line, at: before.slice(0, letters).join("").length });
    if (before.join("") !== after.join("")) {
      note.select(byteAt(start), byteAt(before.length - end));
      note.insert(after.slice(start, after.length - end).join(""));
    }
    const at = note.byteOf({ line, at: cursor });
    note.select(at, at);
    // When nothing is left in a line, Chrome can take it out of its part, write beside it, or join it with the ones around.
    const { parts, part, lines } = this.#before;
    if ([...this.#root.childNodes].some((child, i) => child !== parts[i]) || !part.isConnected) this.#root.replaceChildren(...parts);
    part.replaceChildren(...lines);
    const first = Math.max(line - 1, 0);
    const count = Math.min(line + 2, note.lines.length) - first;
    this.#draw({ first, removed: count, added: count });
  }

  #byteOfWritten(line, node, offset) {
    const before = document.createRange();
    before.setStart(this.#lines[line], 0);
    before.setEnd(node, offset);
    return before.toString().length;
  }
}
