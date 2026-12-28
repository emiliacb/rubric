/** A row of a table as it is drawn: a box for each cell, with its words, and with the blanks at its sides hidden. */

/** The parts of a row with the number of the cell where each one is, or null between two. A blank just before the cursor is seen, as it is still being written. */
export function cellsOf(parts, bar, cursor) {
  const out = [];
  let cell = 0;
  let byte = 0;
  let isFilled = false;
  let isStart = true;
  const isBetween = (part) => !part || Boolean(part.style & bar);
  const pad = (text, style, its = cell) => out.push({ text, size: text.length, style, hides: true, cell: its, isPad: true });
  for (const [i, part] of parts.entries()) {
    const isEmpty = isBetween(parts[i - 1]) && isBetween(parts[i + 1]) && !part.text.trim();
    if (!isBetween(part) && !isEmpty) {
      out.push({ ...part, cell });
      byte += part.size;
      isFilled = true;
      isStart = false;
      continue;
    }
    for (const text of part.text.match(/\||[^|]+/g)) {
      if (text === "|") {
        if (isStart) for (const one of out) one.cell = null;
        else {
          if (!out.some((one) => one.cell === cell)) pad("", 0);
          cell++;
        }
        pad(text, part.style, null);
        isFilled = false;
        isStart = false;
      } else if (isFilled && cursor > byte && cursor <= byte + text.length) {
        const seen = cursor - byte;
        out.push({ text: text.slice(0, seen), size: seen, style: 0, hides: false, cell });
        if (seen < text.length) pad(text.slice(seen), part.style);
      } else if (isFilled) pad(text, part.style);
      else {
        pad(text[0], part.style);
        if (text.length > 1) pad(text.slice(1), part.style);
      }
      byte += text.length;
    }
  }
  if (isFilled || cell === 0) return { parts: out, count: cell + 1 };
  for (const one of out) if (one.cell === cell) one.cell = null;
  return { parts: out, count: cell };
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

export const isRow = (line) => line.classList.contains("rubric-row");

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
