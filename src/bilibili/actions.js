/* Runs only in the extension's isolated world on www.bilibili.com.
 * Page messages never reach this listener. Only the worker may submit a fixed relation action. */
(() => {
  const requests = new Map();
  const uid = value => typeof value === "string" && /^[1-9]\d{0,19}$/.test(value);
  const cookie = name => document.cookie.split(/;\s*/).find(part => part.startsWith(`${name}=`))?.slice(name.length + 1) || "";
  const actor = () => cookie("DedeUserID");
  async function submit(message) {
    const csrf = cookie("bili_jct");
    if (actor() !== message.actorId || !/^[a-f0-9]{32}$/i.test(csrf)) return { sent: false, reason: "account" };
    try {
      // Content-script fetch uses the Bilibili page origin. Worker-origin POSTs receive HTTP 412.
      const response = await fetch("https://api.bilibili.com/x/relation/modify", {
        method: "POST", credentials: "include", redirect: "error", signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ fid: message.userId, act: message.unblock ? "6" : "5", re_src: "14", csrf })
      });
      const data = await response.json().catch(() => null);
      return { sent: true, httpStatus: response.status, apiCode: Number.isInteger(data?.code) ? data.code : null };
    } catch { return { sent: true, uncertain: true }; }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab || window !== window.top
      || location.origin !== "https://www.bilibili.com"
      || sender.url && sender.url !== chrome.runtime.getURL("src/background.js")) return;
    if (message?.type === "BILI_ACTION_READY") { respond({ ready: requests.size < 100, actorId: actor() }); return; }
    if (message?.type !== "BILI_EXECUTE_RELATION") return;
    if (!uid(message.actorId) || !uid(message.userId) || message.actorId === message.userId
      || typeof message.unblock !== "boolean" || typeof message.requestId !== "string"
      || !/^[a-f0-9-]{36}$/i.test(message.requestId)) { respond({ sent: false, reason: "invalid" }); return; }
    // Duplicate delivery shares the same result and never submits a second POST.
    if (!requests.has(message.requestId)) {
      if (requests.size >= 100) { respond({ sent: false, reason: "capacity" }); return; }
      requests.set(message.requestId, submit(message));
    }
    requests.get(message.requestId).then(respond);
    return true;
  });
})();
