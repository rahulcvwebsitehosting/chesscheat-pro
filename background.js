// Minimal MV3 service worker: opens the dedicated full-game Game Review page.
// The payload (moves, ratings, colours) is passed in the URL hash so no extra
// host/storage permission is needed and the extension page can render offline.
chrome.runtime.onMessage.addListener(function (msg, sender, respond) {
  if (!msg || msg.type !== 'cc-open-review') return;
  try {
    var url = chrome.runtime.getURL('game-review.html') + '#' + encodeURIComponent(msg.data || '{}');
    chrome.tabs.create({ url: url }, function () { respond && respond({ ok: true }); });
  } catch (e) {
    respond && respond({ ok: false, error: String((e && e.message) || e) });
  }
  return true;
});

// Clicking the extension's toolbar icon restores a hidden panel (and is the
// only way to reopen it once the user presses Hide).
chrome.action.onClicked.addListener(function (tab) {
  if (!tab || !tab.id) return;
  chrome.tabs.sendMessage(tab.id, { type: 'cc-show-panel' }, function () {
    void chrome.runtime.lastError;
  });
});
