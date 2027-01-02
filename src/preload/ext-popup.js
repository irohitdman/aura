// Minimal activeTab + scripting bridge for MV3 extension popups inside Aura.
const { ipcRenderer } = require('electron');

function ensureChromeApi() {
  window.chrome = window.chrome || {};

  // Provide chrome.tabs.query for { active: true, currentWindow: true }
  window.chrome.tabs = window.chrome.tabs || {};
  const origQuery = typeof window.chrome.tabs.query === 'function' ? window.chrome.tabs.query.bind(window.chrome.tabs) : null;
  window.chrome.tabs.query = async (queryInfo, cb) => {
    try {
      if (queryInfo && (queryInfo.active || queryInfo.currentWindow)) {
        const tab = await ipcRenderer.invoke('ext-popup:tab');
        const out = tab ? [tab] : [];
        if (typeof cb === 'function') cb(out);
        return out;
      }
      if (origQuery) return origQuery(queryInfo, cb);
    } catch (_) {}
    const fallback = [];
    if (typeof cb === 'function') cb(fallback);
    return fallback;
  };

  // Provide chrome.scripting.executeScript({ target: { tabId }, func, args })
  window.chrome.scripting = window.chrome.scripting || {};
  window.chrome.scripting.executeScript = async (details) => {
    if (!details || typeof details.func !== 'function') {
      throw new Error('Only function injection is supported in Aura extension popups.');
    }
    const fnSource = details.func.toString();
    const args = Array.isArray(details.args) ? details.args : [];
    return ipcRenderer.invoke('ext-popup:exec', { fnSource, args });
  };
}

ensureChromeApi();
window.close = () => {
  ipcRenderer.send('ext-popup:close');
};
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') ipcRenderer.send('ext-popup:close');
});
