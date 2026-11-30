/* Observe rendered Bilibili comments only. No credentials or account actions. */
(() => {
  if (globalThis.BlockSBBiliPage) return;
  let config = null, route = "", timer, scanning = false, configSignature = "", rootsSeen = [];
  const observed = new WeakSet(), styles = new WeakMap(), sent = new Map(), screened = new Set(), waiting = new Map(), masked = new Set(); let reported = -1;
  const MASK = "data-blocksb-bili-mask", WAIT_LIMIT = 120000;
  const id = n => typeof n === "number" && !Number.isSafeInteger(n) ? "" : /^[1-9]\d{0,19}$/.test(String(n ?? "")) ? String(n) : "";
  const currentVideo = () => location.pathname.match(/^\/video\/(BV[a-zA-Z0-9]{10}|av[1-9]\d*)(?:\/|$)/)?.[1] || "";
  const schedule = () => { if (!timer) timer = setTimeout(() => { timer = null; scan(); }, 80); };
  function restore() { for (const el of masked) el.removeAttribute(MASK); masked.clear(); }
  function syncRoute() {
    const video = currentVideo();
    if (video !== route) { route = video; sent.clear(); screened.clear(); waiting.clear(); reported = -1; restore(); }
    return video;
  }
  function watch(root) {
    if (observed.has(root)) { const style = styles.get(root); if (style?.parentNode !== root) root.appendChild(style); return; }
    observed.add(root);
    const style = document.createElement("style");
    style.textContent = `[${MASK}]{position:relative!important;visibility:hidden!important;pointer-events:none!important}[${MASK}] *{visibility:hidden!important}[${MASK}]::after{visibility:visible!important;position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:var(--bg1,#f6f7f8);color:var(--text3,#9499a0);border-radius:6px;font-size:12px;content:'正在检测疑似 AI 评论…'}[${MASK}="hidden"]::after{content:'已隐藏 AI 评论'}`;
    root.appendChild(style);
    styles.set(root, style);
    // A single comment render mutates several nested shadow roots. Coalesce their callbacks.
    new MutationObserver(schedule).observe(root, { childList: true, subtree: true, characterData: true });
  }
  window.addEventListener("blocksb-bili-root", () => { if (config?.enabled) schedule(); });
  function collect(root, result) {
    watch(root);
    for (const el of root.querySelectorAll("*")) {
      if (el.matches("bili-comment-thread-renderer,bili-comment-renderer,bili-comment-reply-renderer,.reply-item,.sub-reply-item,.list-item[data-id],.reply-item[data-id]")) result.push(el);
      if (el.shadowRoot) collect(el.shadowRoot, result);
    }
  }
  function dataOf(el) {
    let data = null;
    const receive = event => {
      if (event.target !== el || typeof event.detail !== "string" || event.detail.length > 90000) return;
      try { data = JSON.parse(event.detail); } catch { /* Incomplete component data. */ }
    };
    el.addEventListener("blocksb-bili-data", receive);
    try { el.dispatchEvent(new Event("blocksb-bili-read", { bubbles: true, composed: true })); }
    finally { el.removeEventListener("blocksb-bili-data", receive); }
    return data;
  }
  function parse(data, element) {
    if (!data || typeof data !== "object") return null;
    const member = data.member, content = data.content;
    if (!id(data.rpid_str || data.rpid) || !id(member?.mid) || typeof content?.message !== "string") return null;
    if (id(data.root_str || data.root) && !id(data.parent_str || data.parent)) return null;
    const incomplete = content.message.length > 12000 || !!element?.querySelector(".view-more,.reply-content .show-more");
    const level = member.level_info?.current_level;
    return { id: id(data.rpid_str || data.rpid), userId: id(member.mid), name: String(member.uname || "").slice(0, 100), text: content.message.slice(0, 12000),
      parentId: id(data.parent_str || data.parent) || "0", rootId: id(data.root_str || data.root) || "0", level: Number.isInteger(level) ? level : null, postedAt: Number.isSafeInteger(data.ctime) ? data.ctime * 1000 : 0, incomplete };
  }
  function oldComment(el) {
    const own = selector => [...el.querySelectorAll(selector)].find(n => n.closest(".reply-item,.sub-reply-item,.list-item[data-id]") === el);
    const user = own("[data-user-id],a[href*='space.bilibili.com']"), body = own(".reply-content,.text,.reply-content-container");
    const userId = id(user?.dataset.userId) || id(user?.href?.match(/space\.bilibili\.com\/(\d+)/)?.[1]);
    const replyId = id(el.dataset.id || el.dataset.rpid || el.dataset.replyId);
    if (!userId || !replyId || !body?.textContent?.trim()) return null;
    const root = el.parentElement?.closest(".reply-item,.list-item[data-id]"), rootId = id(root?.dataset.id || root?.dataset.rpid || root?.dataset.replyId);
    // Legacy second-level replies do not reliably expose the direct parent; skip them rather than invent context.
    if (rootId) return null;
    const levelEl = own("[class*='level-'],[data-level]");
    const level = Number(levelEl?.dataset.level ?? levelEl?.className?.match?.(/level-?(\d)/)?.[1]);
    return { id: replyId, userId, name: user.textContent.trim().slice(0, 100), text: body.textContent.trim().slice(0, 12000), parentId: "0", rootId: "0",
      level: Number.isInteger(level) && level >= 0 && level <= 6 ? level : null, incomplete: body.textContent.length > 12000 || !!own(".view-more,.show-more") };
  }
  function candidate(reply) {
    if (config.whitelist.includes(reply.userId) || reply.userId === config.actorId) return false;
    const cutoff = config.withdrawn?.[reply.userId];
    if (cutoff && (!reply.postedAt || reply.postedAt <= cutoff)) return false;
    return globalThis.BlockSBBiliSignals.prefilter(reply, config.settings).eligible;
  }
  function paint(nodes, comments) {
    const keep = new Set(), verdicts = new Map((config.verdicts || []).map(v => [v.commentId, v.state]));
    const hiddenUsers = new Set(config.hiddenUsers || []), now = Date.now();
    for (const { element: el, parsed: reply } of nodes) {
      // Mask only the author's comment, not the thread containing other people's replies.
      if (el.matches("bili-comment-thread-renderer") && el.shadowRoot?.querySelector("bili-comment-renderer")) continue;
      let state = "";
      if (config.whitelist.includes(reply.userId) || reply.userId === config.actorId) continue;
      let parent = reply.parentId, protectedParent = false, completeChain = true; const visited = new Set([reply.id]);
      while (parent !== "0") {
        const p = comments.get(parent)?.parsed;
        if (!p || p.incomplete || visited.has(parent) || visited.size > 8) { completeChain = false; break; }
        if (config.whitelist.includes(p.userId)) { protectedParent = true; break; }
        visited.add(parent); parent = p.parentId;
      }
      if (protectedParent) continue;
      if (reply.rootId !== "0" && !visited.has(reply.rootId)) completeChain = false;
      const verdict = verdicts.get(reply.id);
      if (verdict === "visible" || hiddenUsers.has(reply.userId)) waiting.delete(reply.id);
      if (hiddenUsers.has(reply.userId)) state = "hidden";
      else if (verdict !== "visible" && !reply.incomplete && completeChain && candidate(reply)) {
        if (!waiting.has(reply.id)) waiting.set(reply.id, now);
        // Fail open if the bridge/queue cannot produce a result; a later confirmed hit can still hide.
        if (now - waiting.get(reply.id) < WAIT_LIMIT) state = "pending";
      }
      if (!state) continue;
      const target = el.matches(".reply-item,.list-item[data-id]") ? [...el.querySelectorAll(".reply-content,.text,.reply-content-container")].find(n => n.closest(".reply-item,.sub-reply-item,.list-item[data-id]") === el) : el;
      if (!target) continue;
      if (target.getAttribute(MASK) !== state) target.setAttribute(MASK, state);
      keep.add(target);
    }
    for (const el of masked) if (!keep.has(el)) el.removeAttribute(MASK);
    masked.clear(); for (const el of keep) masked.add(el);
    if (waiting.size > 5000) waiting.delete(waiting.keys().next().value);
  }
  function scan() {
    const video = syncRoute();
    if (!config?.enabled || config.video !== video || !video) { restore(); return; }
    if (scanning || document.hidden) return;
    scanning = true;
    try {
      const nodes = [], roots = [...document.querySelectorAll("bili-comments,#comment .reply-list,#comment .comment-list,.comment-container .reply-list")];
      for (const root of roots) { if (root.shadowRoot) collect(root.shadowRoot, nodes); else collect(root, nodes); }
      const page = dataOf(document);
      const matches = page?.bvid === video || `av${page?.aid}` === video;
      if (page?.bvid && !matches) { restore(); return; }
      const routeOid = video.startsWith("av") ? id(video.slice(2)) : matches ? id(page.aid) : "";
      const comments = new Map(), entries = [], foundOids = new Set();
      for (const el of nodes) {
        const data = dataOf(el), parsed = data ? parse(data, el) : oldComment(el);
        if (!parsed) continue;
        const ownOid = id(data?.oid_str || data?.oid);
        if (routeOid && ownOid && ownOid !== routeOid) continue;
        if (ownOid) foundOids.add(ownOid);
        const entry = { parsed, element: el };
        entries.push(entry); comments.set(parsed.id, entry);
      }
      const oid = routeOid || (foundOids.size === 1 ? foundOids.values().next().value : "");
      const title = (document.querySelector("h1.video-title")?.textContent || document.querySelector("h1")?.textContent || "").trim();
      const description = (document.querySelector(".basic-desc-info")?.textContent || "").trim();
      if (!oid || !title || title.length > 300 || description.length > 4000) { restore(); return; }
      paint(entries, comments);
      const items = []; let bytes = 0;
      for (const { parsed: reply } of comments.values()) {
        if (!reply.incomplete && screened.size < 100000) screened.add(reply.id);
        if (reply.incomplete || !candidate(reply)) continue;
        const parents = [], visited = new Set([reply.id]); let next = reply.parentId, valid = true;
        while (next !== "0") {
          const p = comments.get(next)?.parsed;
          if (!p || p.incomplete || visited.has(next) || parents.length >= 8) { valid = false; break; }
          parents.push(p); visited.add(next); next = p.parentId;
        }
        if (parents.some(p => config.whitelist.includes(p.userId))) continue;
        if (!valid || reply.rootId !== "0" && !visited.has(reply.rootId)) continue;
        const item = { video, oid, title, description, reply, parents };
        const signature = JSON.stringify([config.actorId, config.revision, item]);
        if (sent.get(reply.id) === signature) continue;
        if (bytes + signature.length > 250000) break;
        bytes += signature.length;
        sent.set(reply.id, signature); items.push(item);
        if (items.length === 20) break;
      }
      if (items.length || reported !== screened.size) {
        reported = screened.size;
        void globalThis.BlockSBBiliPage.report?.({ video, items, scanned: reported });
        if (items.length) schedule();
      }
      if (sent.size > 5000) sent.delete(sent.keys().next().value);
    } finally { scanning = false; }
  }
  function configure(value) {
    const signature = JSON.stringify(value);
    if (signature === configSignature) return;
    configSignature = signature;
    if (config?.actorId !== value.actorId || config?.revision !== value.revision || config?.enabled !== value.enabled) {
      sent.clear(); screened.clear(); waiting.clear(); reported = -1; restore();
    }
    config = value; schedule();
  }
  globalThis.BlockSBBiliPage = { configure, retry() { sent.clear(); schedule(); }, report: null };
  document.addEventListener("visibilitychange", schedule);
  // Poll only root identities and pending-mask deadlines while idle, not every descendant.
  // Existing roots are observed; attachShadow schedules newly created component trees.
  setInterval(() => {
    const previousRoute = route; syncRoute();
    if (!config?.enabled || document.hidden) return;
    const roots = [...document.querySelectorAll("bili-comments,#comment .reply-list,#comment .comment-list,.comment-container .reply-list")];
    const changed = roots.length !== rootsSeen.length || roots.some((root, i) => root !== rootsSeen[i]);
    rootsSeen = roots;
    const expired = [...waiting.values()].some(at => Date.now() - at >= WAIT_LIMIT)
      && [...masked].some(el => el.getAttribute(MASK) === "pending");
    if (changed || previousRoute !== route || expired) schedule();
  }, 1500);
})();
