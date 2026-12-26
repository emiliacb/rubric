/** The editor in a page. The browser gives the cursor, the selection and what the keyboard composes; the core has the text, and what is seen is drawn again from it. */
import { LETTER, LINE, Note, WORD } from "./note.js";

const PART = 100; // lines drawn together, so the browser skips the ones that are not seen
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

function drawLine({ text }) {
  const line = document.createElement("div");
  line.append(text || document.createElement("br"));
  return line;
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
  #composing = false;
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
    this.#lines = note.lines.map(drawLine);
    this.#drawAll();
    const on = (target, type, does) => target.addEventListener(type, does, { signal: this.#stop.signal });
    on(document, "selectionchange", () => this.#composing || this.#take());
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
    on(root, "dragend", () => { this.#dragging = false; });
    on(root, "drop", (event) => this.#drop(event));
    on(root, "compositionstart", () => {
      this.#take();
      this.#composing = true;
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

  /** Puts the selection of the core in the page, where the cursor can be seen. */
  #show() {
    const [anchor, head] = [this.note.anchor, this.note.head].map((byte) => {
      const { line, at } = this.note.placeOf(byte);
      return this.note.lines[line].text ? [this.#lines[line].firstChild, at] : [this.#lines[line], 0];
    });
    getSelection().setBaseAndExtent(...anchor, ...head);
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
    for (const [i, line] of this.note.lines.entries()) if (this.#lines[i].textContent !== line.text) this.#lines[i] = drawLine(line);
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

  #input(event) {
    if (event.isComposing) return;
    if (this.#composing) {
      // Chrome drops a composition over several lines without a word, after it changed the page.
      this.#composing = false;
      this.#drawAll();
      this.#show();
    }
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
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;
    const { note } = this;
    const command = isMac ? metaKey : ctrlKey;
    const letter = key.toLowerCase();
    if (command && !altKey && (letter === "z" || letter === "y" && !isMac)) {
      event.preventDefault();
      this.#draw(shiftKey || letter === "y" ? note.redo() : note.undo());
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
    if (note.anchor !== note.head) {
      this.#drawAll();
      this.#draw(note.insert(data));
      return;
    }
    const { line } = note.placeOf(note.head);
    const { focusNode, focusOffset } = getSelection();
    const cursor = this.#byteOfWritten(line, focusNode, focusOffset);
    const before = [...note.lines[line].text];
    const after = [...this.#lines[line].textContent];
    let start = 0;
    while (start < before.length && before[start] === after[start]) start++;
    let end = 0;
    while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end++;
    const byteAt = (letters) => note.byteOf({ line, at: before.slice(0, letters).join("").length });
    note.select(byteAt(start), byteAt(before.length - end));
    const change = note.insert(after.slice(start, after.length - end).join(""));
    const at = note.byteOf({ line, at: cursor });
    note.select(at, at);
    this.#draw(change?.added ? change : { first: line, removed: 1, added: 1 });
  }

  #byteOfWritten(line, node, offset) {
    const before = document.createRange();
    before.setStart(this.#lines[line], 0);
    before.setEnd(node, offset);
    return before.toString().length;
  }
}
