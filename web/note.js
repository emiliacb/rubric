/** A note of the core, and a copy of its text in lines, which is what a page draws. If the core breaks, the note opens again from the copy. */
const DONE = 1;
const LOST = 0;
const HIDDEN = 1 << 31;
export const LETTER = 0, WORD = 1, LINE = 2, ALL = 3;
/** What `inTable` does, as `rubric_in_table` has it. */
export const NEXT = 0, PREVIOUS = 1, BELOW = 2, LEAVE_DOWN = 3, LEAVE_UP = 4, ADD_ROW = 5, ADD_COLUMN = 6, REMOVE_ROW = 7, REMOVE_COLUMN = 8;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export function sizeOf(text) {
  let size = text.length;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0x7f) size += code > 0x7ff && (code < 0xd800 || code > 0xdfff) ? 2 : 1;
  }
  return size;
}

/** Texts as the core reads the ones of a plugin: each one with a byte after it that no text has. */
function fieldsOf(texts) {
  if (texts.some((text) => typeof text !== "string")) throw new TypeError("something that has to be a text is not");
  const fields = texts.map((text) => encoder.encode(text));
  const all = new Uint8Array(fields.reduce((sum, { length }) => sum + length + 1, 0)).fill(0xff);
  let at = 0;
  for (const field of fields) {
    all.set(field, at);
    at += field.length + 1;
  }
  return all;
}

/** Where a place in bytes is as JavaScript counts. */
function placeIn({ text, size }, byte) {
  if (size === text.length) return byte;
  let at = 0;
  while (byte > 0) {
    const letter = String.fromCodePoint(text.codePointAt(at));
    byte -= sizeOf(letter);
    at += letter.length;
  }
  return at;
}

/** The keys of `pair` that are not a letter, as `core/pairs.blood` has them. */
export const [WROTE, ERASES, LEAVES] = [0, 8, 13];

/** The line breaks as the core writes them, in one byte. */
const BREAKS = { 0x0a: "\n", 0x0d: "\r", 0xff: "\r\n" };

export class Note {
  #module;
  #core;
  #id;
  #out;
  /** @type {{ text: string, size: number, end: string }[]} The size is in bytes and has no line break. `end` is the line break, or nothing in the last line. */
  lines = [];
  anchor = 0;
  head = 0;
  /** The names of the styles, from the lowest bit on. */
  styles = [];
  /** Whether the tables are drawn with their cells, so that a key stays in the one of the cursor. */
  hasCells = false;

  /** @param {WebAssembly.Module} module */
  constructor(module, text) {
    this.#module = module;
    this.open(text);
    const names = this.#core.rubric_styles(0, 0);
    this.styles = decoder.decode(this.#fill(names, (at) => this.#core.rubric_styles(at, names))).split(" ");
  }

  /** The text with its line breaks as they were. */
  get text() {
    return this.lines.map(({ text, end }, i) => {
      // An edit can leave together two that would be read as one, so the second one is written whole.
      const isHalf = end === "\n" && text === "" && this.lines[i - 1]?.end === "\r";
      return text + (isHalf ? "\r\n" : end);
    }).join("");
  }

  get selected() {
    const { from: start, to: end } = this.#taken();
    const [from, to] = [start, end].map((byte) => this.placeOf(byte));
    const lines = this.lines.slice(from.line, to.line + 1).map((line) => line.text);
    lines.push(lines.pop().slice(0, to.at));
    lines[0] = lines[0].slice(from.at);
    return lines.join("\n");
  }

  /** The two ends of what is selected, and whether a table is in it whole. A table with its cells drawn that has all the words of its first and of its last cell in it is taken whole, with what is around its words. */
  #taken() {
    const ends = [this.anchor, this.head].sort((a, b) => a - b);
    let [from, to] = ends;
    let hasTable = false;
    if (!this.hasCells || from === to) return { from, to, hasTable };
    for (const end of ends) {
      const table = this.#tableOf(this.placeOf(end).line);
      if (!table || ends[0] > table.open || ends[1] < table.close) continue;
      // In a table of one cell its words are only words.
      if (table.isOneCell && (ends[0] > table.from || ends[1] < table.to)) continue;
      hasTable = true;
      from = Math.min(from, table.from);
      to = Math.max(to, table.to);
    }
    return { from, to, hasTable };
  }

