import { DEFAULTS, DEFAULT_PROMPT, LEGACY_PROMPTS, POLICY_VERSION, normalizeSettings, sanitizeEvidence, prefilter, policyKey, buildRequest, parseDecision, shouldBlock, uid, videoKey } from "./core.js";
import { session, relation, modify } from "./api.js";
import { read as sharedRead, key } from "../lib/store.js";
import { askJevCached, requestKey } from "../lib/jev-cache.js";
import { LEGAL_VERSION } from "../lib/legal.js";
import { loadState, saveState } from "./store.js";

const STORAGE = "blocksb.bilibili.v1", ALARM = "blocksb-bilibili", TTL = 30 * 86400000;
const busyStatuses = ["queued", "analyzing", "pending", "running", "undo_pending", "undo_running"];
const protectedStatuses = [...busyStatuses, "hidden", "submitted", "uncertain", "undo_uncertain", "undo_failed", "preexisting"];
let db, chain = Promise.resolve(), draining = false, controller, timer, notifyTimer, notifyPages = false;
const pageStats = new Map();
const ready = (async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  db = await loadState() || (await chrome.storage.local.get(STORAGE))[STORAGE] || { settings: structuredClone(DEFAULTS), revision: 0, records: [], whitelist: [], seen: {}, withdrawn: {}, error: "", nextActionAt: 0 };
  db.settings = normalizeSettings(db.settings);
  // Older versions only saved this exact mutation error. Infer its phase only from a matching
  // definite failed block; unknown/undo/read failures must not be silently resumed.
  if (!db.errorKind && /^B 站限制请求（HTTP (?:401|403|412|429)）/.test(db.error || "")
    && db.records.some(r => r.status === "failed" && r.error === db.error && !r.owned && !r.undoRequested)) db.errorKind = "block";
  if (db.policyVersion !== POLICY_VERSION) {
    // Upgrade the shipped default only; never replace a user's edited instructions.
    if (LEGACY_PROMPTS.includes(db.settings.prompt)) db.settings.prompt = DEFAULT_PROMPT;
    db.policyVersion = POLICY_VERSION; db.revision++;
    for (const r of db.records) if (["queued", "analyzing", "pending"].includes(r.status)) { delete db.seen[r.hash]; r.status = "cancelled"; r.error = "判定规则已升级，旧的未提交任务已取消"; }
  }
  for (const r of db.records) {
    if (r.status === "analyzing") { r.status = "failed"; r.error = "检测被后台重启中断；不会重复发送同一证据"; }
    if (["running", "undo_running"].includes(r.status)) { r.status = r.sending ? (r.status === "undo_running" ? "undo_uncertain" : "uncertain") : (r.status === "undo_running" ? "undo_pending" : "pending"); r.error = r.sending ? "后台中断，提交结果未知；请先核实" : ""; }
  }
  await saveState(db);
})();
async function read() { await ready; await chain; return structuredClone(db); }
function change(fn) {
  const run = chain.then(async () => {
    await ready; const next = structuredClone(db), result = fn(next), cutoff = Date.now() - TTL;
    next.seen = Object.fromEntries(Object.entries(next.seen).filter(([, at]) => at > cutoff).slice(-10000));
    const keep = next.records.filter(r => protectedStatuses.includes(r.status));
    const recent = next.records.filter(r => !protectedStatuses.includes(r.status)).slice(-200);
    next.records = [...keep, ...recent].sort((a, b) => a.created - b.created);
    await saveState(next); db = next; return result;
  }); chain = run.catch(() => {}); return run;
}
const allowed = (d, actor, user) => d.whitelist.some(w => w.actorId === actor && w.userId === user);
const evidenceProtected = (d, actor, evidence) => [evidence.reply, ...evidence.parents].some(p => allowed(d, actor, p.userId));
// Undo invalidates comments posted before withdrawal, including previously unseen old replies.
const withdrawn = (d, r) => { const at = d.withdrawn[`${r.actorId}:${r.userId}`]; return !!at && (!r.evidence.reply.postedAt || r.evidence.reply.postedAt <= at); };
function notify(pages = true) {
  notifyPages ||= pages;
  clearTimeout(notifyTimer); notifyTimer = setTimeout(async () => {
    const broadcast = notifyPages; notifyPages = false;
    chrome.runtime.sendMessage({ type: "BILI_CHANGED" }).catch(() => {});
    if (!broadcast) return;
    const tabs = await chrome.tabs.query({ url: "https://www.bilibili.com/*" });
    await Promise.allSettled(tabs.filter(t => !t.incognito).map(t => chrome.tabs.sendMessage(t.id, { type: "BILI_CHANGED" })));
  }, 120);
}
function wake(delay = 0) { clearTimeout(timer); timer = setTimeout(() => void drain().catch(() => {}), delay); }
const getConnection = () => sharedRead(d => ({ settings: d.settings, legal: d.legalAcceptance, debugDryRun: !!d.debugDryRun }));
function authorized(d, r, connection) {
  const current = d.records.find(item => item.id === r.id);
  return !!current && ["queued", "analyzing", "pending"].includes(current.status) && d.settings.enabled && !d.error
    && !evidenceProtected(d, r.actorId, r.evidence) && !withdrawn(d, r) && !current.undoRequested && r.fingerprint === policyKey(d.settings, connection.settings);
}
async function updateRecord(id, values) { await change(d => { const r = d.records.find(r => r.id === id); if (r) Object.assign(r, values, { updated: Date.now() }); }); notify(); }

