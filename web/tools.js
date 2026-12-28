/** The buttons that add and remove the rows and the columns of a table. They are seen beside the cell under the mouse, or the one that was touched. */
import { dressAs } from "./float.js";

/** How far from its table the mouse can go to get to them. */
const NEAR = 28;

const SIGNS = {
  addColumn: ["+", "Add a column after this one"],
  removeColumn: ["−", "Remove this column"],
  addRow: ["+", "Add a row below this one"],
  removeRow: ["−", "Remove this row"],
};

export class TableTools {
  #root;
  #tools = document.createElement("div");
  #ofColumn = document.createElement("div");
  #ofRow = document.createElement("div");
  /** The cell that they are for. */
  #box = null;

  /** `does` gets a cell and the name of what is asked, and answers the cell where the cursor is after it. */
  constructor(root, { does, signal }) {
    this.#root = root;
    this.#tools.className = "rubric-tools";
    this.#tools.popover = "manual";
    this.#tools.append(this.#ofColumn, this.#ofRow);
    for (const [name, [sign, says]] of Object.entries(SIGNS)) {
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.textContent = sign;
      button.title = button.ariaLabel = says;
      button.addEventListener("click", () => this.#show(does(this.#box, name)));
      (name.endsWith("Row") ? this.#ofRow : this.#ofColumn).append(button);
    }
    const on = (target, type, does, options) => target.addEventListener(type, does, { signal, ...options });
    on(this.#tools, "mousedown", (event) => event.preventDefault()); // the note keeps the keys
    for (const type of ["pointermove", "pointerdown"]) on(document, type, (event) => this.#follow(event));
    on(root, "keydown", () => this.#hide());
    on(document, "scroll", () => this.#hide(), { capture: true });
    on(window, "resize", () => this.#hide());
    signal.addEventListener("abort", () => this.#tools.remove());
  }

  #follow({ target, clientX: x, clientY: y, buttons, type }) {
    if (this.#tools.contains(target)) return;
    if (buttons && type === "pointermove") return this.#hide(); // something is being selected
    const box = target.closest?.(".rubric-box");
    if (box && this.#root.contains(box)) {
      if (box !== this.#box) this.#show(box);
      return;
    }
    if (!this.#box) return;
    const { left, right, top, bottom } = this.#edges();
    if (x < left - NEAR || x > right + NEAR || y < top - NEAR || y > bottom + NEAR) this.#hide();
  }

  /** The sides of the table of the cell. */
  #edges() {
    const row = this.#box.parentNode;
    let [first, last] = [row, row];
    const isOfTable = (line) => line?.classList.contains("rubric-table");
    while (isOfTable(first.previousSibling)) first = first.previousSibling;
    while (isOfTable(last.nextSibling)) last = last.nextSibling;
    if (!last.classList.contains("rubric-row")) last = last.previousSibling;
    const { left, right, top } = first.getBoundingClientRect();
    return { left, right, top, bottom: last.getBoundingClientRect().bottom };
  }

  #show(box) {
    this.#box = box;
    if (!box) return this.#hide();
    dressAs(this.#root, this.#tools);
    if (!this.#tools.matches(":popover-open")) this.#tools.showPopover();
    const { left, top } = this.#edges();
    const its = box.getBoundingClientRect();
    const put = (element, x, y) => {
      element.style.left = `${Math.max(0, x)}px`;
      element.style.top = `${Math.max(0, y)}px`;
    };
    put(this.#ofColumn, (its.left + its.right - this.#ofColumn.offsetWidth) / 2, top - this.#ofColumn.offsetHeight);
    put(this.#ofRow, left - this.#ofRow.offsetWidth - 1, (its.top + its.bottom - this.#ofRow.offsetHeight) / 2);
  }

  #hide() {
    this.#box = null;
    if (this.#tools.matches(":popover-open")) this.#tools.hidePopover();
  }
}
