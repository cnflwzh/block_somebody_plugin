const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
if (params.has("popup")) { document.documentElement.classList.add("popup"); document.body.classList.add("popup"); }
if (["light", "dim", "dark"].includes(params.get("theme"))) document.documentElement.dataset.theme = params.get("theme");
const labels = { queued: "待检测", analyzing: "检测中", hidden: "仅隐藏", pending: "待拉黑", running: "提交中", submitted: "已提交", normal: "未命中", uncertain_analysis: "判定不确定", cancelled: "已取消", failed: "失败", uncertain: "结果待核实", undo_pending: "待撤销", undo_running: "撤销中", undo_failed: "撤销失败", undo_uncertain: "撤销待核实", unblocked: "已撤销", preexisting: "原已拉黑", protected: "关注保护" };
const active = ["queued", "analyzing", "pending", "running", "undo_pending", "undo_running"], attention = ["failed", "uncertain", "undo_failed", "undo_uncertain"];
const viewKey = "blocksb.bilibili-view.v1";
const whiteDraftKey = "blocksb.bilibili-white-draft.v1";
let initialView = ["overview", "records", "rules", "whitelist"].includes(params.get("view")) ? params.get("view") : "";
if (!initialView) {
  try {
    const rememberedView = localStorage.getItem(viewKey);
    if (["overview", "records", "rules", "whitelist"].includes(rememberedView)) initialView = rememberedView;
  } catch { /* View memory is optional. */ }
}
let state, view = initialView || "overview", detailId = "", account = "", limit = 30, dirty = false, refreshing = false, refreshAgain = false, mutating = false, toastTimer, signature = "", whiteReturn = "overview", refreshTimer;
const draftKey = "blocksb.bilibili-settings-draft.v1", draftFields = ["actionMode", "skipFollowing", "threshold", "confidence", "levelBelow", "nameWords", "selfWords", "ownerWords", "assistantWords", "prompt"];
let draft = {}, draftStored = true;
try { const saved = JSON.parse(localStorage.getItem(draftKey) || "{}"); for (const name of draftFields) if (typeof saved?.[name] === "boolean" || typeof saved?.[name] === "string" && saved[name].length <= 8000) draft[name] = saved[name]; } catch { /* Drafts are optional; never store credentials. */ }
dirty = Object.keys(draft).length > 0;
function node(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
function button(text, action, cls = "text-button") { const n = node("button", text, cls); n.type = "button"; n.addEventListener("click", action); return n; }
function toast(text) { clearTimeout(toastTimer); $("bili-toast").textContent = text; $("bili-toast").hidden = false; toastTimer = setTimeout(() => { $("bili-toast").hidden = true; }, 4500); }
async function send(type, data = {}) { const r = await chrome.runtime.sendMessage({ type, ...data }); if (!r?.ok) throw new Error(r?.error || "后台未响应，请重新加载扩展"); return r.data; }
function setBusy(value) {
  mutating = value;
  $("enabled").disabled = $("action-mode").disabled = $("rules-fields").disabled = !state || value;
  $("save-rules").disabled = !state || value || !dirty;
  $("discard-rules").disabled = value;
  $("save-rules").textContent = value ? "保存中…" : "保存设置";
}
function persistDraft() {
  dirty = Object.keys(draft).length > 0;
  draftStored = true;
  try { if (dirty) localStorage.setItem(draftKey, JSON.stringify(draft)); else localStorage.removeItem(draftKey); }
  catch { draftStored = false; }
  $("rules-feedback").textContent = dirty ? draftStored ? "未保存 · 草稿已保留" : "尚未保存；本机无法保留草稿，请勿关闭页面" : "";
  $("discard-rules").hidden = !dirty; setBusy(mutating);
}
function fillRules() {
  if (!state) return;
  for (const name of draftFields) {
    const field = $("rules-form").elements.namedItem(name), saved = state.settings[name];
    const value = Object.hasOwn(draft, name) ? draft[name] : Array.isArray(saved) ? saved.join("\n") : ["threshold", "confidence"].includes(name) ? String(Math.round(saved * 100)) : saved;
    if (field.type === "checkbox") field.checked = value === true;
    else if (field.value !== String(value)) field.value = String(value);
  }
  $("discard-rules").hidden = !dirty;
  if (dirty && !mutating) $("rules-feedback").textContent = draftStored ? "未保存 · 草稿已保留" : "尚未保存；本机无法保留草稿，请勿关闭页面";
}
async function mutate(type, data, message) {
  if (mutating) return false; setBusy(true);
  try { await send(type, data); if (message) toast(message); await refresh(); return true; }
  catch (e) { toast(e.message); await refresh(); return false; }
  finally { setBusy(false); }
}
function navigate(next) {
  if (next === "whitelist" && view !== "whitelist") whiteReturn = view;
  view = next;
  if (next !== "detail") try { localStorage.setItem(viewKey, next); } catch { /* View memory is optional. */ }
  for (const id of ["overview", "records", "detail", "rules", "whitelist"]) $(id).hidden = id !== next;
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-selected", String(b.dataset.view === (next === "detail" ? "records" : next)));
  render(); document.scrollingElement.scrollTop = 0;
}
function showDetail(id) { detailId = id; navigate("detail"); }
const scoped = () => state.records.filter(r => r.actorId === (account || state.actorId));
const summary = r => `${r.evidence.reply.level === null ? "等级未知" : `Lv.${r.evidence.reply.level}`} · ${r.hints.join(" + ")}`;
function row(r) {
  const el = node("article", undefined, "bili-record"), identity = node("div", undefined, "identity");
  identity.append(node("strong", r.name || `UID ${r.userId}`), node("p", summary(r), "hint"));
  el.append(node("div", (r.name || "?").slice(0, 1), "bili-avatar"), identity, node("span", labels[r.status] || r.status, `bili-status${attention.includes(r.status) || ["queued", "analyzing", "pending"].includes(r.status) ? " attention" : ""}`), button("展开", () => showDetail(r.id)));
  return el;
}
function fillList(target, records, empty) { target.replaceChildren(...(records.length ? records.map(row) : [node("p", empty, "bili-empty")])); }
function renderRecords() {
  const value = $("search").value.trim().toLowerCase(), filter = $("status-filter").value;
  const groups = { active, hidden: ["hidden"], submitted: ["submitted", "preexisting"], attention, normal: ["normal", "uncertain_analysis", "protected"], cancelled: ["cancelled", "unblocked"] };
  const records = scoped().filter(r => (!value || `${r.name} ${r.userId}`.toLowerCase().includes(value)) && (filter === "all" || groups[filter]?.includes(r.status)));
  fillList($("record-list"), records.slice(0, limit), "暂无符合条件的记录"); $("more").hidden = records.length <= limit;
}
function renderDetail() {
  const root = $("record-detail"), r = state.records.find(r => r.id === detailId); root.replaceChildren();
  if (!r) { root.append(node("p", "记录不存在或已过期", "bili-empty")); return; }
  const heading = node("div", undefined, "bili-detail-heading"), back = button("", () => navigate("records"), "back-button"), arrow = node("img");
  arrow.src = chrome.runtime.getURL("assets/ui/platform-back.svg"); arrow.alt = ""; back.setAttribute("aria-label", "返回检测记录"); back.append(arrow);
  heading.append(back, node("h2", "判定详情"), node("span", r.status === "submitted" ? "已提交拉黑" : labels[r.status], "bili-status"));
  const identity = node("div", undefined, "bili-identity");
  identity.append(node("strong", r.name || `UID ${r.userId}`), node("span", r.evidence.reply.level === null ? "等级未知" : `Lv.${r.evidence.reply.level}`, "bili-level"), node("span", `UID ${r.userId}`, "hint"));
  const quote = node("div", undefined, "bili-quote"), context = node("div", undefined, "quote-context"); context.hidden = true;
  const label = button("评论内容", () => { context.hidden = !context.hidden; label.setAttribute("aria-expanded", String(!context.hidden)); }, "quote-label");
  label.setAttribute("aria-label", "查看送检上下文"); label.setAttribute("aria-expanded", "false"); label.title = "点击查看送检上下文";
  context.append(node("p", `视频：${r.evidence.title}`, "hint"));
  if (r.evidence.description) context.append(node("p", r.evidence.description));
  for (const p of r.evidence.parents) context.append(node("p", p.text));
  if (!r.evidence.parents.length) context.append(node("p", "直接评论视频，无父评论；未读取视频画面。", "hint"));
  const link = node("a", "打开原视频 ↗"); link.href = r.evidence.url; link.target = "_blank"; link.rel = "noopener noreferrer";
  context.append(link, node("p", `记录时间：${new Date(r.updated || r.created).toLocaleString()}`, "hint"));
  quote.append(label, node("p", r.evidence.reply.text, "quote-text"), context);
  const tags = node("div", undefined, "bili-tags"); tags.append(...r.hints.map(h => node("span", h)));
  root.append(heading, identity, quote, tags);
  if (r.decision) {
    const d = r.decision, result = node("div", undefined, "bili-result");
    result.append(node("strong", `模型判定：${({ ai_generated: "疑似 AI 账号", human_like: "自然交流", uncertain: "不确定" })[d.label] || d.label}`), node("span", `判定分数 ${Math.round(d.score * 100)}%`, "decision-score"), node("span", `置信度 ${Math.round(d.confidence * 100)}%`));
    const reached = d.label === "ai_generated" && d.score >= state.settings.threshold && d.confidence >= state.settings.confidence;
    root.append(result, node("p", r.status === "hidden" ? "已隐藏该账号在本视频评论区的评论，未加入 B 站黑名单。" : reached ? "已结合评论上下文判断；达到当前设置的判定与置信度阈值。" : "本次结果未命中，临时隐藏的评论已恢复。", "hint"));
  }
  if (r.error) root.append(node("p", r.error, "notice warning"));
  const actions = node("div", undefined, "bili-actions"), own = r.actorId === state.actorId;
  if (own && r.status === "failed" && r.diagnostic?.stage === "block" && !r.owned && !r.undoRequested)
    actions.append(button("重试拉黑", () => mutate("BILI_RETRY_BLOCK", { id: r.id }, "已重新排队；提交前会重新核对账号与保护规则"), "subtle"));
  const canUndo = own && (["hidden", "queued", "analyzing", "pending", "running"].includes(r.status) || r.owned && ["submitted", "undo_failed"].includes(r.status));
  if (canUndo) {
    const isCancel = ["queued", "analyzing", "pending"].includes(r.status);
    const isHidden = r.status === "hidden";
    actions.append(button(isHidden ? "恢复显示" : isCancel ? "取消处理" : "撤销拉黑", () => mutate("BILI_UNDO", { id: r.id }, "已请求撤销；旧证据不再触发自动处理"), "subtle"), button(isHidden ? "恢复并加入白名单" : isCancel ? "取消并加入白名单" : "撤销并加入白名单", () => mutate("BILI_UNDO", { id: r.id, whitelist: true }, "已请求撤销并加入白名单"), "primary"));
  }
  if (own && ["uncertain", "undo_uncertain"].includes(r.status)) actions.append(button("核实状态", () => mutate("BILI_RECONCILE", { id: r.id }, "已读取当前黑名单关系"), "subtle"));
  if (own && !canUndo && !state.whitelist.some(w => w.actorId === r.actorId && w.userId === r.userId)) actions.append(button("加入白名单", () => mutate("BILI_WHITE_ADD", { userId: r.userId, name: r.name }, "已加入白名单；不会自动撤销历史拉黑"), "subtle"));
  if (actions.children.length) root.append(actions);
  const actor = r.actorId === state.actorId && state.actorName ? state.actorName : `UID ${r.actorId}`;
  root.append(node("p", `当前操作账号：${actor} · ${r.status === "submitted" ? "请求已提交，未额外核实黑名单关系。" : labels[r.status]}`, "bili-detail-footer"));
  if (!own) root.append(node("p", "切换到该记录的 B 站操作账号后才能撤销。", "hint"));
}
function renderWhitelist() {
  const items = state.whitelist.filter(w => w.actorId === state.actorId);
  $("white-list").replaceChildren(...items.map(w => {
    const r = node("div", undefined, "bili-record"), name = node("div", undefined, "identity"); name.append(node("strong", w.name || `UID ${w.userId}`), node("p", `UID ${w.userId}`, "hint"));
    r.append(name, button("移除", () => mutate("BILI_WHITE_REMOVE", { userId: w.userId }, "已移除白名单"))); return r;
  })); if (!items.length) $("white-list").append(node("p", state.actorId ? "当前账号暂无白名单" : "请先登录 B 站", "bili-empty"));
}
function render() {
  if (!state) return;
  setBusy(mutating); $("enabled").checked = state.settings.enabled;
  $("run-state").textContent = !state.settings.enabled ? "未开启" : state.error ? "已暂停，需处理" : state.loginError ? "等待登录" : state.debugDryRun ? "禁止屏蔽保护中" : "正在观察评论";
  $("off-content").hidden = state.settings.enabled; $("on-content").hidden = !state.settings.enabled;
  const hideOnly = state.settings.actionMode === "hide";
  const apiName = state.apiFormat === "openai_decisions" ? "GPT Decisions" : "Jev";
  $("action-mode").value = state.settings.actionMode || "block"; $("action-mode").disabled = mutating;
  $("settings-connection").textContent = state.configured ? `已配置 · ${apiName} · ${state.model || ""} · X 与 B 站共用` : "尚未配置 · 点击连接模型";
  $("mode-intro").textContent = "初筛命中先隐藏，模型未命中或不确定时恢复。";
  $("mode-result-title").textContent = hideOnly ? "仅在本地隐藏" : "隐藏并加入黑名单";
  $("mode-result-description").textContent = hideOnly ? "命中后继续隐藏，不占用 B 站黑名单，可随时恢复。" : "命中后使用当前 B 站账号拉黑，保留依据并支持撤销。";
  $("count-result-label").textContent = hideOnly ? "已隐藏" : "已提交拉黑";
  $("bili-connection").hidden = state.settings.enabled;
  $("connection-state").textContent = state.configured ? `${apiName} 已连接` : "模型未配置";
  $("connection-state").dataset.connected = String(state.configured); $("connection-state").title = state.model || "";
  $("actor-state").textContent = state.actorId ? `B 站账号：${state.actorName || `UID ${state.actorId}`}` : "未登录 B 站";
  $("run-state").style.color = state.settings.enabled && !state.error && !state.loginError ? "var(--green)" : "";
  $("overview-more").textContent = state.settings.enabled ? "查看全部记录" : "调整检测规则";
  $("overview-more").dataset.go = state.settings.enabled ? "records" : "rules";
  $("level-summary").textContent = `昵称词组、低于 ${state.settings.levelBelow} 级作为辅助线索，不单独定性`;
  $("page-progress").textContent = state.pageStats ? `本页已初筛 ${state.pageStats.scanned} 条评论 · ${state.pageStats.sent} 个账号送检` : "等待视频评论区加载";
  const notice = state.error || (state.settings.enabled && state.loginError) || (!state.configured || state.needsOnboarding ? "请先在共用设置中完成初始配置并连接模型。" : state.debugDryRun ? "后台“禁止屏蔽”保护已开启；B 站操作队列暂缓，模型检测仍可能继续。" : "");
  $("message").hidden = !notice; $("message").replaceChildren(node("span", notice));
  if (!state.configured || state.needsOnboarding) $("message").append(button("连接模型", openShared));
  if (state.error) $("message").append(button("恢复队列", () => mutate("BILI_RESUME", {}, "已恢复队列；结果未知的操作不会重试")));
  const own = state.records.filter(r => r.actorId === state.actorId);
  for (const [id, statuses] of [["queued", ["queued"]], ["analyzing", ["analyzing"]], ["submitted", [hideOnly ? "hidden" : "submitted"]]]) $("count-" + id).textContent = own.filter(r => statuses.includes(r.status)).length;
  if (view === "overview") fillList($("recent-list"), own.slice(0, 2), "等待在视频评论区遇到符合初筛特征的账号");
  const accounts = [...new Set([state.actorId, ...state.records.map(r => r.actorId)].filter(Boolean))];
  if (!accounts.includes(account)) account = state.actorId || accounts[0] || "";
  if (accounts.length) {
    $("account-filter").replaceChildren(...accounts.map(id => { const o = node("option", `UID ${id}${id === state.actorId ? "（当前）" : ""}`); o.value = id; return o; }));
    $("account-filter").value = account; $("account-filter").disabled = false;
  } else {
    const emptyOption = node("option", "暂无操作账号"); emptyOption.value = "";
    $("account-filter").replaceChildren(emptyOption); $("account-filter").disabled = true;
  }
  fillRules();
  if (view === "records") renderRecords(); if (view === "detail") renderDetail(); if (view === "whitelist") renderWhitelist();
}
async function refresh() {
  if (refreshing) { refreshAgain = true; return; } refreshing = true;
  try { const next = await send("BILI_SNAPSHOT"); const nextSignature = JSON.stringify(next); if (nextSignature !== signature) { state = next; signature = nextSignature; render(); } }
  catch (e) { signature = ""; if (!state) { $("run-state").textContent = "读取失败"; $("settings-connection").textContent = "读取失败"; } $("message").hidden = false; $("message").textContent = e.message; }
  finally { refreshing = false; if (refreshAgain) { refreshAgain = false; void refresh(); } }
}
for (const b of document.querySelectorAll("[data-view],[data-go]")) b.addEventListener("click", () => navigate(b.dataset.view || b.dataset.go));
function openShared() {
  const url = new URL("manager.html?tab=settings&section=general&shared=1&site=bilibili", location.href);
  for (const key of ["popup", "theme"]) if (params.has(key)) url.searchParams.set(key, params.get(key));
  location.href = url.href;
}
$("shared-settings").addEventListener("click", () => navigate("rules"));
$("open-shared").addEventListener("click", openShared);
$("white-back").addEventListener("click", () => navigate(whiteReturn));
$("enabled").addEventListener("change", async () => {
  const enabled = $("enabled").checked;
  await mutate("BILI_SETTINGS", { settings: { enabled } }, enabled ? "已按当前工作模式开启 B 站自动检测" : "已关闭；评论恢复，未发送的任务已取消");
  $("enabled").checked = !!state?.settings.enabled;
});
$("action-mode").addEventListener("change", async () => {
  const actionMode = $("action-mode").value;
  if (await mutate("BILI_SETTINGS", { settings: { actionMode } }, actionMode === "hide" ? "已切换为仅隐藏；已提交的拉黑保留" : "已切换为隐藏并拉黑")) {
    if (Object.hasOwn(draft, "actionMode")) { delete draft.actionMode; persistDraft(); }
  }
  $("action-mode").value = state?.settings.actionMode || "block";
});
const savedFieldValue = name => {
  const saved = state?.settings?.[name];
  if (saved === undefined) return undefined;
  return Array.isArray(saved) ? saved.join("\n") : ["threshold", "confidence"].includes(name) ? String(Math.round(saved * 100)) : typeof saved === "boolean" ? saved : String(saved);
};
$("rules-form").addEventListener("input", event => {
  const field = event.target;
  if (!draftFields.includes(field.name) || mutating) return;
  const value = field.type === "checkbox" ? field.checked : field.value;
  if (state && value === savedFieldValue(field.name)) delete draft[field.name];
  else draft[field.name] = value;
  persistDraft();
});
$("discard-rules").addEventListener("click", () => { draft = {}; persistDraft(); fillRules(); });
// A required advanced field must be expanded before the browser tries to focus it.
$("rules-form").addEventListener("invalid", event => {
  let parent = event.target.parentElement;
  while (parent && parent !== $("rules-form")) { if (parent.tagName === "DETAILS") parent.open = true; parent = parent.parentElement; }
}, true);
$("rules-form").addEventListener("submit", async event => {
  event.preventDefault(); if (mutating || !dirty || !state) return;
  const settings = {};
  // Save only edited fields so a different settings window cannot lose unrelated changes.
  for (const [name, value] of Object.entries(draft)) {
    settings[name] = name.endsWith("Words") ? String(value).split(/[\n,，]/).map(s => s.trim()).filter(Boolean)
      : ["threshold", "confidence"].includes(name) ? Number(value) / 100 : name === "levelBelow" ? Number(value) : value;
  }
  setBusy(true); $("rules-feedback").textContent = "正在保存…";
  try {
    await send("BILI_SETTINGS", { settings }); draft = {}; persistDraft(); signature = "";
    await refresh(); $("rules-feedback").textContent = "已保存"; toast("B 站设置已保存");
  } catch (e) { $("rules-feedback").textContent = e.message; toast(e.message); }
  finally { setBusy(false); }
});
try {
  const savedWhite = JSON.parse(localStorage.getItem(whiteDraftKey) || "null");
  if (typeof savedWhite?.uid === "string") $("white-uid").value = savedWhite.uid.slice(0, 20);
  if (typeof savedWhite?.name === "string") $("white-name").value = savedWhite.name.slice(0, 100);
} catch { /* Drafts are optional. */ }
$("white-form").addEventListener("input", () => {
  const uidValue = $("white-uid").value, nameValue = $("white-name").value;
  try {
    if (!uidValue && !nameValue) localStorage.removeItem(whiteDraftKey);
    else localStorage.setItem(whiteDraftKey, JSON.stringify({ uid: uidValue.slice(0, 20), name: nameValue.slice(0, 100) }));
  } catch { /* Drafts are optional. */ }
});
$("white-form").addEventListener("submit", async e => {
  e.preventDefault();
  if (await mutate("BILI_WHITE_ADD", { userId: $("white-uid").value.trim(), name: $("white-name").value.trim() }, "已加入当前账号的 B 站白名单")) {
    $("white-form").reset();
    try { localStorage.removeItem(whiteDraftKey); } catch { /* Drafts are optional. */ }
  }
});
$("resume").addEventListener("click", () => mutate("BILI_RESUME", {}, "队列已恢复；失败或未知请求不会自动重发"));
for (const id of ["search", "status-filter", "account-filter"]) $(id).addEventListener(id === "search" ? "input" : "change", () => { if (id === "account-filter") account = $(id).value; limit = 30; renderRecords(); });
$("more").addEventListener("click", () => { limit += 30; renderRecords(); });
chrome.runtime.onMessage.addListener(m => { if (["BILI_CHANGED", "STATE_CHANGED"].includes(m?.type) && !document.hidden) { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 120); } });
document.addEventListener("visibilitychange", () => { if (!document.hidden) void refresh(); });
navigate(view); void refresh();