/** One worker owns analysis and mutation. Persist before submitting; unknown POSTs never replay. */
async function drain() {
  if (draining) return; draining = true;
  let completed = 0;
  try {
    for (; completed < 8; completed++) {
      const state = await read(); if (state.error) break;
      let login; try { login = await session(); } catch { break; }
      const r = state.records.find(r => r.actorId === login.actorId && r.status === "undo_pending")
        || state.records.find(r => r.actorId === login.actorId && ["pending", "queued"].includes(r.status));
      if (!r) break;
      const connection = await getConnection();
      if (r.status !== "undo_pending" && !authorized(state, r, connection)) { await updateRecord(r.id, { status: "cancelled", error: "自动检测已关闭、规则变化或账号已受保护" }); continue; }
      if (r.status === "queued") { await analyze(r, state, connection); continue; }
      if (connection.debugDryRun) break;
      if (state.nextActionAt > Date.now()) { wake(state.nextActionAt - Date.now()); break; }
      await act(r, r.status === "undo_pending");
    }
  } finally {
    draining = false;
    // Yield after eight items without waiting for the 30-second recovery alarm.
    if (completed === 8) wake();
  }
}
async function analyze(record, state, connection) {
  controller = new AbortController(); const signal = controller.signal;
  try {
    const secret = await key(); if (!secret) throw new Error("请先配置 Jev 连接");
    const started = await change(d => {
      const r = d.records.find(r => r.id === record.id);
      if (!r || r.status !== "queued" || signal.aborted || !authorized(d, r, connection)) return false;
      r.status = "analyzing"; r.updated = Date.now(); return true;
    });
    if (!started) return;
    notify();
    if (state.settings.skipFollowing && (await relation(record.userId)).following) {
      await change(d => { const r = d.records.find(r => r.id === record.id); if (r?.status === "analyzing") { r.status = "protected"; r.error = "已跳过关注的账号"; r.updated = Date.now(); } });
      return;
    }
    const payload = await askJevCached(buildRequest(record.evidence, state.settings, connection.settings.model), secret, signal, parseDecision, connection.settings.cacheLimit, connection.settings.endpoint, async () => {
      const latest = await read(), login = await session(), current = await getConnection();
      if (login.actorId !== record.actorId || !authorized(latest, record, current)) throw Object.assign(new Error("检测授权已失效"), { code: "BILI_CANCELLED" });
    }, connection.settings.apiFormat);
    const decision = parseDecision(payload), login = await session(), current = await getConnection();
    await change(d => {
      const r = d.records.find(r => r.id === record.id); if (!r) return;
      if (signal.aborted || login.actorId !== r.actorId || r.status !== "analyzing" || !authorized(d, r, current)) { if (r.status === "analyzing") r.status = "cancelled"; return; }
      r.decision = decision; r.status = shouldBlock(decision, d.settings) ? d.settings.actionMode === "hide" ? "hidden" : "pending" : decision.label === "uncertain" ? "uncertain_analysis" : "normal"; r.updated = Date.now();
    });
  } catch (e) {
    const invalid = e.code === "JEV_INVALID_ANSWER", cancelled = signal.aborted || e.code === "BILI_CANCELLED";
    await change(d => {
      const r = d.records.find(r => r.id === record.id);
      if (r && r.status === "analyzing") { r.status = cancelled ? "cancelled" : "failed"; r.error = cancelled ? "检测已取消" : e.message; if (e.diagnostic) r.diagnostic = e.diagnostic; }
      if (!invalid && !cancelled) { d.error = e.message; d.errorKind = e.diagnostic?.stage || "analysis"; d.lastFailure = e.diagnostic || { stage: "analysis", at: Date.now() }; }
    });
  } finally { controller = null; notify(); }
}
async function act(record, unblock) {
  try {
    let login = await session(true); if (login.actorId !== record.actorId) return;
    if (!unblock) {
      const rel = await relation(record.userId);
      if (rel.blocking) { await updateRecord(record.id, { status: "preexisting", owned: false, error: "账号已在黑名单中，本扩展未取得撤销所有权" }); return; }
      if (rel.following && (await read()).settings.skipFollowing) { await updateRecord(record.id, { status: "protected", error: "已跳过关注的账号" }); return; }
    } else if (!record.owned) { await updateRecord(record.id, { status: "undo_failed", error: "不能撤销非本扩展提交的拉黑" }); return; }
    // Last serialized gate is immediately before POST; a later undo is handled after its result.
    const result = await modify(record.userId, login, unblock, async () => {
      const current = await getConnection(), latestLogin = await session();
      if (latestLogin.actorId !== record.actorId || current.debugDryRun) return false;
      const send = await change(d => {
        const r = d.records.find(r => r.id === record.id);
        if (!r || r.status !== (unblock ? "undo_pending" : "pending")) return false;
        if (!unblock && (!authorized(d, r, current) || d.settings.actionMode !== "block" || !shouldBlock(r.decision, d.settings))) { r.status = "cancelled"; return false; }
        r.status = unblock ? "undo_running" : "running"; r.sending = true; r.error = "";
        d.nextActionAt = Date.now() + 5000; return true;
      });
      if (send) notify();
      return send;
    });
    if (result.cancelled) return;
    await change(d => {
      const r = d.records.find(r => r.id === record.id); if (!r) return;
      // Preparation can fail before the final gate while a user cancels or changes settings.
      // Never turn that cancelled record back into a pending operation.
      if (result.notSent && ![unblock ? "undo_pending" : "pending", unblock ? "undo_running" : "running"].includes(r.status)) return;
      r.sending = false; r.updated = Date.now();
      if (result.diagnostic) r.diagnostic = result.diagnostic;
      if (result.ok) { r.owned = !unblock; r.status = unblock ? "unblocked" : r.undoRequested ? "undo_pending" : "submitted"; r.error = ""; }
      else { r.status = result.notSent ? (unblock ? "undo_pending" : "pending") : result.uncertain ? (unblock ? "undo_uncertain" : "uncertain") : (unblock ? "undo_failed" : "failed"); r.error = result.error; }
      if (result.pause) { d.error = result.error; d.errorKind = unblock ? "unblock" : "block"; d.lastFailure = result.diagnostic; }
    }); notify();
  } catch (e) { await change(d => { d.error = e.message; d.errorKind = e.diagnostic?.stage || "preflight"; d.lastFailure = e.diagnostic || { stage: "preflight", at: Date.now() }; }); notify(); }
}

