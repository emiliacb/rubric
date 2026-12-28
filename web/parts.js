/** How a part of a line is drawn. */

/** The checker of the browser would underline what is code or a mark, also while it hides. */
export function check(element, isWords) {
  if (isWords) element.removeAttribute("spellcheck");
  else element.spellcheck = false;
}

export function drawPart({ text, style, isPad, isChanged }, names, isWords = () => false) {
  if (!style && !isChanged) return document.createTextNode(text);
  const part = document.createElement("span");
  part.className = names(style);
  part.classList.toggle("rubric-pad", Boolean(isPad));
  part.classList.toggle("rubric-changed", Boolean(isChanged));
  check(part, isWords(style));
  part.append(text);
  return part;
}
