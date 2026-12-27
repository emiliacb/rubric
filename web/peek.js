/** The card of a link that is among other words. It is seen while the mouse rests on the link, or after a touch on it. */
import { dressAs, placeBeside } from "./float.js";

/** The mouse has to rest on the link, and has this time to get to the card. */
const REST = 300, LEAVE = 150;

export class Peek {
  #root;
  #linkOf;
  #cards;
  #onLink;
  #box = document.createElement("div");
  /** The link of the card, while it is waited for or seen. */
  #link = null;
  #timer;

  /** `linkOf` says the link that is under an event, with the path of its card and where it is in the window. */
  constructor(root, { linkOf, cards, onLink, signal }) {
    this.#root = root;
    this.#linkOf = linkOf;
    this.#cards = cards;
    this.#onLink = onLink;
    this.#box.className = "rubric-peek";
    this.#box.popover = "manual";
    const on = (target, type, does, options) => target.addEventListener(type, does, { signal, ...options });
    on(root, "pointerover", (event) => {
      if (event.pointerType === "touch" || event.buttons) return;
      const link = linkOf(event);
      if (!link) this.#leave();
      else if (link.path === this.#link?.path) clearTimeout(this.#timer);
      else this.#wait(() => this.open(link), REST);
    });
    on(root, "pointerleave", () => this.#leave());
    on(this.#box, "pointerenter", () => clearTimeout(this.#timer));
    on(this.#box, "pointerleave", () => this.#leave());
    on(this.#box, "mousedown", (event) => event.preventDefault());
    on(this.#box, "click", () => {
      const { text } = this.#link;
      this.close();
      this.#onLink?.(text);
    });
    for (const type of ["keydown", "pointerdown", "scroll"]) {
      on(document, type, ({ target }) => {
        if (!this.#box.contains(target)) this.close();
      }, { capture: true });
    }
    signal.addEventListener("abort", () => {
      this.close();
      this.#box.remove();
    });
  }

  #wait(does, time) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(does, time);
  }

  /** One opened by a touch stays, wherever the mouse is. */
  #leave() {
    if (this.#link?.stays) return;
    this.#wait(() => this.close(), LEAVE);
  }

  /** Shows the card of a link when it is known, if nothing else happened before. */
  async open(link) {
    this.close();
    this.#link = link;
    const card = await this.#cards.get(link.path);
    if (this.#link !== link || !card?.title) return;
    this.#box.replaceChildren(this.#cards.draw(link.path, link.text));
    dressAs(this.#root, this.#box);
    this.#box.showPopover();
    placeBeside(this.#box, link);
  }

  close() {
    clearTimeout(this.#timer);
    this.#link = null;
    if (this.#box.matches(":popover-open")) this.#box.hidePopover();
  }
}
