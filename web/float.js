/** What is out of the note and beside something of it, as the list of options. */
const STYLES = ["accent", "back", "fill", "line", "quiet", "radius", "card-height", "card-width", "card-fill", "time-peek", "time-picture", "time-press"].map((name) => `--rubric-${name}`);

/** Gives it the styles that the program gave to the note. */
export function dressAs(root, element) {
  if (!element.isConnected) root.after(element);
  const style = getComputedStyle(root);
  for (const name of STYLES) element.style.setProperty(name, style.getPropertyValue(name));
  element.style.font = style.font;
}

/** Below a place, or above it if it does not fit. */
export function placeBeside(element, { left, top, bottom }) {
  const { offsetWidth: width, offsetHeight: height } = element;
  const isAbove = bottom + height > innerHeight && top > height;
  const start = Math.max(0, Math.min(left, innerWidth - width));
  element.style.left = `${start}px`;
  element.style.top = `${isAbove ? top - height : bottom}px`;
  element.style.transformOrigin = `${left - start}px ${isAbove ? "100%" : "0"}`;
}
