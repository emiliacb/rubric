/** A note of the core, and a copy of its text in lines, which is what a page draws. If the core breaks, the note opens again from the copy. */
const DONE = 1;
const LOST = 0;
export const LETTER = 0, WORD = 1, LINE = 2, ALL = 3;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

function sizeOf(text) {
  let size = text.length;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0x7f) size += code > 0x7ff && (code < 0xd800 || code > 0xdfff) ? 2 : 1;
  }
  return size;
}

const lineOf = (text) => ({ text, size: sizeOf(text) });

export class Note {
  #module;
  #core;
  #id;
  #out;
  /** @type {{ text: string, size: number }[]} The size is in bytes and has no line break. */
  lines = [];
  anchor = 0;
  head = 0;

  /** @param {WebAssembly.Module} module */
  constructor(module, text) {
    this.#module = module;
    this.#open(text);
    const size = Number(this.#core.rubric_size(this.#id));
    this.lines = this.#read(0, size).split("\n").map(lineOf);
  }

  get text() {
    return this.lines.map((line) => line.text).join("\n");
  }

  get selected() {
    const from = this.placeOf(Math.min(this.anchor, this.head));
    const to = this.placeOf(Math.max(this.anchor, this.head));
    const lines = this.lines.slice(from.line, to.line + 1).map((line) => line.text);
    lines.push(lines.pop().slice(0, to.at));
    lines[0] = lines[0].slice(from.at);
    return lines.join("\n");
  }

  #open(text) {
    this.#core = new WebAssembly.Instance(this.#module).exports;
    this.#core.__wasm_call_ctors?.();
    this.#out = this.#core.blood_alloc(20, 16) >>> 0;
    this.#id = this.#with(text.toWellFormed(), (at, size) => this.#core.rubric_open(at, size));
  }

  #with(text, use) {
    const bytes = encoder.encode(text);
    const at = this.#core.blood_alloc(bytes.length || 1, 16) >>> 0;
    new Uint8Array(this.#core.memory.buffer).set(bytes, at);
    const result = use(at, bytes.length);
    this.#core.blood_free(at, bytes.length || 1);
    return result;
  }

  #read(from, size) {
    if (!size) return "";
    const at = this.#core.blood_alloc(size, 16) >>> 0;
    if (this.#core.rubric_read(this.#id, from, at, size) !== DONE) throw new Error("the core lost the note");
    const text = decoder.decode(new Uint8Array(this.#core.memory.buffer, at, size));
    this.#core.blood_free(at, size);
    return text;
  }

  /** Says which lines are other ones: from `first`, `removed` went away and `added` came. It is null if nothing was done. */
  #act(call) {
    try {
      const code = call(this.#core, this.#id, this.#out);
      if (code === LOST) throw new Error("the core lost the note");
      if (code !== DONE) return null;
      const [at, removed, added, anchor, head] = new Uint32Array(this.#core.memory.buffer, this.#out, 5);
      const change = removed || added ? this.#copy(at, removed, added) : { first: 0, removed: 0, added: 0 };
      this.anchor = anchor;
      this.head = head;
      return change;
    } catch (error) {
      console.error(error);
      this.#open(this.text);
      this.#core.rubric_select(this.#id, this.anchor, this.head, this.#out, 5);
      return null;
    }
  }

  #copy(at, removed, added) {
    const from = this.placeOf(at);
    const to = this.placeOf(at + removed);
    const text = this.lines[from.line].text.slice(0, from.at) + this.#read(at, added) + this.lines[to.line].text.slice(to.at);
    const lines = text.split("\n").map(lineOf);
    const count = to.line - from.line + 1;
    if (count === lines.length) for (const [i, line] of lines.entries()) this.lines[from.line + i] = line;
    else this.lines = [...this.lines.slice(0, from.line), ...lines, ...this.lines.slice(to.line + 1)];
    return { first: from.line, removed: count, added: lines.length };
  }

  /** The line of a byte, and the place in it as JavaScript counts. */
  placeOf(byte) {
    let line = 0;
    while (line < this.lines.length - 1 && byte > this.lines[line].size) byte -= this.lines[line++].size + 1;
    const { text, size } = this.lines[line];
    if (size === text.length) return { line, at: byte };
    let at = 0;
    while (byte > 0) {
      const letter = String.fromCodePoint(text.codePointAt(at));
      byte -= sizeOf(letter);
      at += letter.length;
    }
    return { line, at };
  }

  byteOf({ line, at }) {
    let byte = 0;
    for (let i = 0; i < line; i++) byte += this.lines[i].size + 1;
    return byte + sizeOf(this.lines[line].text.slice(0, at));
  }

  insert(text) {
    return this.#act((core, id, out) => this.#with(text.toWellFormed(), (at, size) => core.rubric_insert(id, at, size, out, 5)));
  }
  select(anchor, head) {
    return this.#act((core, id, out) => core.rubric_select(id, anchor, head, out, 5));
  }
  move(unit, forward, extend) {
    return this.#act((core, id, out) => core.rubric_move(id, unit, forward, extend, out, 5));
  }
  erase(unit, forward) {
    return this.#act((core, id, out) => core.rubric_erase(id, unit, forward, out, 5));
  }
  undo() {
    return this.#act((core, id, out) => core.rubric_undo(id, out, 5));
  }
  redo() {
    return this.#act((core, id, out) => core.rubric_redo(id, out, 5));
  }
}
