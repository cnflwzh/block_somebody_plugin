import "./helpers/i18n.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, POLICY_VERSION, policyKey } from "../src/bilibili/core.js";
import { DEFAULTS as SHARED_DEFAULTS, DEFAULT_ENDPOINT } from "../src/lib/core.js";
import { LEGAL_VERSION } from "../src/lib/legal.js";
import { saveState } from "../src/bilibili/store.js";

// Real service, IndexedDB and queue; all Chrome APIs, Jev and Bilibili responses are fixtures.
test("a blocked mutation does not prevent hide-only detection or resurrect failed POSTs", async t => {
  const oldChrome = globalThis.chrome, oldFetch = globalThis.fetch;
  const origin = "chrome-extension://bili-fixture/", url = "https://www.bilibili.com/video/BV0000000000/";
  const ui = { id: "bili-fixture", url: origin + "src/manager/bilibili.html" };
  const page = { id: ui.id, url, frameId: 0, tab: { id: 1, url, incognito: false } };
  const data = { state: { settings: { ...SHARED_DEFAULTS }, sessions: {}, history: [], jobs: [], whitelist: [],
    legalAcceptance: { version: LEGAL_VERSION }, debugDryRun: false }, jevKey: "fixture-key-no-network" };
  globalThis.chrome = {
    storage: { local: { setAccessLevel: async () => {}, get: async key => ({ [key]: structuredClone(data[key]) }), set: async values => Object.assign(data, structuredClone(values)) } },
    runtime: { id: ui.id, getURL: path => origin + path, sendMessage: async () => {} },
    cookies: { get: async ({ name }) => ({ value: name === "DedeUserID" ? "100" : "a".repeat(32) }) },
    tabs: { get: async () => page.tab, query: async () => [page.tab], sendMessage: async (_, message) => {
      if (message.type === "BILI_ACTION_READY") return { ready: true, actorId: "100" };
      if (message.type === "BILI_EXECUTE_RELATION") { posts++; return { sent: true, httpStatus: 412, apiCode: null }; }
    } }
  };
  let posts = 0, analyses = 0, rejectRelation = false;
  globalThis.fetch = async (address, options = {}) => {
    const endpoint = new URL(address);
    if (endpoint.href === DEFAULT_ENDPOINT) {
      analyses++; return Response.json({ answers: { stance: { type: "choice", choice: "ai_generated", confidence: .96,
        probabilities: { ai_generated: .98, human_like: .01, uncertain: .01 } } } });
    }
    if (endpoint.pathname === "/x/web-interface/nav") return Response.json({ code: 0, data: { isLogin: true, mid: "100", uname: "fixture" } });
    if (endpoint.pathname === "/x/relation") return rejectRelation ? new Response("rejected", { status: 412 }) : Response.json({ code: 0, data: { attribute: 0 } });
    if (endpoint.pathname === "/x/relation/modify") assert.fail("mutations must not use the worker origin");
    throw new Error("Unexpected fixture request");
  };
  const evidence = (id, userId) => ({ video: "BV0000000000", oid: "10", title: "虚构视频", description: "", url, parents: [],
    reply: { id, userId, name: "示例角色", text: "我是 AI 智能体，正在这里交流。", level: 2, postedAt: Date.now(), incomplete: false, parentId: "0", rootId: "0" } });
  const legacyError = "B 站限制请求（HTTP 412），请稍后恢复队列", settings = { ...DEFAULTS, enabled: true };
  const record = (id, status) => ({ id, actorId: "100", userId: "200", evidence: evidence("1", "200"), fingerprint: policyKey(settings, SHARED_DEFAULTS),
    hash: id, status, owned: false, created: Date.now(), error: status === "failed" ? legacyError : "" });
  await saveState({ settings, policyVersion: POLICY_VERSION, revision: 1, records: [record("failed-post", "failed"), record("unsent", "pending")],
    error: legacyError, whitelist: [], seen: {}, withdrawn: {}, nextActionAt: 0 });
  const { handleBilibili } = await import("../src/bilibili/service.js");
  const rpc = (type, payload = {}, sender = ui) => handleBilibili({ type, ...payload }, sender);
  const snapshot = () => rpc("BILI_SNAPSHOT");
  const waitFor = async predicate => {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) { const state = await snapshot(); if (predicate(state)) return state; await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.fail("Fixture queue did not reach expected state");
  };
  const observe = async (id, userId) => { const state = await snapshot(); return rpc("BILI_OBSERVE", { actorId: "100", revision: state.revision, items: [evidence(id, userId)], scanned: 1 }, page); };
  t.after(async () => {
    await rpc("BILI_SETTINGS", { settings: { enabled: false } });
    await new Promise(resolve => setTimeout(resolve, 180));
    globalThis.chrome = oldChrome; globalThis.fetch = oldFetch;
  });
  assert.equal((await snapshot()).diagnostics.errorStage, "block", "recognize the persisted legacy mutation failure");
  const revision = (await snapshot()).revision;
  await rpc("BILI_SETTINGS", { settings: { threshold: settings.threshold } });
  assert.equal((await snapshot()).revision, revision);
  assert.equal((await snapshot()).records.find(r => r.id === "unsent").status, "pending");
  await rpc("BILI_SETTINGS", { settings: { actionMode: "hide" } });
  let state = await snapshot();
  assert.equal(state.error, ""); assert.equal(state.records.find(r => r.id === "unsent").status, "cancelled");
  assert.equal(state.records.find(r => r.id === "failed-post").status, "failed");
  await observe("2", "201");
  state = await waitFor(s => s.records.some(r => r.status === "hidden"));
  const hidden = state.records.find(r => r.status === "hidden");
  assert.equal(posts, 0); assert.equal(analyses, 1);
  assert.deepEqual((await rpc("BILI_SNAPSHOT", {}, page)).hiddenUsers, ["201"]);
  await rpc("BILI_UNDO", { id: hidden.id });
  assert.deepEqual((await rpc("BILI_SNAPSHOT", {}, page)).hiddenUsers, []); assert.equal(posts, 0);
  await rpc("BILI_SETTINGS", { settings: { actionMode: "block" } });
  await observe("3", "202");
  state = await waitFor(s => s.diagnostics.lastFailure?.httpStatus === 412);
  assert.equal(state.diagnostics.errorStage, "block"); assert.equal(posts, 1);
  await rpc("BILI_RESUME");
  await new Promise(resolve => setTimeout(resolve, 180));
  assert.equal(posts, 1, "resuming must not replay the failed mutation");
  rejectRelation = true;
  await observe("4", "203");
  state = await waitFor(s => s.diagnostics.errorStage === "relation");
  await rpc("BILI_SETTINGS", { settings: { actionMode: "hide" } });
  assert.equal((await snapshot()).error, state.error, "switching modes must not clear unrelated read failures");
  assert.equal(posts, 1);

  // Concurrent setting edits merge only their own fields after asynchronous login checks.
  rejectRelation = false;
  await rpc("BILI_RESUME");
  await Promise.all([
    rpc("BILI_SETTINGS", { settings: { threshold: .91 } }),
    rpc("BILI_SETTINGS", { settings: { confidence: .81 } })
  ]);
  state = await snapshot();
  assert.equal(state.settings.threshold, .91);
  assert.equal(state.settings.confidence, .81);

  // More than one drain batch must finish without an alarm or another page observation.
  const items = Array.from({ length: 10 }, (_, i) => evidence(String(10 + i), String(300 + i)));
  await rpc("BILI_OBSERVE", { actorId: "100", revision: state.revision, items, scanned: 10 }, page);
  state = await waitFor(s => items.every(item => s.records.some(r => r.userId === item.reply.userId && r.status === "hidden")));
  assert.equal(state.error, "");
  assert.equal(posts, 1, "hide-only batches never submit a mutation");
});
