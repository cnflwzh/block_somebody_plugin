/* Page collection and account-specific filtering share this extension's isolated world. */
(() => {
  let config, route = "", updating = false, refreshAgain = false, retryTimer;
  const page = globalThis.BlockSBBiliPage;
  const retry = () => { clearTimeout(retryTimer); retryTimer = setTimeout(page.retry, 15000); };
  const video = () => location.pathname.match(/^\/video\/(BV[a-zA-Z0-9]{10}|av[1-9]\d*)(?:\/|$)/)?.[1] || "";
  async function refresh() {
    if (updating) { refreshAgain = true; return; } updating = true;
    try {
      const requestedVideo = video();
      const result = requestedVideo ? await chrome.runtime.sendMessage({ type: "BILI_SNAPSHOT" }) : null;
      if (requestedVideo !== video()) { refreshAgain = true; return; }
      config = result?.ok ? result.data : { enabled: false, video: requestedVideo };
      route = requestedVideo; page.configure(config);
    } catch {
      config = null;
      page.configure({ enabled: false, video: video() });
    }
    finally { updating = false; if (refreshAgain) { refreshAgain = false; void refresh(); } }
  }
  page.report = async ({ video: observedVideo, items, scanned }) => {
    if (!config?.enabled || !observedVideo || observedVideo !== video() || config.video !== observedVideo) return;
    try {
      const result = await chrome.runtime.sendMessage({ type: "BILI_OBSERVE", actorId: config.actorId, revision: config.revision, items, scanned });
      if (!result?.ok || result.data?.retryable) retry();
      void refresh();
    } catch { retry(); }
  };
  chrome.runtime.onMessage.addListener(message => { if (message?.type === "BILI_CHANGED") void refresh(); });
  setInterval(() => { if (video() !== route) void refresh(); }, 1500);
  // Recover missed worker notifications and restore masks after a stalled/disconnected bridge.
  setInterval(() => { if (!document.hidden && video()) void refresh(); }, 15000);
  void refresh();
})();
