import "./i18n.js";
const { t } = globalThis.BlockSBI18n;
import { API_FORMATS, DEFAULT_API_FORMAT, DEFAULT_ENDPOINT, normalizeEndpoint, endpointPermission, formatDecisionRequest } from "./core.js";

/** Read a small classification response with a byte limit, including chunked responses.
 * Reject oversized output before JSON parsing; cancel its stream to release network resources.
 */
async function readAnswer(response) {
  const limit = 256 * 1024;
  const oversized = () => Object.assign(new Error(t("ui_jev_response_too_large_reply_skipped")), { code: "JEV_INVALID_ANSWER" });
  if (Number(response.headers.get("content-length")) > limit) {
    void response.body?.cancel().catch(() => {});
    throw oversized();
  }
  const reader = response.body?.getReader();
  if (!reader) throw Object.assign(new Error(t("ui_jev_returned_an_empty_result")), { code: "JEV_INVALID_ANSWER" });
  let size = 0, text = "", complete = false;
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) { complete = true; break; }
      size += value.byteLength;
      if (size > limit) throw oversized();
      text += decoder.decode(value, { stream: true });
    }
    try { return JSON.parse(text + decoder.decode()); }
    catch { throw Object.assign(new Error(t("ui_jev_returned_an_unreadable_result")), { code: "JEV_INVALID_ANSWER" }); }
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Normalize an OpenAI Decisions API response into the extension's internal choice format.
 * Refusals and malformed payloads throw with code JEV_INVALID_ANSWER so one reply skips
 * cleanly without pausing the entire service or authorizing an account mutation.
 */
export function normalizeDecisionResponse(data, apiFormat = DEFAULT_API_FORMAT, fallbackModel = "") {
  if (!API_FORMATS.includes(apiFormat)) throw new Error(t("ui_invalid_api_format"));
  if (apiFormat === DEFAULT_API_FORMAT) return data;
  const invalid = message => Object.assign(new Error(message), { code: "JEV_INVALID_ANSWER" });
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.answers)) {
    throw invalid(t("ui_invalid_jev_classification_format_reply_skipped"));
  }
  const named = data.answers.filter(item => item && typeof item === "object" && item.name === "stance");
  const answer = named.length === 1 ? named[0]
    : !named.length && data.answers.length === 1 && data.answers[0] && typeof data.answers[0] === "object" && data.answers[0].name == null
      ? data.answers[0] : null;
  if (!answer) throw invalid(t("ui_invalid_jev_classification_format_reply_skipped"));
  if (answer.type === "refusal") throw invalid(t("ui_model_refused_reply_skipped"));
  if (answer.type !== "choice" || typeof answer.choice !== "string"
    || typeof answer.confidence !== "number" || !Number.isFinite(answer.confidence)
    || !Array.isArray(answer.probabilities) || !answer.probabilities.length) {
    throw invalid(t("ui_invalid_jev_classification_format_reply_skipped"));
  }
  const probabilities = {};
  for (const item of answer.probabilities) {
    if (!item || typeof item !== "object" || typeof item.value !== "string"
      || ["__proto__", "constructor", "prototype"].includes(item.value)
      || Object.hasOwn(probabilities, item.value)
      || typeof item.probability !== "number" || !Number.isFinite(item.probability)) {
      throw invalid(t("ui_invalid_jev_classification_format_reply_skipped"));
    }
    probabilities[item.value] = item.probability;
  }
  return {
    model: typeof data.model === "string" && data.model ? data.model : fallbackModel,
    answers: {
      stance: {
        type: "choice",
        choice: answer.choice,
        confidence: answer.confidence,
        probabilities
      }
    }
  };
}

/** Send a classification request using the configured protocol (Jev or OpenAI Decisions API)
 * to an explicitly configured HTTPS endpoint. Requires a granted host permission for non-default
 * endpoints; omits cookies and rejects redirects. Never logs credentials.
 */
export async function askJev(request, apiKey, signal, endpoint = DEFAULT_ENDPOINT, apiFormat = DEFAULT_API_FORMAT) {
  if (!apiKey) throw new Error(t("ui_enter_your_jev_api_key_in_settings_first"));
  if (!API_FORMATS.includes(apiFormat)) throw new Error(t("ui_invalid_api_format"));
  endpoint = normalizeEndpoint(endpoint);
  if (endpoint !== DEFAULT_ENDPOINT && !await chrome.permissions.contains({ origins: [endpointPermission(endpoint)] })) throw new Error(t("ui_api_endpoint_access_not_granted_save_and_grant_access_in"));
  if (signal?.aborted) throw new Error(t("ui_analysis_canceled"));
  const wireRequest = formatDecisionRequest(request, apiFormat);
  const timeout = AbortSignal.timeout(22000);
  let response;
  try {
    response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(wireRequest), signal: signal ? AbortSignal.any([timeout, signal]) : timeout, credentials: "omit", redirect: "error" });
  } catch (e) {
    if (signal?.aborted) throw new Error(t("ui_analysis_canceled"));
    throw new Error(e.name === "TimeoutError" ? t("ui_jev_timed_out_reply_left_unchanged") : t("ui_cannot_connect_to_jev_right_now_reply_left_unchanged"));
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    const messages = { 401: t("ui_invalid_jev_key_update_it_in_settings"), 402: t("ui_insufficient_jev_balance_check_your_account"), 403: t("ui_jev_denied_access_check_your_permissions"), 429: t("ui_jev_rate_limit_reached_analysis_paused_retry_later") };
    throw new Error(messages[response.status] || t("ui_jev_returned_http_reply_left_unchanged", response.status));
  }
  try { return normalizeDecisionResponse(await readAnswer(response), apiFormat, request?.model || ""); }
  catch (error) {
    if (signal?.aborted) throw new Error(t("ui_analysis_canceled"));
    if (error.code === "JEV_INVALID_ANSWER") throw error;
    throw new Error(timeout.aborted ? t("ui_jev_timed_out_reply_left_unchanged") : t("ui_jev_response_interrupted_reply_left_unchanged"));
  }
}
