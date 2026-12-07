/* The prototype's Python, in a worker: Pyodide with the packages the app imports, then the app itself once the page has
   decrypted it. The page sends each /api/ request here; src.app.browser.handle answers it with the same routes as the
   local server. Nothing leaves the browser. */
importScripts("pyodide/pyodide.js");
const say = (type, extra = {}) => postMessage({ type, ...extra });
const ROOT = "/home/pyodide/dsf";
let py = null, handle = null;

const runtime = (async () => {
  say("progress", { step: "runtime" });
  py = await loadPyodide({ indexURL: new URL("pyodide/", self.location.href).href });
  say("progress", { step: "packages" });
  await py.loadPackage(["numpy", "pandas", "networkx"], { messageCallback: () => {} });
  say("runtime");
})();
runtime.catch(e => say("error", { where: "runtime", text: String((e && e.message) || e) }));

onmessage = async ev => {
  const m = ev.data;
  if (m.type === "payload") {
    try {
      await runtime;
      say("progress", { step: "graph" });
      py.unpackArchive(m.data, "zip", { extractDir: ROOT });
      py.runPython(`import sys\nsys.path.insert(0, "${ROOT}/app")`);
      const browser = py.pyimport("src.app.browser");
      const r = browser.start(`${ROOT}/graph.json`);
      const info = r.toJs({ dict_converter: Object.fromEntries });
      r.destroy();
      handle = browser.handle;
      say("ready", { page: py.FS.readFile(`${ROOT}/index.html`, { encoding: "utf8" }), info });
    } catch (e) {
      say("error", { where: "start", text: String((e && e.message) || e) });
    }
  } else if (m.type === "call") {
    let reply;
    try {
      const r = handle(m.method, m.target, m.body ?? null);
      const [status, text, ctype, extra] = r.toJs();
      r.destroy();
      reply = { status, text, ctype, extra: JSON.parse(extra) };
    } catch (e) {
      reply = { status: 500, text: JSON.stringify({ error: String((e && e.message) || e) }), ctype: "application/json; charset=utf-8", extra: {} };
    }
    postMessage({ type: "reply", id: m.id, ...reply });
  }
};
