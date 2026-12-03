/* Yozora — sandboxed JavaScript extension host.
   Community sources run inside an iframe with an opaque origin. They can only
   reach the network through the local proxy, and only return plain JSON. */
let frame = null;
let readyPromise = null;
let seq = 0;
const pending = new Map();
const runPending = new Map();

const BOOT = `<!doctype html><meta charset="utf-8"><script>
const pending = new Map(); let n = 0;
addEventListener('message', async (e) => {
  const m = e.data;
  if (!m || typeof m !== 'object') return;
  if (m.type === 'rpcres') {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.res(m.value); else p.rej(new Error(m.error || 'request failed'));
  } else if (m.type === 'run') {
    try {
      const fn = new Function('ctx', 'args', '"use strict";\\n' + m.code + '\\n;return typeof ' + m.method + ' === "function" ? ' + m.method + '(ctx, ...args) : null;');
      const value = await fn(makeCtx(), m.args || []);
      parent.postMessage({ type: 'runres', id: m.id, ok: true, value: JSON.parse(JSON.stringify(value === undefined ? null : value)) }, '*');
    } catch (err) {
      parent.postMessage({ type: 'runres', id: m.id, ok: false, error: String(err && err.stack || err) }, '*');
    }
  }
});
function rpc(url, options) {
  return new Promise((res, rej) => {
    const id = ++n;
    pending.set(id, { res, rej });
    parent.postMessage({ type: 'rpc', id, url: String(url), options: options || {} }, '*');
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('Extension request timed out')); } }, 30000);
  });
}
function makeCtx() {
  return {
    fetch: (url, options) => rpc(url, options),
    text: async (url, options) => (await rpc(url, options)).body,
    json: async (url, options) => JSON.parse((await rpc(url, options)).body),
    parse: (html) => new DOMParser().parseFromString(String(html), 'text/html'),
    abs: (base, rel) => { try { return new URL(rel, base).href; } catch (e) { return rel; } },
    encode: encodeURIComponent,
    log: (...a) => parent.postMessage({ type: 'log', msg: a.map(String).join(' ') }, '*')
  };
}
parent.postMessage({ type: 'ready' }, '*');
<\/script>`;

function ensureHost() {
  if (frame) return readyPromise;
  frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('title', 'Extension sandbox');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;left:-10px;top:-10px';
  document.body.appendChild(frame);
  readyPromise = new Promise(resolve => {
    const onReady = e => {
      if (e.source === frame.contentWindow && e.data?.type === 'ready') {
        window.removeEventListener('message', onReady);
        resolve();
      }
    };
    window.addEventListener('message', onReady);
    frame.srcdoc = BOOT;
    setTimeout(resolve, 2500);
  });
  window.addEventListener('message', onMessage);
  return readyPromise;
}

async function onMessage(e) {
  if (!frame || e.source !== frame.contentWindow) return;
  const m = e.data;
  if (!m || typeof m !== 'object') return;
  if (m.type === 'rpc') {
    try {
      const value = await proxyRpc(m.url, m.options || {});
      frame.contentWindow.postMessage({ type: 'rpcres', id: m.id, ok: true, value }, '*');
    } catch (err) {
      frame.contentWindow.postMessage({ type: 'rpcres', id: m.id, ok: false, error: String(err.message || err) }, '*');
    }
  } else if (m.type === 'runres') {
    const p = runPending.get(m.id);
    if (!p) return;
    runPending.delete(m.id);
    m.ok ? p.res(m.value) : p.rej(new Error(m.error || 'Extension error'));
  } else if (m.type === 'log') {
    console.log('[extension]', m.msg);
  }
}

async function proxyRpc(url, options) {
  if (!/^https?:\/\//i.test(String(url))) throw new Error('Only http(s) URLs are allowed');
  const headers = options.headers && typeof options.headers === 'object'
    ? Object.entries(options.headers).map(([k, v]) => `${k}: ${v}`).join(';;')
    : '';
  let path = '/api/proxy?u=' + encodeURIComponent(url);
  if (options.referer) path += '&ref=' + encodeURIComponent(options.referer);
  if (headers) path += '&h=' + encodeURIComponent(headers);
  if (options.ua) path += '&ua=' + encodeURIComponent(options.ua);
  const res = await fetch(path, { headers: { Accept: '*/*' } });
  const body = await res.text();
  return { status: res.status, ok: res.ok, body, url, headers: {} };
}

export function runExtension(ext, method, args = []) {
  return ensureHost().then(() => new Promise((resolve, reject) => {
    const id = 'r' + (++seq);
    runPending.set(id, { res: resolve, rej: reject });
    frame.contentWindow.postMessage({
      type: 'run', id, method,
      code: ext.code || '',
      args: Array.isArray(args) ? args : []
    }, '*');
    setTimeout(() => {
      if (runPending.has(id)) {
        runPending.delete(id);
        reject(new Error('Extension timed out (30s)'));
      }
    }, 31000);
  }));
}

export function disposeHost() {
  if (frame) { frame.remove(); frame = null; readyPromise = null; }
}
