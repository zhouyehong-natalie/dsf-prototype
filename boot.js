/* The public page of the browser build: asks for the access code, decrypts the prototype (the app page, its Python code
   and the graph without participants' statements) with it, hands it to the worker and then shows the app page.
   The page's /api/ requests are answered by the worker; the access code and everything typed stay in this browser.
   Payload: "DSF1" | uint32 iterations | salt (16) | iv (12) | AES-256-GCM ciphertext and tag; the first 36 bytes are
   authenticated with it; key = PBKDF2-HMAC-SHA256(normalised code, salt, iterations). */
const $ = s => document.querySelector(s);
const ZH = (navigator.language || "").toLowerCase().startsWith("zh");
const T = ZH ? {
  runtime: "正在载入运行环境…", packages: "正在载入 Python 包…", ready_rt: "运行环境已就绪。", graph: "正在打开原型…",
  wrong: "访问码不对，请再核对一遍。", empty: "请输入访问码。", checking: "正在核对访问码…", fail: "打开失败：", nocrypto: "这个浏览器不支持所需的加密功能，请换用新版浏览器。",
} : {
  runtime: "Loading the runtime…", packages: "Loading the Python packages…", ready_rt: "Runtime ready.", graph: "Opening the prototype…",
  wrong: "This access code does not open the prototype. Please check it.", empty: "Please enter the access code.", checking: "Checking the code…", fail: "Could not open: ", nocrypto: "This browser lacks the cryptography the page needs. Please use a current browser.",
};
const KEY = "dsf.code";
/* NFKC first: a code typed with a full-width input method (ＡＢＣ－１２) is the same code */
const norm = s => String(s || "").normalize("NFKC").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
let errorShown = false, broken = false;   // an error stays until the visitor types or tries again; loading messages do not cover it
const status = (text, err = false) => { const el = $("#status"); el.textContent = text; el.className = err ? "err" : ""; errorShown = err; };

const worker = new Worker(new URL("worker.js", import.meta.url));
const payload = fetch(new URL("payload.bin", import.meta.url)).then(r => { if (!r.ok) throw new Error(r.status + " " + r.statusText); return r.arrayBuffer(); });
let runtimeReady = false, opening = false, seq = 0;
const pending = new Map();

worker.onmessage = ev => {
  const m = ev.data;
  if (m.type === "progress") { if ((!opening && !errorShown) || m.step === "graph") status(T[m.step] || "…"); }
  else if (m.type === "runtime") { runtimeReady = true; if (!opening && !errorShown) status(T.ready_rt); }
  else if (m.type === "ready") showApp(m.page);
  else if (m.type === "reply") { const f = pending.get(m.id); pending.delete(m.id); if (f) f(m); }
  else if (m.type === "error") { opening = false; broken = true; $("#go").disabled = false; status(T.fail + m.text, true); }
};

async function decrypt(code) {
  const buf = new Uint8Array(await payload);
  if (String.fromCharCode(...buf.slice(0, 4)) !== "DSF1") throw new Error("payload format");
  const iterations = new DataView(buf.buffer).getUint32(4), salt = buf.slice(8, 24), iv = buf.slice(24, 36);
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(norm(code)), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: buf.slice(0, 36) }, key, buf.slice(36));
}

async function open(code) {
  if (opening) return;
  if (!norm(code)) { status(T.empty, true); return; }
  if (!(window.crypto && crypto.subtle)) { status(T.nocrypto, true); return; }
  opening = true; $("#go").disabled = true; status(T.checking);
  let plain;
  try { plain = await decrypt(code); }
  catch (e) {
    opening = false; $("#go").disabled = false;
    try { sessionStorage.removeItem(KEY); } catch (_) { }
    status(e && e.name === "OperationError" ? T.wrong : T.fail + ((e && e.message) || e), true);
    return;
  }
  try { sessionStorage.setItem(KEY, norm(code)); } catch (_) { }
  status(runtimeReady ? T.graph : T.packages);
  worker.postMessage({ type: "payload", data: plain }, [plain]);
}

/* the app page asks for /api/…; the worker answers */
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const req = input instanceof Request ? input : null;
  const url = new URL(req ? req.url : String(input), location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
  const method = String(init.method || (req && req.method) || "GET").toUpperCase();
  const body = init.body != null ? String(init.body) : null;
  const m = await new Promise(resolve => { const id = ++seq; pending.set(id, resolve); worker.postMessage({ type: "call", id, method, target: url.pathname + url.search, body }); });
  return new Response(m.text, { status: m.status, headers: { "Content-Type": m.ctype, ...m.extra } });
};

function showApp(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  document.title = doc.title;
  document.documentElement.lang = doc.documentElement.lang || "en";
  $("#boot-style").remove();
  for (const el of doc.head.querySelectorAll("style")) document.head.appendChild(document.importNode(el, true));
  const scripts = [...doc.body.querySelectorAll("script")];
  scripts.forEach(s => s.remove());
  document.body.replaceWith(document.importNode(doc.body, true));
  window.DSF_RUNTIME = "browser";
  for (const s of scripts) { const x = document.createElement("script"); x.textContent = s.textContent; document.body.appendChild(x); }
}

$("#form").addEventListener("submit", ev => { ev.preventDefault(); open($("#code").value); });
$("#code").addEventListener("input", () => { if (errorShown && !opening && !broken) status(runtimeReady ? T.ready_rt : T.runtime); });
document.documentElement.lang = ZH ? "zh-CN" : "en";
document.title = $("h1").textContent = ZH ? "DSF 设计原型" : "DSF design prototype";
$("#lead").textContent = ZH ? "研究原型：从一条用户需求生成设计方案，并给出每个组成部分的证据。它完全在你的浏览器里运行，输入的内容不会发送到任何地方。" : "A research prototype: from a user need to a design, with the evidence for each component. It runs entirely in your browser; nothing you type is sent anywhere.";
$("#label").textContent = ZH ? "访问码" : "Access code";
$("#go").textContent = ZH ? "打开" : "Open";
status(T.runtime);
/* a link may carry the code after #code= (the part after # is not sent to the server); it leaves the address bar
   once read, and this tab remembers the code. Pasted into this tab while the lock screen shows, the link changes only
   the part after #, so that opens it too. */
const fromHash = () => {
  const c = new URLSearchParams(location.hash.slice(1)).get("code");
  if (c) history.replaceState(null, "", location.pathname + location.search);
  return c;
};
addEventListener("hashchange", () => { const c = fromHash(); if (c && $("#lock")) { $("#code").value = c; open(c); } });
let remembered = null;
try { remembered = sessionStorage.getItem(KEY); } catch (_) { }
const start = fromHash() || remembered;
if (start) { $("#code").value = start; open(start); } else $("#code").focus();
