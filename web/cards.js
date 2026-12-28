/** The cards of the links: what a plugin says of a page or an address. Everything in them comes from the program, and nothing is asked to another site. */
import { ask } from "./ask.js";

/** The first characters of a text, none of them cut in the middle. */
function cut(text, most) {
  return typeof text === "string" ? [...text.slice(0, 2 * most)].slice(0, most).join("") : "";
}

export class Cards {
  #note;
  #request;
  /** What is loaded for the address of a picture. */
  #pictureOf;
  /** The node that the program draws for a path. */
  #drawnOf;
  /** Something that was drawn as a card is not one: there is none, or it is a picture. */
  #onOther;
  #plugins = [];
  /** What was answered for each path: a card, null if there is none, or a promise of it. */
  #known = new Map();

  constructor(note, { request, picture, drawn, onOther }) {
    this.#note = note;
    this.#request = request;
    this.#pictureOf = picture;
    this.#drawnOf = drawn;
    this.#onOther = onOther;
  }

  add(manifest) {
    this.#plugins.push(manifest);
  }

  get isEmpty() {
    return !this.#plugins.length;
  }

  /** The path of the card of the link that a byte touches, or nothing if it has none. With `isWritten` only if it is known, because an address that is being written is not asked at each key. */
  pathOf(byte, isWritten) {
    for (const plugin of this.#plugins) {
      const path = this.#note.cardPath(plugin, byte);
      if (path) return this.#known.get(path) === null || isWritten && !this.#known.has(path) ? "" : path;
    }
    return "";
  }

  /** What is drawn for a path if its answer says that it is a picture, as what the program says of one. */
  pictureOf(path) {
    const { isPicture, picture, width, height } = this.#known.get(path) ?? {};
    const found = isPicture === true && typeof picture === "string" ? this.#pictureOf(picture) : null;
    return typeof found === "string" ? { src: found, width, height } : found;
  }

  /** What was answered for a path, or a promise of it. */
  get(path) {
    if (!this.#known.has(path)) this.#known.set(path, this.#ask(path));
    return this.#known.get(path);
  }

  /** Until its card arrives it says only the words. A press on it goes to `target`. */
  draw(path, words, target = words) {
    const element = document.createElement("span");
    element.target = target;
    element.className = "rubric-card";
    element.contentEditable = "false";
    // What is in it is not in the text of the note.
    element.attachShadow({ mode: "open" });
    this.#fill(element, { title: words });
    const known = this.get(path);
    if (known instanceof Promise) {
      known.then((card) => {
        if (!card || card.isPicture === true) return this.#onOther();
        if (!card.title) return;
        this.#fill(element, card, path);
        element.classList.add("rubric-arrived");
      });
    } else if (known?.title) this.#fill(element, known, path);
    return element;
  }

  /** One that fails has no title, and says only the words. */
  async #ask(path) {
    let card = {};
    try {
      const answer = await ask(this.#request, path);
      if (answer === null) card = null;
      else if (typeof answer.title === "string" && answer.title.trim()) card = { ...answer, title: cut(answer.title, 300), text: cut(answer.text, 1000) };
      else console.warn(`The card of ${path} has no title`);
    } catch {}
    this.#known.set(path, card);
    return card;
  }

  #fill(element, { title, text, picture, isVideo, isDrawn }, path) {
    const drawn = isDrawn === true ? this.#drawnOf(path) : null;
    element.classList.toggle("rubric-drawn", Boolean(drawn));
    if (drawn) return element.shadowRoot.replaceChildren(drawn);
    const partOf = (name, tag, ...its) => {
      const part = document.createElement(tag);
      part.part = name;
      part.append(...its);
      return part;
    };
    const about = typeof text === "string" && text.trim() ? [partOf("text", "span", text)] : [];
    const parts = [partOf("words", "span", partOf("title", "span", title), ...about)];
    const found = typeof picture === "string" ? this.#pictureOf(picture) : null;
    const src = typeof found === "string" ? found : found?.src;
    if (src) {
      const image = partOf("picture", "img");
      image.alt = "";
      image.src = src;
      image.onerror = () => image.remove();
      parts.push(image);
    }
    if (isVideo === true) parts.push(partOf("play", "span"));
    element.shadowRoot.replaceChildren(...parts);
  }
}
