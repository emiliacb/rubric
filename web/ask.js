const WAIT = 5000;

/** What a plugin answers to a path. It fails if that takes too long. */
export async function ask(request, path) {
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error("it took too long")), WAIT); });
  try {
    return await Promise.race([request("GET", path, null), late]);
  } catch (error) {
    console.warn(`A plugin did not answer ${path}: ${error?.message}`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
