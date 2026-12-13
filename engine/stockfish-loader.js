// Loader worker for the bundled Stockfish Wasm build (stockfish.wasm).
// Bridges the emscripten module's message API to plain UCI postMessage lines,
// so the rest of the extension talks to it exactly like the Chess.com worker.
// UCI messages that arrive before the engine is instantiated are queued and
// replayed once it is ready. If WebAssembly threads / SharedArrayBuffer are
// unavailable in this context the loader reports 'engineerror' promptly so
// the caller can fall back to another engine candidate.
var pending = [];
var eng = null;
self.onmessage = function (e) {
  if (eng) eng.postMessage(e.data);
  else pending.push(e.data);
};
self.onerror = function (err) {
  postMessage('engineerror ' + (err && err.message ? err.message : err));
};
importScripts('./stockfish.js');
Stockfish().then(function (engine) {
  eng = engine;
  engine.addMessageListener(function (line) { postMessage(line); });
  pending.forEach(function (m) { eng.postMessage(m); });
  pending = [];
}).catch(function (err) {
  postMessage('engineerror ' + (err && err.message ? err.message : err));
});
