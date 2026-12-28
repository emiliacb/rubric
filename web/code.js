/** The button that copies a block of code, seen while the mouse is over the block. */
import { dressAs } from "./float.js";

/** How long the button says that it copied. */
const SAYS = 2000;

const icon = (shape) => `<svg viewBox="0 0 24 24" width="0.93em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;
const COPY = icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2h8a1 1 0 0 1 1 1"/>');
const CHECK = icon('<path d="m5 12.5 4.5 4.5L19 7.5"/>');

export class CodeCopy {
  #root;
  #note;
  #lines;
  #hasMarks;
  #button = document.createElement("button");
  /** The first line of the code that the button is for. */
  #first = null;
  /** The first line of the code that was copied, while its button says so. */
  #copied = null;
  #timer;

  /** `lines` answers the lines of the page, and `hasMarks` whether the marks are always seen. */
  constructor(root, note, { lines, hasMarks, signal }) {
    this.#root = root;
    this.#note = note;
    this.#lines = lines;
    this.#hasMarks = hasMarks;
    this.#button.type = "button";
    this.#button.tabIndex = -1;
    this.#button.className = "rubric-copy-code";
    this.#button.popover = "manual";
    const on = (target, type, does, options) => target.addEventListener(type, does, { signal, ...options });
    on(this.#button, "mousedown", (event) => event.preventDefault()); // the note keeps the keys
    on(this.#button, "click", () => this.#copy());
    for (const type of ["pointermove", "pointerdown"]) on(document, type, (event) => this.#follow(event));
    on(root, "keydown", () => this.hide());
    on(document, "scroll", () => this.hide(), { capture: true });
    on(window, "resize", () => this.hide());
    signal.addEventListener("abort", () => {
      clearTimeout(this.#timer);
      this.#button.remove();
    });
  }

  hide() {
    if (this.#button.matches(":popover-open")) this.#button.hidePopover();
  }

  #follow({ target, buttons, type }) {
    if (this.#button.contains(target)) return;
    if (buttons && type === "pointermove") return this.hide(); // something is being selected
    const line = target.closest?.(".rubric-fence");
    const index = line && !this.#hasMarks() ? this.#lines().indexOf(line) : -1;
    if (index < 0) return this.hide();
    const first = this.#startOf(index);
    if (first === null || !this.#codeFrom(first).trim()) return this.hide();
    this.#show(this.#lines()[first]);
  }

  /** It is as high as the first line, which has only the fence, so it covers no code. */
  #show(first) {
    this.#first = first;
    this.#draw();
    const { top, right, height } = first.getBoundingClientRect();
    const side = Math.min(height, parseFloat(getComputedStyle(first).lineHeight) || height);
    const under = document.elementFromPoint(right - side / 2, top + side / 2);
    if (!this.#button.contains(under) && !first.contains(under)) return this.hide(); // the first line is scrolled away, or covered
    dressAs(this.#root, this.#button);
    this.#button.style.setProperty("--rubric-text", getComputedStyle(this.#root).color);
    Object.assign(this.#button.style, { left: `${right - side}px`, top: `${top}px`, width: `${side}px`, height: `${side}px` });
    if (!this.#button.matches(":popover-open")) this.#button.showPopover();
  }

  #draw() {
    const isDone = this.#copied === this.#first;
    const label = isDone ? "Copied" : "Copy";
    if (this.#button.ariaLabel === label) return;
    this.#button.ariaLabel = label;
    this.#button.innerHTML = isDone ? CHECK : COPY;
  }

  #copy() {
    const first = this.#lines().indexOf(this.#first);
    if (first < 0) return;
    const code = this.#codeFrom(first);
    // Over http from another computer there is no `navigator.clipboard`.
    const give = (event) => {
      event.clipboardData.setData("text/plain", code);
      event.preventDefault();
      event.stopImmediatePropagation(); // the note would give what is selected
    };
    document.addEventListener("copy", give, { capture: true, once: true });
    const done = document.execCommand("copy");
    document.removeEventListener("copy", give, { capture: true });
    if (!done) return;
    this.#copied = this.#first;
    this.#draw();
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#copied = null;
      this.#draw();
    }, SAYS);
  }

  #look(index) {
    return this.#note.look(index, 1, null)[0];
  }

  #has(name, bits) {
    return Boolean(bits & 1 << this.#note.styles.indexOf(name));
  }

  #isCode(index) {
    return this.#has("fence", this.#look(index).style);
  }

  /** Whether a line of code is one that starts or ends a block. One inside of a block with other fences has no mark. */
  #isFence(index) {
    const last = this.#look(index).parts.at(-1);
    return Boolean(last) && this.#has("mark", last.style) && /^[> ]*[`~]/.test(last.text);
  }

  /** The first line of the block of a line of code. Two blocks can follow each other, so the fences before say which one starts it. */
  #startOf(index) {
    let from = index;
    while (from > 0 && this.#isCode(from - 1)) from--;
    let first = null;
    let isOpen = false;
    for (let line = from; line <= index; line++) {
      if (!this.#isFence(line)) continue;
      isOpen = !isOpen;
      if (isOpen) first = line;
    }
    return first;
  }

  /** What is between the fences, without the marks of a quote and as far to the left as the first fence. */
  #codeFrom(first) {
    const words = (index) => this.#look(index).parts.filter(({ style }) => !this.#has("mark", style)).map(({ text }) => text).join("");
    const most = words(first).length;
    const code = [];
    for (let line = first + 1; line < this.#note.lines.length && this.#isCode(line) && !this.#isFence(line); line++) {
      const text = words(line);
      code.push(text.slice(Math.min(text.length - text.replace(/^ +/, "").length, most)));
    }
    return code.join("\n").replace(/\n+$/, "");
  }
}
