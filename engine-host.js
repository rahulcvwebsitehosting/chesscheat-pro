// Engine host page (regular extension page, embedded by the content script
// in a hidden iframe). A content script cannot construct a Worker from a
// chrome-extension:// URL — the document behind a content script is the web
// page, so the worker would be cross-origin and Chrome refuses it. Inside
// this extension-origin page the same construction is same-origin and legal,
// which is what allows the bundled Stockfish engines to run at all. The host
// owns the real Workers and relays UCI lines to/from the content script.
var workers = {};
window.addEventListener('message', function (e) {
  var d = e.data;
  if (!d || d.__ccEngineHost !== 1) return;
  if (d.action === 'create') {
    try {
      var w = new Worker(d.url);
      workers[d.id] = w;
      w.onmessage = function (ev) {
        parent.postMessage({ __ccEngineHost: 1, action: 'msg', id: d.id, data: String(ev.data || '') }, '*');
      };
      w.onerror = function (ev) {
        parent.postMessage({ __ccEngineHost: 1, action: 'error', id: d.id, message: (ev && ev.message) || 'worker error' }, '*');
      };
      parent.postMessage({ __ccEngineHost: 1, action: 'created', id: d.id }, '*');
    } catch (err) {
      parent.postMessage({ __ccEngineHost: 1, action: 'error', id: d.id, message: String((err && err.message) || err) }, '*');
    }
  } else if (d.action === 'send') {
    var wk = workers[d.id];
    if (wk) wk.postMessage(d.data);
  } else if (d.action === 'terminate') {
    var w2 = workers[d.id];
    if (w2) { try { w2.terminate(); } catch (e) {} delete workers[d.id]; }
  }
});
parent.postMessage({ __ccEngineHost: 1, action: 'ready' }, '*');
