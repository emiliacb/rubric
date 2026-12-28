/** A row of a table as it is drawn: a box for each cell, with its words, and with the blanks at its sides hidden. */

/** Cuts the parts of a row where its cells do, each one with the number of its cell, or null between two. A blank just before the cursor is seen, as it is still being written. */
export function cellsOf(parts, cells, cursor) {
  const out = [];
  let at = 0;
  let cell = 0;
  const pad = (text, style, its) => out.push({ text, size: text.length, style, hides: true, cell: its, isPad: true });
  const leave = () => {
    if (!out.some((one) => one.cell === cell)) pad("", 0, cell);
    cell++;
  };
  for (const { size, ...part } of parts) {
    const end = at + size;
    while (at < end) {
      if (at === cells[cell]?.end) leave();
      const its = cells[cell];
      const seen = its && its.from < its.to && cursor <= its.end ? Math.max(cursor, its.to) : its?.to;
      const to = Math.min(end, [its?.start, its?.from, its?.to, seen, its?.end].find((place) => place > at) ?? end);
      const isWhole = to - at === size;
      // Only blanks and bars are cut, which have a byte for each letter.
      const text = isWhole ? part.text : part.text.slice(at - end + size, to - end + size);
      if (!its || at < its.start) pad(text, part.style, null);
      else if (at >= its.from && at < its.to) out.push({ ...part, text, size: to - at, cell });
      else if (at >= its.to && at < seen) out.push({ text, size: to - at, style: 0, hides: false, cell });
      else pad(text, part.style, cell);
      at = to;
    }
  }
  while (cell < cells.length) leave();
  return out;
}

/** Puts the parts of a row in its boxes. A row with fewer cells than the first one gets the ones that it has not. */
export function boxesOf(parts, nodes, count) {
  const boxes = Array.from({ length: count }, () => {
    const box = document.createElement("span");
    box.className = "rubric-box";
    return box;
  });
  const out = new Set();
  for (const [i, { cell }] of parts.entries()) {
    out.add(cell === null ? nodes[i] : boxes[cell]);
    if (cell !== null) boxes[cell].append(nodes[i]);
  }
  for (const [cell, box] of boxes.entries()) {
    out.add(box);
    // Without a letter there would be no place for the cursor.
    if (!parts.some((part) => part.cell === cell && !part.isPad)) box.insertBefore(document.createElement("br"), box.childNodes[1] ?? null);
  }
  return [...out];
}

/** Whether the row has not the cell of a box. */
export const isLacking = (box) => box.firstChild.nodeName === "BR";

export const isRow = (line) => line.classList.contains("rubric-row");

/** The rows of the table of a line. */
export function rowsOf(line) {
  const isOfTable = (one) => one?.classList.contains("rubric-table");
  let first = line;
  while (isOfTable(first.previousSibling)) first = first.previousSibling;
  const rows = [];
  for (let one = first; isOfTable(one); one = one.nextSibling) if (isRow(one)) rows.push(one);
  return rows;
}

/** A table that is wider than its place scrolls. The browser cannot scroll some lines as one, so each row does, all with the same columns and at the same place. */
export function fit(rows, width, left) {
  for (const row of rows) row.classList.remove("rubric-wide");
  if (rows[0].getBoundingClientRect().width <= width + 1) return;
  // With room for a border that two cells do not share now, so that no word folds.
  const columns = [...rows[0].querySelectorAll(":scope > .rubric-box")].map((box) => `${box.getBoundingClientRect().width + 1}px`).join(" ");
  for (const row of rows) {
    row.style.setProperty("--columns", columns);
    row.classList.add("rubric-wide");
  }
  for (const row of rows) row.scrollLeft = left;
}

/** The box of a row that is nearest to a place, where it starts, and that place in its words. */
export function boxAt(row, at) {
  let from = 0;
  let best = null;
  for (const child of row.childNodes) {
    const size = child.textContent.length;
    if (child.classList?.contains("rubric-box")) {
      const words = [...child.childNodes];
      const isPad = (node) => node.classList?.contains("rubric-pad");
      const [first, last] = [words[0], words.at(-1)];
      const start = from + (isPad(first) ? first.textContent.length : 0);
      const end = child.querySelector(":scope > br") ? start : from + size - (isPad(last) ? last.textContent.length : 0);
      const near = Math.max(start, Math.min(at, end));
      if (!best || Math.abs(near - at) < Math.abs(best.at - at)) best = { box: child, from, at: near };
    }
    from += size;
  }
  return best;
}
