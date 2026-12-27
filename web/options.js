/** What the plugins complete: it asks them for what is being written, and shows what they answer in a list beside the cursor. */
const WAIT = 5000;
/** The colors that the program gave to the note, and the list has too. */
const COLORS = ["accent", "back", "fill", "line", "quiet"].map((name) => `--rubric-${name}`);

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
    this.#plugins.push(this.#note.manifestOf(manifest));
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
    let options = [];
    let timer;
    try {
      const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error("it took too long")), WAIT); });
      options = this.#note.optionsOf(await Promise.race([this.#request("GET", path, null), late]));
    } catch (error) {
      console.warn(`A plugin did not answer ${path}: ${error?.message}`);
    }
    clearTimeout(timer);
    if (number !== this.#number) return;
    if (options.length) this.#show(options);
    else this.#hide();
  }

  #show(options) {
    this.#options = options;
    this.#list.replaceChildren(...options.map(({ title, text }, i) => {
      const option = document.createElement("div");
      option.role = "option";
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
    }));
    if (!this.#list.isConnected) this.#root.after(this.#list);
    const style = getComputedStyle(this.#root);
    for (const name of COLORS) this.#list.style.setProperty(name, style.getPropertyValue(name));
    this.#list.style.font = style.font;
    this.#list.showPopover();
    this.#root.setAttribute("aria-controls", this.#list.id);
    this.#select(0);
    this.#place();
  }

  #hide() {
    this.#number++;
    this.#options = [];
    if (!this.#list.matches(":popover-open")) return;
    this.#list.hidePopover();
    this.#root.removeAttribute("aria-controls");
    this.#root.removeAttribute("aria-activedescendant");
  }

  #select(at) {
    this.#at = at;
    for (const [i, option] of [...this.#list.children].entries()) option.ariaSelected = String(i === at);
    const option = this.#list.children[at];
    option.scrollIntoView({ block: "nearest" });
    this.#root.setAttribute("aria-activedescendant", option.id);
  }

  /** Below the line of the cursor, or above it if it does not fit. */
  #place() {
    if (!this.#options.length) return;
    const cursor = this.#cursor();
    if (!cursor) return;
    const { offsetWidth: width, offsetHeight: height } = this.#list;
    const isAbove = cursor.bottom + height > innerHeight && cursor.top > height;
    this.#list.style.left = `${Math.max(0, Math.min(cursor.left, innerWidth - width))}px`;
    this.#list.style.top = `${isAbove ? cursor.top - height : cursor.bottom}px`;
  }

  /** Answers whether the key was for the list. */
  #key({ key, altKey, ctrlKey, metaKey, shiftKey }) {
    const { length } = this.#options;
    if (!length || altKey || ctrlKey || metaKey || shiftKey) return false;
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
    const { insert } = this.#options[at] ?? {};
    if (insert === undefined) return;
    const { plugin } = this.#asked;
    this.#shut();
    this.#write(() => this.#note.choose(plugin, insert));
  }
}