  /** The table of a line, or null: where it starts and ends, and where the words of its first cell start and the ones of its last cell end. */
  #tableOf(line) {
    const bit = (name) => 1 << this.styles.indexOf(name);
    const is = (one, name) => one >= 0 && one < this.lines.length && (this.look(one, 1, null)[0].style & bit(name)) !== 0;
    if (!is(line, "table")) return null;
    let first = line;
    while (first > 0 && !is(first, "header")) first--;
    let last = line;
    while (is(last + 1, "table")) last++;
    // The rule has no cells, and can be the last line.
    const lastRow = this.cellsOf(last).length ? last : first;
    const [head, tail] = [this.cellsOf(first), this.cellsOf(lastRow)];
    if (!head.length || !tail.length) return null;
    // An empty cell has no words, so any place in it has all of them.
    const [start, end] = [head[0], tail.at(-1)];
    return {
      from: this.byteOf({ line: first, at: 0 }),
      to: this.byteOf({ line: last, at: this.lines[last].text.length }),
      open: this.byteOf({ line: first, at: 0 }) + (start.from < start.to ? start.from : start.end),
      close: this.byteOf({ line: lastRow, at: 0 }) + (end.from < end.to ? end.to : end.start),
      isOneCell: first === lastRow && head.length === 1,
    };
  }

  /** Selects all of each table that what is selected takes whole, and answers whether there is one. */
  takeTables() {
    const { from, to, hasTable } = this.#taken();
    if (!hasTable) return false;
    this.select(...(this.anchor < this.head ? [from, to] : [to, from]));
    return true;
  }

  /** Another text, with nothing to undo. */
  open(text) {
    this.#open(text);
    this.lines = this.#readLines(0, Number(this.#core.rubric_size(this.#id)));
    this.anchor = this.head = 0;
  }

  #open(text) {
    this.#core = new WebAssembly.Instance(this.#module).exports;
    this.#core.__wasm_call_ctors?.();
    this.#out = this.#core.blood_alloc(20, 16) >>> 0;
    this.#id = this.#with(text.toWellFormed(), (at, size) => this.#core.rubric_open(at, size));
  }

  #with(text, use) {
    const bytes = typeof text === "string" ? encoder.encode(text) : text;
    const at = this.#core.blood_alloc(bytes.length || 1, 16) >>> 0;
    new Uint8Array(this.#core.memory.buffer).set(bytes, at);
    const result = use(at, bytes.length);
    this.#core.blood_free(at, bytes.length || 1);
    return result;
  }

  /** What a call of the core writes in `size` bytes. */
  #fill(size, use) {
    const at = this.#core.blood_alloc(size, 16) >>> 0;
    use(at);
    const bytes = new Uint8Array(this.#core.memory.buffer, at, size).slice();
    this.#core.blood_free(at, size);
    return bytes;
  }

  #read(from, size) {
    if (!size) return new Uint8Array();
    return this.#fill(size, (at) => {
      if (this.#core.rubric_read(this.#id, from, at, size) !== DONE) throw new Error("the core lost the note");
    });
  }

  #readLines(from, size) {
    const bytes = this.#read(from, size);
    const lines = [];
    let start = 0;
    for (let at = 0; at <= size; at++) {
      const end = at === size ? "" : BREAKS[bytes[at]];
      if (end === undefined) continue;
      lines.push({ text: decoder.decode(bytes.subarray(start, at)), size: at - start, end });
      start = at + 1;
    }
    return lines;
  }

  /**
   * How `count` lines look from `first` on. The marks that `near` touches are seen, and with no `near` none is.
   * @returns {{ style: number, parts: { text: string, size: number, style: number, hides: boolean }[] }[]} The size is in bytes.
   */
  look(first, count, near) {
    try {
      const look = this.#core[this.hasCells ? "rubric_look_in_cells" : "rubric_look"];
      const numbers = this.#numbers((at, room) => look(this.#id, first, count, near ? Math.min(...near) : 1, near ? Math.max(...near) : 0, at, room));
      if (!numbers.length) throw new Error("the core lost the note");
      let next = 0;
      return this.lines.slice(first, first + count).map((line) => {
        const [style, size] = numbers.subarray(next, next += 2);
        let byte = 0;
        let from = 0;
        const parts = Array.from({ length: size }, () => {
          const [bytes, bits] = numbers.subarray(next, next += 2);
          const to = placeIn(line, byte += bytes);
          const text = line.text.slice(from, from = to);
          return { text, size: bytes, style: bits & ~HIDDEN, hides: (bits & HIDDEN) !== 0 };
        });
        return { style, parts };
      });
    } catch (error) {
      this.#openAgain(error);
      return this.lines.slice(first, first + count).map(({ text, size }) => ({ style: 0, parts: [{ text, size, style: 0, hides: false }] }));
    }
  }

  /** The bytes of a line where each cell of a row starts, where its words start and end, and where it ends. A line that is no row has none. */
  cellsOf(line) {
    const start = this.byteOf({ line, at: 0 });
    try {
      const numbers = this.#numbers((at, room) => this.#core.rubric_cells(this.#id, start, at, room));
      return Array.from({ length: numbers.length / 4 }, (_, i) => {
        const [first, from, to, end] = numbers.subarray(i * 4, i * 4 + 4).map((place) => place - start);
        return { start: first, from, to, end };
      });
    } catch (error) {
      this.#openAgain(error);
      return [];
    }
  }

  /** Asks for numbers until they fit. */
  #numbers(ask) {
    let size = 0;
    let room = 1000;
    for (;;) {
      const bytes = this.#fill(room * 4, (at) => { size = ask(at, room) >>> 0; });
      if (size <= room) return new Uint32Array(bytes.buffer, 0, size);
      room = size;
    }
  }

  /** The link that a byte touches: where it starts and ends, and the text that it leads to. */
  linkAt(byte) {
    try {
      let code;
      const places = this.#fill(16, (at) => { code = this.#core.rubric_link(this.#id, byte, at, 4); });
      if (code !== DONE) return null;
      const [from, to, start, end] = new Uint32Array(places.buffer);
      return { from, to, text: decoder.decode(this.#read(start, end - start)) };
    } catch (error) {
      this.#openAgain(error);
      return null;
    }
  }

  /** What a manifest says of one space, as `question`, `choose` and `cardPath` take it. It throws why if it cannot be used. */
  manifestOf({ name, address }, space) {
    const manifest = fieldsOf([name, address, ...space.flatMap(({ starts, ends = "", route }) => [starts, ends, route])]);
    let code;
    const why = this.#fill(200, (out) => { code = this.#with(manifest, (at, size) => this.#core.rubric_check(at, size, out, 200)); });
    if (code !== DONE) throw new Error(`The plugin ${name} cannot be added: ${decoder.decode(why.subarray(0, Math.max(code - 1, 0)))}`);
    return manifest;
  }

  /** The path that a plugin is asked where the cursor is, or nothing. */
  question(manifest) {
    return this.#path((core, id, out, room) => this.#with(manifest, (at, size) => core.rubric_question(id, at, size, out, room)));
  }

  /** The path that a plugin is asked for the card of the link that a byte touches, or nothing. */
  cardPath(manifest, byte) {
    return this.#path((core, id, out, room) => this.#with(manifest, (at, size) => core.rubric_card(id, byte, at, size, out, room)));
  }

  #path(call) {
    try {
      let room = 1000;
      for (;;) {
        let size = 0;
        const path = this.#fill(room, (out) => { size = call(this.#core, this.#id, out, room); });
        if (size <= room) return decoder.decode(path.subarray(0, size));
        room = size;
      }
    } catch (error) {
      this.#openAgain(error);
      return "";
    }
  }

  /** The options of an answer. It throws if any of them is wrong. */
  optionsOf(answer) {
    const options = answer.map(({ title, text = "", insert = title, post = "" }) => ({ title, text, insert, post }));
    if (options.some(({ post }) => typeof post !== "string")) throw new Error("an option is wrong");
    const count = this.#with(fieldsOf(options.flatMap(({ title, text, insert }) => [title, text, insert])), (at, size) => this.#core.rubric_options(at, size));
    if (!count) throw new Error("an option is wrong");
    return options.slice(0, count - 1);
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
      this.#openAgain(error);
      return null;
    }
  }

  #openAgain(error) {
    console.error(error);
    this.#open(this.text);
    this.#core.rubric_select(this.#id, this.anchor, this.head, this.#out, 5);
  }

  #copy(at, removed, added) {
    const from = this.placeOf(at);
    const to = this.placeOf(at + removed);
    const lines = this.#readLines(at, added);
    const first = lines[0];
    first.text = this.lines[from.line].text.slice(0, from.at) + first.text;
    first.size = sizeOf(first.text);
    const last = lines.at(-1);
    last.text += this.lines[to.line].text.slice(to.at);
    last.size = sizeOf(last.text);
    last.end = this.lines[to.line].end;
    const count = to.line - from.line + 1;
    if (count === lines.length) for (const [i, line] of lines.entries()) this.lines[from.line + i] = line;
    else this.lines = [...this.lines.slice(0, from.line), ...lines, ...this.lines.slice(to.line + 1)];
    return { first: from.line, removed: count, added: lines.length };
  }

  /** The line of a byte, and the place in it as JavaScript counts. */
  placeOf(byte) {
    let line = 0;
    while (line < this.lines.length - 1 && byte > this.lines[line].size) byte -= this.lines[line++].size + 1;
    return { line, at: placeIn(this.lines[line], byte) };
  }

  byteOf({ line, at }) {
    let byte = 0;
    for (let i = 0; i < line; i++) byte += this.lines[i].size + 1;
    return byte + sizeOf(this.lines[line].text.slice(0, at));
  }

  insert(text) {
    // A table that is taken whole has no cell where the words could stay.
    const inCells = !this.takeTables() && this.hasCells;
    return this.#act((core, id, out) => this.#with(text.toWellFormed(), (at, size) => core[inCells ? "rubric_insert_in_cell" : "rubric_insert"](id, at, size, out, 5)));
  }
  enter() {
    return this.inTable(BELOW) ?? this.#act((core, id, out) => core.rubric_enter(id, out, 5));
  }
  /** Goes to another cell, or changes the rows or the columns. It is null if the cursor is not in a table with its cells drawn. */
  inTable(what) {
    // Enter writes over a table that is taken whole, as the other keys do.
    if (what === BELOW && this.takeTables()) return null;
    return this.hasCells ? this.#act((core, id, out) => core.rubric_in_table(id, what, out, 5)) : null;
  }
  /** Goes to a cell of a row, and writes it if the row has not so many. */
  toCell(line, column) {
    return this.#act((core, id, out) => core.rubric_to_cell(id, this.byteOf({ line, at: 0 }), column, out, 5));
  }
  /** Puts the columns of the table of the cursor in line, as a part of the last edit. */
  align() {
    return this.hasCells ? this.#act((core, id, out) => core.rubric_align(id, out, 5)) : null;
  }
  replace(from, to, text) {
    return this.#act((core, id, out) => this.#with(text.toWellFormed(), (at, size) => core.rubric_replace(id, from, to, at, size, out, 5)));
  }
  /** Gives a style to what is selected, or takes it away. */
  format(style) {
    return this.#act((core, id, out) => this.#with(style, (at, size) => core.rubric_format(id, at, size, out, 5)));
  }
  /** The names of the styles that all that is selected has. */
  now() {
    try {
      let code;
      const found = this.#fill(4, (at) => { code = this.#core.rubric_now(this.#id, at, 1); });
      if (code !== DONE) throw new Error("the core lost the note");
      const [bits] = new Uint32Array(found.buffer);
      return this.styles.filter((_, i) => bits & 1 << i);
    } catch (error) {
      this.#openAgain(error);
      return [];
    }
  }
  /** Does what a key does beside what a plugin starts and ends, or nothing if it is as any other key. The key is `WROTE`, `ERASES`, `LEAVES` or a letter. */
  pair(manifest, key) {
    return this.#act((core, id, out) => this.#with(manifest, (at, size) => core.rubric_pair(id, typeof key === "string" ? key.codePointAt(0) : key, at, size, out, 5)));
  }
  choose(manifest, text) {
    return this.#act((core, id, out) => this.#with(manifest, (from, length) => this.#with(text, (at, size) => core.rubric_choose(id, from, length, at, size, out, 5))));
  }
  /** Keeps the place of the cursor for what `settle` writes later. It is lost if the note is opened again. */
  wait() {
    let number = LOST;
    try {
      number = this.#core.rubric_wait(this.#id);
      if (number === LOST) throw new Error("the core lost the note");
    } catch (error) {
      this.#openAgain(error);
    }
    return { core: this.#core, number };
  }
  /** Writes in a place that waited, and the cursor stays in its words. */
  settle({ core: its, number }, text) {
    if (its !== this.#core) return null;
    return this.#act((core, id, out) => this.#with(text.toWellFormed(), (at, size) => core.rubric_settle(id, number, at, size, out, 5)));
  }
  select(anchor, head) {
    return this.#act((core, id, out) => core.rubric_select(id, anchor, head, out, 5));
  }
  move(unit, forward, extend) {
    return this.#act((core, id, out) => core[this.hasCells ? "rubric_move_in_table" : "rubric_move"](id, unit, forward, extend, out, 5));
  }
  erase(unit, forward) {
    const { from, to, hasTable } = this.#taken();
    // The selection that is undone to is the one that was there.
    if (hasTable) return this.replace(from, to, "");
    return this.#act((core, id, out) => core[this.hasCells ? "rubric_erase_in_cell" : "rubric_erase"](id, unit, forward, out, 5));
  }
  undo() {
    return this.#act((core, id, out) => core.rubric_undo(id, out, 5));
  }
  redo() {
    return this.#act((core, id, out) => core.rubric_redo(id, out, 5));
  }
}