/** Validate a current top-frame video route before accepting passive observations. */
async function contentContext(sender) {
  if (!sender.tab || sender.tab.incognito || sender.frameId !== 0 || !videoKey(sender.url)) throw new Error("不是支持的 B 站视频评论页面");
  const tab = await chrome.tabs.get(sender.tab.id);
  if (tab.incognito || videoKey(tab.url) !== videoKey(sender.url)) throw new Error("页面已切换，请重新观察评论");
  return tab.url;
}
async function accept(message, sender) {
  const url = await contentContext(sender), login = await session(), state = await read(), connection = await getConnection();
  if (!state.settings.enabled || state.error || message.revision !== state.revision || message.actorId !== login.actorId) return { accepted: 0 };
  if (Number.isInteger(message.scanned) && message.scanned >= 0 && message.scanned <= 100000) {
    const previous = pageStats.get(sender.tab.id), video = videoKey(url);
    if (previous?.scanned !== message.scanned || previous.actorId !== login.actorId || previous.video !== video) { pageStats.set(sender.tab.id, { actorId: login.actorId, video, scanned: message.scanned }); notify(false); }
  }
  const candidates = Array.isArray(message.items) && message.items.length <= 20 ? message.items : [];
  const records = [];
  for (const raw of candidates) {
    const evidence = sanitizeEvidence(raw, url); if (!evidence || evidence.reply.userId === login.actorId || evidenceProtected(state, login.actorId, evidence)) continue;
    const hints = prefilter(evidence, state.settings); if (!hints.eligible) continue;
    const fingerprint = policyKey(state.settings, connection.settings);
    const hash = await requestKey({ platform: "bilibili", actor: login.actorId, comment: evidence.reply.id, evidence, fingerprint }, connection.settings.endpoint, connection.settings.apiFormat);
    records.push({ id: crypto.randomUUID(), actorId: login.actorId, userId: evidence.reply.userId, name: evidence.reply.name, evidence, hints: hints.reasons, fingerprint, hash,
      status: "queued", created: Date.now(), updated: Date.now(), owned: false, sending: false, undoRequested: false, error: "" });
  }
  if (!records.length) return { accepted: 0 };
  const result = await change(d => {
    if (!d.settings.enabled || d.error || d.revision !== message.revision) return { accepted: 0 };
    let count = 0, retryable = false;
    for (const r of records) {
      if (d.seen[r.hash] || evidenceProtected(d, r.actorId, r.evidence) || withdrawn(d, r)) continue;
      const previous = d.records.find(old => old.actorId === r.actorId && old.userId === r.userId && protectedStatuses.includes(old.status)
        && (old.status !== "hidden" || old.fingerprint === r.fingerprint && old.evidence.video === r.evidence.video));
      if (previous) { retryable ||= busyStatuses.includes(previous.status); continue; }
      if (d.records.filter(r => busyStatuses.includes(r.status)).length >= 100) { retryable = true; break; }
      d.seen[r.hash] = Date.now(); d.records.push(r); count++;
    } return { accepted: count, retryable };
  });
  if (result.accepted) { notify(); wake(); }
  return result;
}
async function snapshot(ui, sender) {
  const pageUrl = !ui ? await contentContext(sender) : "";
  const d = await read(), connection = await getConnection(); let actorId = "", actorName = "", loginError = "";
  try { const login = await session(); actorId = login.actorId; actorName = login.actorName; } catch (e) { loginError = e.message; }
  const base = { actorId, actorName, loginError, revision: d.revision, error: d.error, configured: !!await key(), debugDryRun: connection.debugDryRun,
    diagnostics: { errorStage: d.errorKind || "", lastFailure: d.lastFailure || null, policyVersion: POLICY_VERSION } };
  if (!ui) {
    const video = videoKey(pageUrl), fingerprint = policyKey(d.settings, connection.settings), latest = new Map(), hiddenUsers = new Set();
    for (const r of d.records) {
      if (r.actorId !== actorId || r.evidence.video !== video || r.fingerprint !== fingerprint) continue;
      const protectedComment = evidenceProtected(d, actorId, r.evidence) || withdrawn(d, r) || r.undoRequested;
      const state = protectedComment ? "visible" : ["hidden", "pending", "running", "submitted", "preexisting"].includes(r.status) ? "hidden"
        : ["queued", "analyzing"].includes(r.status) ? "pending" : "visible";
      latest.set(r.evidence.reply.id, { commentId: r.evidence.reply.id, state });
      if (state === "hidden") hiddenUsers.add(r.userId);
    }
    const withdrawnUsers = {};
    for (const [key, at] of Object.entries(d.withdrawn)) if (key.startsWith(`${actorId}:`)) withdrawnUsers[key.slice(actorId.length + 1)] = at;
    return { ...base, video, enabled: d.settings.enabled && !d.error && !!actorId && !!await key(), settings: { ...d.settings, prompt: "" },
      verdicts: [...latest.values()], hiddenUsers: [...hiddenUsers], withdrawn: withdrawnUsers,
      whitelist: d.whitelist.filter(w => w.actorId === actorId).map(w => w.userId) };
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const stats = pageStats.get(tab?.id), currentStats = stats?.actorId === actorId && stats.video === videoKey(tab?.url) ? { scanned: stats.scanned,
    sent: new Set(d.records.filter(r => r.actorId === actorId && r.evidence.video === stats.video && r.fingerprint === policyKey(d.settings, connection.settings)).map(r => r.userId)).size } : null;
  return { ...base, pageStats: currentStats, settings: d.settings, records: d.records.slice().reverse(), whitelist: d.whitelist, model: connection.settings.model, apiFormat: connection.settings.apiFormat || "jev", language: connection.settings.language, needsOnboarding: connection.legal?.version !== LEGAL_VERSION };
}
/** BILI_* messages are handled independently of the X dispatcher. No arbitrary endpoint/action bridge. */
export async function handleBilibili(message, sender) {
  const extension = chrome.runtime.getURL(""), url = sender.url || "";
  const ui = url.startsWith(extension + "src/manager/") && !sender.tab?.incognito;
  if (sender.id !== chrome.runtime.id || (!ui && !videoKey(url))) throw new Error("无效 B 站请求来源");
  if (message.type === "BILI_SNAPSHOT") return snapshot(ui, sender);
  if (message.type === "BILI_OBSERVE" && !ui) return accept(message, sender);
  if (!ui) throw new Error("此操作只能在扩展管理页面执行");
  if (message.type === "BILI_SETTINGS") {
    const connection = await getConnection();
    const settings = normalizeSettings(message.settings, (await read()).settings);
    if (settings.enabled && (!await key() || connection.legal?.version !== LEGAL_VERSION)) throw new Error("请先在共用设置中完成初始配置并连接 Jev");
    if (settings.enabled) await session(true);
    const changed = await change(d => {
      // Merge into the latest serialized state, not the snapshot taken before login verification.
      const settings = normalizeSettings(message.settings, d.settings);
      if (JSON.stringify(settings) === JSON.stringify(d.settings)) return false;
      controller?.abort();
      d.settings = settings; d.revision++;
      // Hiding has no dependency on the mutation endpoint. Do not retry failed/unknown POSTs.
      if (settings.actionMode === "hide" && d.errorKind === "block") { d.error = ""; d.errorKind = ""; }
      for (const r of d.records) if (["queued", "analyzing", "pending"].includes(r.status)
        || r.status === "hidden" && r.fingerprint !== policyKey(settings, connection.settings)) {
        delete d.seen[r.hash]; r.status = "cancelled"; r.error = "设置变化，旧任务已取消";
      }
      return true;
    });
    if (!changed) return true;
  } else if (message.type === "BILI_RESUME") {
    await session(true); await change(d => { d.error = ""; d.errorKind = ""; d.nextActionAt = Math.max(d.nextActionAt, Date.now() + 1000); });
  } else if (message.type === "BILI_RETRY_BLOCK") {
    const login = await session(true), connection = await getConnection();
    await change(d => {
      const r = d.records.find(r => r.id === message.id);
      if (!r || r.actorId !== login.actorId || r.status !== "failed" || r.owned || r.undoRequested
        || r.diagnostic?.stage !== "block" || !([401, 403, 412, 429].includes(r.diagnostic.httpStatus)
          || Number.isInteger(r.diagnostic.apiCode) && r.diagnostic.apiCode !== 0)) throw new Error("只有明确被拒绝的拉黑请求可以重试；结果未知的请先核实");
      if (!d.settings.enabled || d.settings.actionMode !== "block" || r.fingerprint !== policyKey(d.settings, connection.settings)
        || evidenceProtected(d, r.actorId, r.evidence) || withdrawn(d, r) || !shouldBlock(r.decision, d.settings)) throw new Error("当前规则或授权已变化，不能重试旧判定");
      if (d.error && d.errorKind !== "block") throw new Error("请先处理当前队列错误");
      r.status = "pending"; r.error = ""; r.updated = Date.now();
      d.error = ""; d.errorKind = ""; d.nextActionAt = Math.max(d.nextActionAt, Date.now() + 1000);
    });
  } else if (message.type === "BILI_UNDO") {
    const login = await session(true);
    await change(d => {
      const r = d.records.find(r => r.id === message.id); if (!r || r.actorId !== login.actorId) throw new Error("请切换到该记录的操作账号后撤销");
      if (["preexisting", "uncertain", "undo_uncertain"].includes(r.status)) throw new Error("请先到 B 站确认实际黑名单状态，再使用“核实状态”");
      d.withdrawn[`${r.actorId}:${r.userId}`] = Date.now(); r.undoRequested = true;
      if (message.whitelist === true && !allowed(d, r.actorId, r.userId)) d.whitelist.push({ actorId: r.actorId, userId: r.userId, name: r.name });
      if (r.status === "hidden") r.status = "unblocked";
      else if (["queued", "analyzing", "pending"].includes(r.status)) r.status = "cancelled";
      else if (["submitted", "undo_failed"].includes(r.status) && r.owned) r.status = "undo_pending";
      else if (r.status !== "running") throw new Error("这条记录没有可撤销的拉黑操作");
    });
  } else if (message.type === "BILI_RECONCILE") {
    const login = await session(true), d = await read(), r = d.records.find(r => r.id === message.id);
    if (!r || r.actorId !== login.actorId || !["uncertain", "undo_uncertain"].includes(r.status)) throw new Error("没有需要核实的当前账号记录");
    const rel = await relation(r.userId);
    await updateRecord(r.id, { status: rel.blocking ? "preexisting" : "unblocked", owned: false, error: rel.blocking ? "已确认在黑名单内，原请求结果无法归属，请到 B 站手动撤销" : "已确认不在黑名单内", undoRequested: false });
    await change(d => { d.withdrawn[`${r.actorId}:${r.userId}`] = Date.now(); });
  } else if (["BILI_WHITE_ADD", "BILI_WHITE_REMOVE"].includes(message.type)) {
    const login = await session(), userId = uid(message.userId); if (!userId) throw new Error("请输入数字 UID");
    const abort = await change(d => {
      let abort = false;
      if (message.type === "BILI_WHITE_REMOVE") d.whitelist = d.whitelist.filter(w => w.actorId !== login.actorId || w.userId !== userId);
      else {
        if (!allowed(d, login.actorId, userId)) d.whitelist.push({ actorId: login.actorId, userId, name: String(message.name || "").slice(0, 100) });
        for (const r of d.records) if (r.actorId === login.actorId && evidenceProtected(d, login.actorId, r.evidence) && ["hidden", "queued", "analyzing", "pending"].includes(r.status)) { abort ||= r.status === "analyzing"; delete d.seen[r.hash]; r.status = "cancelled"; }
      }
      d.revision++;
      return abort;
    });
    if (abort) controller?.abort();
  } else throw new Error("未知 B 站操作");
  notify(); wake(); return true;
}
/** Synchronous listener registration preserves MV3 startup delivery. */
export function initializeBilibili() {
  chrome.tabs.onRemoved.addListener(tabId => pageStats.delete(tabId));
  chrome.alarms.onAlarm.addListener(a => { if (a.name === ALARM) wake(); });
  chrome.cookies.onChanged.addListener(({ cookie }) => { if (["DedeUserID", "bili_jct"].includes(cookie.name) && /(^|\.)bilibili\.com$/.test(cookie.domain)) { controller?.abort(); notify(); wake(); } });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const before = changes.state?.oldValue?.settings, after = changes.state?.newValue?.settings;
    if (!changes.jevKey && (!after || before?.model === after.model && before?.endpoint === after.endpoint && before?.apiFormat === after.apiFormat)) return;
    const keyRemoved = changes.jevKey && !changes.jevKey.newValue;
    controller?.abort();
    void change(d => {
      d.revision++;
      if (!keyRemoved && d.errorKind === "analysis") { d.error = ""; d.errorKind = ""; }
      for (const r of d.records) if (["hidden", "queued", "analyzing", "pending"].includes(r.status)) { delete d.seen[r.hash]; r.status = "cancelled"; r.error = "共用模型连接已改变，旧任务已取消"; }
    }).then(() => { notify(); wake(); }).catch(() => {});
  });
  void ready.then(async () => { if (!await chrome.alarms.get(ALARM)) await chrome.alarms.create(ALARM, { periodInMinutes: .5 }); wake(); }).catch(() => {});
}
