/** What the plugins complete: it asks them for what is being written, and shows what they answer in a list beside the cursor. */
import { ask } from "./ask.js";
import { dressAs, placeBeside } from "./float.js";
import { LEAVES } from "./note.js";

let lists = 0;

export class Options {
  #root;
  #note;
  #request;
  /** Where the cursor is in the window. */
  #cursor;
  /** Draws what a call to the note changed. */
  #write;
  #plugins = [];
  /** The plugin and the path of the last question, while the cursor is in it. */
  #asked = null;
  /** The question that is waited for. What answers another one is late. */
  #number = 0;
  #isShut = false;
  #options = [];
  /** What is said where there is nothing to choose. */
  #said = null;
  #at = 0;
  #list = document.createElement("div");

  constructor(root, note, { request, cursor, write, signal }) {
    this.#root = root;
    this.#note = note;
    this.#request = request;
    this.#cursor = cursor;
    this.#write = write;
    this.#list.className = "rubric-options";
    this.#list.role = "listbox";
    this.#list.id = `rubric-options-${++lists}`;
    this.#list.popover = "manual";
    const on = (target, type, does, options) => target.addEventListener(type, does, { signal, ...options });
    // The note keeps the keys, and it hears them before the program does.
    on(this.#list, "mousedown", (event) => event.preventDefault());
    on(this.#list, "click", ({ target }) => this.#choose([...this.#list.children].indexOf(target.closest("[role=option]"))));
    on(root, "keydown", (event) => {
      if (event.isComposing || event.keyCode === 229 || !this.#key(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true });
    on(root, "blur", () => this.close());
    on(document, "scroll", () => this.#place(), { capture: true });
    on(window, "resize", () => this.#place());
    signal.addEventListener("abort", () => {
      this.close();
      this.#list.remove();
    });
  }

  add(manifest) {
    this.#plugins.push(manifest);
  }

  /** What a key does beside what a plugin starts and ends, or nothing. */
  pair(key) {
    for (const plugin of this.#plugins) {
      const change = this.#note.pair(plugin, key);
      if (change) return change;
    }
    return null;
  }

  close() {
    this.#asked = null;
    this.#isShut = false;
    this.#hide();
  }

  /** Asks if what is around the cursor is another question. Only writing starts one. */
  look(isWriting) {
    let asked = null;
    for (const plugin of this.#plugins) {
      const path = this.#note.question(plugin);
      if (path) {
        asked = { plugin, path };
        break;
      }
    }
    if (!asked) return this.close();
    if (!isWriting && !this.#asked) return;
    const isSame = this.#asked?.path === asked.path && this.#asked.plugin === asked.plugin;
    this.#asked = asked;
    if (isSame) this.#place();
    else if (!this.#isShut) {
      this.#hide();
      this.#ask(asked.path);
    }
  }

  async #ask(path) {
    const number = ++this.#number;
    let found = { options: [] };
    try {
      found = this.#read(await ask(this.#request, path));
    } catch {}
    if (number !== this.#number) return;
    if (found.options.length || found.said) this.#show(found);
    else this.#hide();
  }

  /** An answer is a list, a list with `help` below it, or only what it says where there is nothing to choose. It throws if any of it is wrong. */
  #read(answer) {
    if (Array.isArray(answer)) return { options: this.#note.optionsOf(answer) };
    const { options, help, title, text } = answer;
    if (!options) return { options: [], said: this.#note.optionsOf([{ title, text }])[0] };
    return { options: this.#note.optionsOf(options), help: help && this.#note.optionsOf([{ title: help }])[0].title };
  }

  #show({ options, help, said }) {
    this.#options = options;
    this.#said = said;
    this.#list.role = said ? "note" : "listbox";
    this.#list.replaceChildren(...(said ? [said] : options).map(({ title, text }, i) => {
      const option = document.createElement("div");
      if (said) option.className = "rubric-said";
      else option.role = "option";
      option.id = `${this.#list.id}-${i}`;
      const name = document.createElement("span");
      name.textContent = title;
      option.append(name);
      if (text) {
        const about = document.createElement("small");
        about.textContent = text;
        option.append(about);
      }
      return option;
    }), ...(help ? [Object.assign(document.createElement("p"), { textContent: help })] : []));
    dressAs(this.#root, this.#list);
    this.#list.showPopover();
    this.#root.setAttribute("aria-controls", this.#list.id);
    if (options.length) this.#select(0);
    this.#place();
  }

  #hide() {
    this.#number++;
    this.#options = [];
    this.#said = null;
    if (!this.#list.matches(":popover-open")) return;
    this.#list.hidePopover();
    this.#root.removeAttribute("aria-controls");
    this.#root.removeAttribute("aria-activedescendant");
  }

  #select(at) {
    this.#at = at;
    for (const i of this.#options.keys()) this.#list.children[i].ariaSelected = String(i === at);
    const option = this.#list.children[at];
    option.scrollIntoView({ block: "nearest" });
    this.#root.setAttribute("aria-activedescendant", option.id);
  }

  #place() {
    if (!this.#options.length && !this.#said) return;
    const cursor = this.#cursor();
    if (cursor) placeBeside(this.#list, cursor);
  }

  /** Answers whether the key was for the list. */
  #key({ key, altKey, ctrlKey, metaKey, shiftKey }) {
    const { length } = this.#options;
    if (!length && !this.#said || altKey || ctrlKey || metaKey || shiftKey) return false;
    if (this.#said) {
      if (key === "Escape") this.#shut();
      else if (key === "Enter" || key === "Tab") {
        const { plugin } = this.#asked;
        this.close();
        this.#write(() => this.#note.pair(plugin, LEAVES));
      } else return false;
      return true;
    }
    if (key === "ArrowDown") this.#select((this.#at + 1) % length);
    else if (key === "ArrowUp") this.#select((this.#at + length - 1) % length);
    else if (key === "Enter" || key === "Tab") this.#choose(this.#at);
    else if (key === "Escape") this.#shut();
    else return false;
    return true;
  }

  /** It stays closed until the cursor leaves the question. */
  #shut() {
    this.#isShut = true;
    this.#hide();
  }

  #choose(at) {
    const { insert, post } = this.#options[at] ?? {};
    if (insert === undefined) return;
    const { plugin } = this.#asked;
    this.#shut();
    this.#write(() => this.#note.choose(plugin, insert));
    if (post) ask(this.#request, post, "POST").catch(() => {});
  }
}
