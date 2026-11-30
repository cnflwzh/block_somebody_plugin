// Selecting a platform changes only the extension view, never analysis authorization.
const slot = document.getElementById("platform-slot");
if (slot) {
  const shared = new URLSearchParams(location.search).get("shared") === "1";
  const current = location.pathname.endsWith("/bilibili.html") || shared && new URLSearchParams(location.search).get("site") === "bilibili" ? "bilibili" : "x";
  const icons = { bili: chrome.runtime.getURL("assets/ui/bilibili.svg"), biliMenu: chrome.runtime.getURL("assets/ui/bilibili-menu.svg"), x: chrome.runtime.getURL("assets/ui/platform-x-small.svg"), xMenu: chrome.runtime.getURL("assets/ui/platform-x.svg"), chev: chrome.runtime.getURL("assets/ui/platform-chevron.svg") };
  const img = (name, cls) => { const n = document.createElement("img"); n.src = icons[name]; n.alt = ""; n.className = cls; return n; };
  const trigger = document.createElement("button"); trigger.type = "button"; trigger.className = "platform-trigger"; trigger.dataset.platform = current;
  trigger.setAttribute("aria-haspopup", "menu"); trigger.setAttribute("aria-expanded", "false"); trigger.setAttribute("aria-label", "切换管理平台");
  const label = document.createElement("span"); label.textContent = current === "x" ? "X" : "Bilibili";
  trigger.append(img(current === "x" ? "x" : "bili", "platform-icon"), label, img("chev", "platform-chevron"));
  const menu = document.createElement("div"); menu.id = "platform-menu"; menu.className = "platform-menu"; menu.role = "menu"; menu.hidden = true; trigger.setAttribute("aria-controls", menu.id);
  const options = [], setOpen = open => { menu.hidden = !open; trigger.setAttribute("aria-expanded", String(open)); };
  for (const [value, name, description] of [["x", "X", "管理 X 的屏蔽任务"], ["bilibili", "Bilibili", "管理检测与黑名单"]]) {
    const option = document.createElement("button"); option.type = "button"; option.role = "menuitem"; option.className = "platform-option"; option.setAttribute("aria-current", String(value === current));
    const text = document.createElement("span"), title = document.createElement("strong"), sub = document.createElement("small"); title.textContent = name; sub.textContent = description;
    text.append(title, sub); option.append(img(value === "x" ? "xMenu" : "biliMenu", "platform-menu-icon"), text); menu.append(option); options.push({ option, sub, value, description });
    option.addEventListener("click", () => {
      setOpen(false); if (value === current && !shared) return;
      const params = new URLSearchParams(location.search), next = new URL(value === "bilibili" ? "bilibili.html" : "manager.html", location.href);
      next.searchParams.set("site", value);
      for (const key of ["popup", "theme"]) if (params.has(key)) next.searchParams.set(key, params.get(key));
      if (params.has("embedded")) chrome.tabs.create({ url: next.href }); else location.href = next.href;
    });
  }
  trigger.addEventListener("click", () => setOpen(menu.hidden));
  trigger.addEventListener("keydown", e => { if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); options[0].option.focus(); } });
  menu.addEventListener("keydown", e => { const i = options.findIndex(o => o.option === document.activeElement); if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) { e.preventDefault(); const next = e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length; options[next].option.focus(); } });
  document.addEventListener("pointerdown", e => { if (!slot.contains(e.target)) setOpen(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !menu.hidden) { setOpen(false); trigger.focus(); } });
  slot.append(trigger, menu);
  void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
    let active = ""; try { const host = new URL(tab?.url || "").hostname; active = host === "www.bilibili.com" ? "bilibili" : ["x.com", "twitter.com"].includes(host) ? "x" : ""; } catch { /* Restricted page. */ }
    for (const item of options) item.sub.textContent = item.value === active ? "当前网页" : item.description;
  }).catch(() => {});
}
