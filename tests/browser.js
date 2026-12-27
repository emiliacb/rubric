/** The test page in a Chrome without a window, with a person that writes. */
import { join } from "node:path";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ROOT = join(import.meta.dir, "..");
const KEYS = { left: ["ArrowLeft", 37], up: ["ArrowUp", 38], right: ["ArrowRight", 39], down: ["ArrowDown", 40], backspace: ["Backspace", 8], delete: ["Delete", 46], enter: ["Enter", 13], end: ["End", 35], home: ["Home", 36], tab: ["Tab", 9], escape: ["Escape", 27] };
// A Mac turns these keys into what they do, and a Chrome without a window does not.
const COMMANDS = { "alt+backspace": "deleteWordBackward", "cmd+backspace": "deleteToBeginningOfLine", "alt+delete": "deleteWordForward", "cmd+down": "moveToEndOfDocument", end: "moveToRightEndOfLine", "cmd+a": "selectAll", "cmd+c": "copy", "cmd+x": "cut", "cmd+v": "paste" };

export async function openBrowser() {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: ({ url }) => new Response(Bun.file(join(ROOT, new URL(url).pathname))) });
  const chrome = Bun.spawn([CHROME, "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${join(ROOT, "dist", "chrome")}`, "--window-size=800,600", "--no-first-run", "about:blank"], { stdout: "ignore", stderr: "pipe" });
  let said = "";
  for await (const part of chrome.stderr) {
    said += new TextDecoder().decode(part);
    if (/DevTools listening on \S+\s/.test(said)) break;
  }
  const { host } = new URL(said.match(/DevTools listening on (\S+)/)[1]);
  const pages = await (await fetch(`http://${host}/json`)).json();
  const socket = new WebSocket(pages.find(({ type }) => type === "page").webSocketDebuggerUrl);
  await new Promise((done) => { socket.onopen = done; });

  const errors = [];
  const waiting = [];
  socket.onmessage = ({ data }) => {
    const { id, method, params, result, error } = JSON.parse(data);
    if (method === "Runtime.exceptionThrown") errors.push(params.exceptionDetails.exception?.description);
    if (method === "Runtime.consoleAPICalled" && params.type === "error") errors.push(params.args[0].description);
    if (id !== undefined) waiting[id](result ?? { error });
  };
  const cdp = (method, params = {}) => new Promise((done) => {
    socket.send(JSON.stringify({ id: waiting.push(done) - 1, method, params }));
  });
  async function value(expression) {
    const { result, exceptionDetails } = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
    return result.value;
  }

  async function key(name) {
    const held = name.split("+");
    const last = held.pop();
    const [code, number] = KEYS[last] ?? [last, /\w/.test(last) ? last.toUpperCase().charCodeAt(0) : 0];
    const modifiers = held.reduce((sum, one) => sum + { alt: 1, ctrl: 2, cmd: 4, shift: 8 }[one], 0);
    const text = last === "enter" ? "\r" : last.length === 1 && !held.length ? last : undefined;
    const event = { key: code, code, windowsVirtualKeyCode: number, modifiers };
    await cdp("Input.dispatchKeyEvent", { ...event, type: text ? "keyDown" : "rawKeyDown", text, commands: COMMANDS[name] && [COMMANDS[name]] });
    await cdp("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
  }
  async function type(text) {
    for (const { segment } of new Intl.Segmenter().segment(text)) {
      if (segment === "\n") await key("shift+enter"); // enter would go on with a list
      else if (/^[ -~]$/.test(segment)) await key(segment);
      else await cdp("Input.insertText", { text: segment });
    }
  }
  /** What a dead key or a Japanese keyboard shows before the last one, which is what stays. If that one is empty, nothing does. */
  async function compose(steps) {
    for (const text of steps) {
      if (text && text === steps.at(-1)) await cdp("Input.insertText", { text });
      else await cdp("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    }
  }

  await cdp("Runtime.enable");
  await cdp("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  await cdp("Page.navigate", { url: new URL("/tests/page/index.html", server.url).href });
  while (!await value("Boolean(window.ready)").catch(() => false)) await Bun.sleep(10);

  async function close() {
    chrome.kill();
    await chrome.exited;
    server.stop(true);
  }
  return { cdp, close, compose, errors, key, type, value };
}
