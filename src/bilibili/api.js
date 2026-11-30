import { uid } from "./core.js";
const API = "https://api.bilibili.com";
let verifiedActor;
/** Fixed-origin read; redirects and API errors never become account evidence. */
async function read(path, stage) {
  const diagnostic = { stage, transport: "extension-background", at: Date.now() };
  let r;
  try { r = await fetch(API + path, { credentials: "include", redirect: "error", signal: AbortSignal.timeout(12000) }); }
  catch { throw Object.assign(new Error(`B 站${stage === "session" ? "登录核对" : "关系查询"}连接失败`), { diagnostic }); }
  diagnostic.httpStatus = r.status;
  if (!r.ok) throw Object.assign(new Error(`B 站${stage === "session" ? "登录核对" : "关系查询"}失败（HTTP ${r.status}）`), { diagnostic });
  const data = await r.json().catch(() => null);
  diagnostic.apiCode = Number.isInteger(data?.code) ? data.code : null;
  if (data?.code !== 0) throw Object.assign(new Error(`B 站${stage === "session" ? "登录核对" : "关系查询"}失败（代码 ${diagnostic.apiCode ?? "未知"}）`), { diagnostic });
  return data.data;
}
/** Session secrets remain in worker memory. Verification checks the actually signed-in account. */
export async function session(verify = false) {
  const [actor, csrf] = await Promise.all(["DedeUserID", "bili_jct"].map(name => chrome.cookies.get({ url: "https://www.bilibili.com/", name })));
  if (!uid(actor?.value) || !/^[a-f0-9]{32}$/i.test(csrf?.value || "")) throw new Error("请先登录 B 站，再恢复处理");
  if (verify) { const nav = await read("/x/web-interface/nav", "session"); if (!nav?.isLogin || uid(nav.mid) !== actor.value) throw new Error("B 站登录账号发生变化，请刷新后重试"); verifiedActor = { id: actor.value, name: String(nav.uname || "").slice(0, 100) }; }
  return { actorId: actor.value, actorName: verifiedActor?.id === actor.value ? verifiedActor.name : "", csrf: csrf.value };
}
/** Fetch current relationship to protect followed/pre-existing blocked accounts before taking ownership. */
export async function relation(userId) {
  if (!uid(userId)) throw new Error("无效 B 站 UID");
  const data = await read(`/x/relation?fid=${userId}`, "relation");
  if (!Number.isInteger(data?.attribute)) throw new Error("无法确认 B 站账号关系，已暂停操作");
  return { blocking: data.attribute === 128, following: [2, 6].includes(data.attribute) };
}
const PAGE = "https://www.bilibili.com/";
/** Find a top-frame isolated executor without submitting anything. If no Bilibili tab is
 * available, a temporary inactive page keeps the worker queue independent of the original video. */
async function actionPage(actorId) {
  const ready = async tab => {
    if (tab.incognito || !tab.url?.startsWith(PAGE)) return false;
    const result = await chrome.tabs.sendMessage(tab.id, { type: "BILI_ACTION_READY" }, { frameId: 0 }).catch(() => null);
    return result?.ready === true && result.actorId === actorId;
  };
  const tabs = await chrome.tabs.query({ url: `${PAGE}*` });
  for (const tab of tabs.sort((a, b) => Number(b.active) - Number(a.active))) if (await ready(tab)) return { id: tab.id, temporary: false };
  const tab = await chrome.tabs.create({ url: PAGE, active: false });
  try {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const current = await chrome.tabs.get(tab.id);
      if (await ready(current)) return { id: tab.id, temporary: true };
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    throw new Error("B 站提交页面尚未就绪，请刷新 B 站页面后恢复队列");
  } catch (error) { await releasePage({ id: tab.id, temporary: true }); throw error; }
}
async function releasePage(page) {
  if (!page?.temporary) return;
  const tab = await chrome.tabs.get(page.id).catch(() => null);
  // A user who activates or navigates the helper has taken ownership of it.
  if (tab && !tab.active && tab.url === PAGE) await chrome.tabs.remove(page.id).catch(() => {});
}
/** Submit once through a Bilibili-origin isolated executor. A lost reply may mean the POST
 * succeeded, so never fall back to another tab or retry after dispatch. No secrets cross the bridge. */
export async function modify(userId, login, unblock = false, beforeSend = async () => true) {
  if (!uid(userId) || userId === login.actorId) return { ok: false, error: "不能操作当前账号或无效 UID" };
  // Persist only transport metadata; never response bodies, target IDs, headers or credentials.
  const diagnostic = { stage: unblock ? "unblock" : "block", transport: "bilibili-isolated", at: Date.now() };
  const operation = unblock ? "撤销拉黑" : "拉黑";
  let page, dispatched = false;
  try {
    page = await actionPage(login.actorId);
    if (!await beforeSend()) return { ok: false, cancelled: true, diagnostic };
    dispatched = true;
    let timeout;
    const result = await Promise.race([
      chrome.tabs.sendMessage(page.id, { type: "BILI_EXECUTE_RELATION", requestId: crypto.randomUUID(), actorId: login.actorId, userId, unblock }, { frameId: 0 }),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("提交回执超时")), 15000); })
    ]).finally(() => clearTimeout(timeout));
    if (result?.sent === false) return { ok: false, notSent: true, pause: true, diagnostic, error: "B 站页面账号变化或提交器未就绪；本次未发送，请刷新页面后恢复队列" };
    if (result?.sent !== true || !Number.isInteger(result.httpStatus) || result.httpStatus < 100 || result.httpStatus > 599
      || result.apiCode !== null && !Number.isInteger(result.apiCode)) return { ok: false, uncertain: true, pause: true, diagnostic, error: "未收到可确认的 B 站提交回执，结果未知；不会自动重试" };
    diagnostic.httpStatus = result.httpStatus; diagnostic.apiCode = result.apiCode;
    if (result.httpStatus >= 200 && result.httpStatus < 300 && result.apiCode === 0) return { ok: true, diagnostic };
    if ([401, 403, 412, 429].includes(result.httpStatus)) return { ok: false, pause: true, diagnostic,
      error: `B 站${operation}接口拒绝请求（HTTP ${result.httpStatus}）；队列已暂停，不会自动重试${!unblock ? "。可切换为仅隐藏继续检测" : ""}` };
    if (result.httpStatus >= 500) return { ok: false, uncertain: true, pause: true, diagnostic, error: `B 站${operation}接口异常（HTTP ${result.httpStatus}），结果未知；不会自动重试` };
    if (Number.isInteger(result.apiCode) && result.apiCode !== 0) return { ok: false, pause: true, diagnostic, error: `B 站${operation}失败（代码 ${result.apiCode}），请检查账号状态后恢复队列` };
    return { ok: false, uncertain: true, diagnostic, error: "B 站未返回可确认的操作结果，请到 B 站核实；不会自动重试" };
  } catch { return { ok: false, uncertain: dispatched, notSent: !dispatched, pause: true, diagnostic,
    error: dispatched ? "连接中断或超时，操作结果未知；不会自动重试" : "B 站提交页面未就绪，本次未发送；请刷新 B 站页面后恢复队列" }; }
  finally { await releasePage(page); }
}
