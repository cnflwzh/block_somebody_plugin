// One toolbar entry resolves the active tab on every open; it never starts analysis.
document.documentElement.classList.add("popup"); document.body.classList.add("popup");
try {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = new URL(tab?.url || "about:blank");
  const destination = ["x.com", "twitter.com"].includes(url.hostname) ? "manager.html?popup=1&site=x"
    : url.hostname === "www.bilibili.com" ? "bilibili.html?popup=1&site=bilibili" : "";
  if (destination && url.protocol === "https:" && !tab.incognito) location.replace(destination);
} catch { /* Restricted pages retain the explicit platform picker. */ }
