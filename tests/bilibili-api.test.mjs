import test from "node:test";
import assert from "node:assert/strict";
import { modify } from "../src/bilibili/api.js";

const login = { actorId: "100", csrf: "synthetic-test-token" };

test("Bilibili mutation failures retain safe diagnostics and never retry", async t => {
  const originalChrome = globalThis.chrome; t.after(() => { globalThis.chrome = originalChrome; });
  for (const [name, response, expected] of [
    ["HTML 412", () => new Response("<html>rejected</html>", { status: 412 }), { pause: true, status: 412, uncertain: false }],
    ["JSON 412", () => Response.json({ code: -412 }, { status: 412 }), { pause: true, status: 412, uncertain: false }],
    ["server failure", () => Response.json({ code: -500 }, { status: 503 }), { pause: true, status: 503, uncertain: true }],
    ["unreadable success", () => new Response("not json", { status: 200 }), { status: 200, uncertain: true }],
    ["lost response", () => { throw new Error("synthetic connection failure"); }, { uncertain: true, pause: true }]
  ]) await t.test(name, async () => {
    let calls = 0;
    globalThis.chrome = { tabs: {
      query: async () => [{ id: 1, url: "https://www.bilibili.com/video/BV1kCJ963EEH/" }],
      sendMessage: async (_, message, options) => {
        assert.equal(options.frameId, 0);
        if (message.type === "BILI_ACTION_READY") return { ready: true, actorId: login.actorId };
        calls++; assert.equal(message.type, "BILI_EXECUTE_RELATION"); assert.equal(message.userId, "200");
        assert.ok(!JSON.stringify(message).includes(login.csrf));
        const r = response(), data = await r.json().catch(() => null);
        return { sent: true, httpStatus: r.status, apiCode: data?.code ?? null };
      }
    } };
    const result = await modify("200", login);
    assert.equal(calls, 1); assert.equal(result.ok, false);
    assert.equal(!!result.uncertain, expected.uncertain); assert.equal(!!result.pause, !!expected.pause);
    assert.equal(result.diagnostic.httpStatus, expected.status); assert.equal(result.diagnostic.stage, "block");
    assert.deepEqual(Object.keys(result.diagnostic).sort(), ["stage", "transport", "at", ...(expected.status ? ["httpStatus", "apiCode"] : [])].sort());
    assert.ok(!JSON.stringify(result).includes(login.csrf));
  });
  await t.test("unblock is distinguishable and a successful POST makes no follow-up requests", async () => {
    let calls = 0;
    globalThis.chrome.tabs.sendMessage = async (_, message) => {
      if (message.type === "BILI_ACTION_READY") return { ready: true, actorId: login.actorId };
      calls++; assert.equal(message.unblock, true); return { sent: true, httpStatus: 200, apiCode: 0 };
    };
    const result = await modify("200", login, true);
    assert.equal(result.ok, true); assert.equal(result.diagnostic.stage, "unblock"); assert.equal(calls, 1);
  });
});
