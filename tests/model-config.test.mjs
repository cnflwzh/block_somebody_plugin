import { installBilibiliHost } from "./helpers/bilibili-host.mjs";
import "./helpers/i18n.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, OPENAI_DECISIONS_FORMAT, OPENAI_DECISIONS_ENDPOINT, OPENAI_DECISIONS_MODEL } from "../src/lib/core.js";

test("model configuration saves atomically and never restores stale keys/settings", async t => {
  const originalFetch = globalThis.fetch, originalChrome = globalThis.chrome;
  const data = { jevKey: "fixture-original-key", state: { settings: { ...DEFAULTS, paused: true }, sessions: {}, jobs: [], history: [], whitelist: [], nextActionAt: 0, queueError: "", modelError: "" } };
  let receive, calls = 0, holding = false;
  const waiting = [];
  const answer = { answers: { stance: { type: "choice", choice: "support", confidence: .99, probabilities: { support: .97, oppose: .01, neutral: .01, uncertain: .01 } } } };
  globalThis.chrome = {
    storage: { local: { setAccessLevel: async () => {}, get: async k => ({ [k]: structuredClone(data[k]) }), set: async value => Object.assign(data, structuredClone(value)) } },
    runtime: { id: "fixture", getURL: path => `chrome-extension://fixture/${path}`, onMessage: { addListener: fn => { receive = fn; } }, sendMessage: async () => {} },
    permissions: { contains: async () => true },
    alarms: { create: async () => {}, onAlarm: { addListener() {} } },
    cookies: { onChanged: { addListener() {} } },
    tabs: { query: async () => [], sendMessage: async () => {}, onRemoved: { addListener() {} } }
  };
  globalThis.fetch = async (_, options) => {
    calls++;
    const body = JSON.parse(options.body);
    const openai = Array.isArray(body.questions);
    assert.equal(openai ? JSON.parse(body.input).reply : body.state.reply, "同意，守时是基本礼貌。");
    const payload = openai
      ? { model: body.model, answers: [{ type: "choice", name: "stance", choice: "support", confidence: .99,
        probabilities: [{ value: "support", probability: .97 }, { value: "oppose", probability: .01 }, { value: "neutral", probability: .01 }, { value: "uncertain", probability: .01 }] }] }
      : answer;
    if (holding) return new Promise(resolve => waiting.push(() => resolve(Response.json(payload))));
    return Response.json(payload);
  };
  const ui = { id: "fixture", url: "chrome-extension://fixture/src/manager/manager.html" };
  const rpc = (type, payload = {}, sender = ui) => new Promise((resolve, reject) => receive({ type, ...payload }, sender, r => r.ok ? resolve(r.data) : reject(Error(r.error))));
  const config = { endpoint: "https://model.example/api", model: "custom/jev", customPrompt: "按回复的主要观点判断立场。" };
  const waitFor = async count => { for (let i = 0; i < 100 && waiting.length < count; i++) await new Promise(r => setTimeout(r, 2)); assert.equal(waiting.length, count); };
  try {
    installBilibiliHost();
    await import("../src/background.js");
    await t.test("changing origin requires a newly entered key", async () => {
      await assert.rejects(rpc("SAVE_MODEL_CONFIG", { config }), /重新输入/);
      assert.equal(calls, 0); assert.equal(data.jevKey, "fixture-original-key");
      await rpc("SAVE_MODEL_CONFIG", { config, value: "fixture-new-key" });
      assert.equal(data.state.settings.endpoint, config.endpoint);
      assert.equal(data.state.settings.customPrompt, config.customPrompt);
      assert.equal(data.jevKey, "fixture-new-key"); assert.equal(data.state.settings.analysisRevision, 1);
    });
    await t.test("a slow connection check preserves concurrently saved thresholds", async () => {
      holding = true;
      const pending = rpc("SAVE_MODEL_CONFIG", { config: { ...config, model: "custom/jev-next" } });
      await waitFor(1);
      await rpc("SAVE_SETTINGS", { value: { confidence: .89 } });
      waiting.shift()(); await pending;
      assert.equal(data.state.settings.confidence, .89);
      assert.equal(data.state.settings.model, "custom/jev-next");
    });
    await t.test("an older connection response cannot overwrite a newer save", async () => {
      const older = rpc("SAVE_MODEL_CONFIG", { config: { ...config, model: "custom/older" } });
      const rejected = assert.rejects(older, /其他窗口更改/);
      await waitFor(1);
      const newer = rpc("SAVE_MODEL_CONFIG", { config: { ...config, model: "custom/newer" } });
      await waitFor(2);
      waiting.pop()(); await newer; waiting.shift()(); await rejected;
      assert.equal(data.state.settings.model, "custom/newer");
    });
    await t.test("model changes invalidate queued observer authorization without cancelling shared manual work", async () => {
      holding = false;
      const { change } = await import("../src/lib/store.js");
      await change(db => {
        for (const [id, shared] of [["observer-only", false], ["shared-manual", true]]) {
          db.history.push({ id, module: shared ? "stance" : "observer", observerOwner: true, stanceOwner: shared, status: "pending" });
          db.jobs.push({ id, historyId: id, kind: "block", module: shared ? "stance" : "observer", manual: shared, status: "pending", submitted: false });
        }
      });
      await rpc("SAVE_MODEL_CONFIG", { config: { model: "updated/jev" } });
      assert.equal(data.state.jobs.find(j => j.id === "observer-only").status, "cancelled");
      assert.equal(data.state.jobs.find(j => j.id === "shared-manual").status, "pending");
      assert.equal(data.state.history.find(h => h.id === "shared-manual").observerOwner, false);
      await change(db => { db.jobs = []; db.history = []; });
      holding = true;
    });
    await t.test("removing the key during a connection check cannot resurrect it", async () => {
      const pending = rpc("SAVE_MODEL_CONFIG", { config });
      const rejected = assert.rejects(pending, /其他窗口更改/);
      await waitFor(1); await rpc("REMOVE_KEY"); waiting.shift()(); await rejected;
      assert.equal(data.jevKey, "");
      const snapshot = await rpc("SNAPSHOT", { account: "viewer" }, { id: "fixture", url: "https://x.com/home", tab: { id: 1 } });
      assert.equal(snapshot.settings.configured, false);
      assert.equal(snapshot.settings.customPrompt, undefined); assert.equal(snapshot.settings.endpoint, undefined);
      assert.equal(snapshot.jevKey, undefined);
    });
    await t.test("switching to OpenAI Decisions API saves atomically and stays private from content scripts", async () => {
      holding = false;
      const openaiConfig = { apiFormat: OPENAI_DECISIONS_FORMAT, endpoint: OPENAI_DECISIONS_ENDPOINT, model: OPENAI_DECISIONS_MODEL };
      await rpc("SAVE_MODEL_CONFIG", { config: openaiConfig, value: "fixture-openai-key" });
      assert.equal(data.state.settings.apiFormat, OPENAI_DECISIONS_FORMAT);
      assert.equal(data.state.settings.endpoint, OPENAI_DECISIONS_ENDPOINT);
      assert.equal(data.state.settings.model, OPENAI_DECISIONS_MODEL);
      assert.equal(data.jevKey, "fixture-openai-key");
      await assert.rejects(rpc("SAVE_SETTINGS", { value: { apiFormat: "jev" } }), /模型设置/);
      const pageSnapshot = await rpc("SNAPSHOT", { account: "viewer" }, { id: "fixture", url: "https://x.com/home", tab: { id: 1 } });
      assert.equal(pageSnapshot.settings.configured, true);
      assert.equal(pageSnapshot.settings.apiFormat, undefined);
      assert.equal(pageSnapshot.settings.endpoint, undefined);
      const managerSnapshot = await rpc("SNAPSHOT", { view: "settings" });
      assert.equal(managerSnapshot.settings.apiFormat, OPENAI_DECISIONS_FORMAT);
      assert.equal(managerSnapshot.settings.endpoint, OPENAI_DECISIONS_ENDPOINT);
    });
  } finally {
    // Let the worker's short notification settle before removing the mocked Chrome API.
    await new Promise(resolve => setTimeout(resolve, 150));
    globalThis.fetch = originalFetch; globalThis.chrome = originalChrome;
  }
});
