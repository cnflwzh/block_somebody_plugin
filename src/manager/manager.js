import "../lib/i18n.js";
import { mountSubscriptions } from "./subscriptions.js";
import { LEGAL_VERSION } from "../lib/legal.js";
const { t, localizeDocument } = globalThis.BlockSBI18n;
await globalThis.BlockSBI18n.ready;
import { OBSERVER_PRESETS, normalizeObserverSettings } from "../lib/observer-core.js";
import { DEFAULT_ENDPOINT, DEFAULT_API_FORMAT, OPENAI_DECISIONS_FORMAT, API_FORMATS, API_PRESETS, LEGACY_DEFAULT_MODELS, normalizeEndpoint, endpointPermission, matchingNameRules, updateSettings, customRuleEnabled } from "../lib/core.js";
import { mountFilterEditor } from "./filter-editor.js";
import { createSettingsDrafts } from "./drafts.js";
import { mountDashboard } from "./dashboard.js";
import { mountGuide } from "./guide.js";
import { renderHelpText } from "./help-text.js";
localizeDocument(document);

/** One viewport-bound help panel for all settings. Wrapping the translated label keeps
 * localization refreshes from removing its help control; help clicks never toggle fields.
 */
function mountSettingsHelp() {
  const panel = document.createElement("div"); panel.id = "settings-help-panel"; panel.className = "settings-help-panel"; panel.role = "tooltip"; panel.hidden = true; document.body.append(panel);
  let active, hideTimer;
  const hide = () => { clearTimeout(hideTimer); active?.removeAttribute("aria-describedby"); active = null; panel.hidden = true; };
  const deferHide = () => { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 180); };
  const show = control => {
    if (!control.isConnected || control.offsetParent === null) return;
    clearTimeout(hideTimer); active?.removeAttribute("aria-describedby"); active = control;
    renderHelpText(panel, t(control.dataset.help)); panel.hidden = false; control.setAttribute("aria-describedby", panel.id);
    const r = control.getBoundingClientRect(); panel.style.left = `${Math.max(8, Math.min(r.left, innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${Math.max(8, r.bottom + panel.offsetHeight + 8 < innerHeight ? r.bottom + 7 : r.top - panel.offsetHeight - 7)}px`;
  };
  for (const label of document.querySelectorAll("[data-setting-help]")) {
    const wrapper = document.createElement("span"); wrapper.className = "settings-help-label";
    if (label.classList.contains("threshold-label")) wrapper.classList.add("threshold-label");
    label.before(wrapper); wrapper.append(label);
    const control = document.createElement("span"); control.className = "settings-help-button"; control.textContent = "?"; control.tabIndex = 0; control.role = "button"; control.dataset.help = label.dataset.settingHelp;
    control.dataset.i18nAriaLabel = "ui_setting_help"; control.setAttribute("aria-label", t("ui_setting_help")); wrapper.append(control);
    control.addEventListener("mouseenter", () => show(control)); control.addEventListener("mouseleave", deferHide);
    control.addEventListener("focus", () => show(control)); control.addEventListener("blur", deferHide);
    control.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); if (active === control && !panel.hidden) hide(); else show(control); });
    control.addEventListener("keydown", e => { if (["Enter", " ", "Escape"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); e.key === "Escape" ? hide() : show(control); } });
  }
  panel.addEventListener("mouseenter", () => clearTimeout(hideTimer)); panel.addEventListener("mouseleave", deferHide);
  document.addEventListener("scroll", e => { if (e.target !== panel) hide(); }, true);
  document.addEventListener("pointerdown", e => { if (!panel.contains(e.target) && !e.target.closest(".settings-help-button")) hide(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && active) { hide(); e.stopPropagation(); } });
  window.addEventListener("resize", hide); window.addEventListener("pagehide", hide);
  return { hide };
}
const settingsHelp = mountSettingsHelp();

/** Shared full-reply preview. Appended to body so cards cannot clip it; text is never HTML. */
function mountReplyPreview() {
  const panel = document.createElement("div");
  panel.id = "reply-preview"; panel.className = "settings-help-panel reply-preview";
  panel.role = "tooltip"; panel.hidden = true; document.body.append(panel);
  const content = new WeakMap();
  let active, timer;
  const hide = () => { clearTimeout(timer); active?.removeAttribute("aria-describedby"); active = null; panel.hidden = true; };
  const deferHide = () => { clearTimeout(timer); timer = setTimeout(hide, 180); };
  const show = target => {
    const value = content.get(target); if (!value) return;
    clearTimeout(timer); active?.removeAttribute("aria-describedby"); active = target;
    panel.textContent = value.text;
    if (value.incomplete) { const note = document.createElement("p"); note.className = "hint"; note.textContent = t("ui_reply_preview_incomplete"); panel.append(note); }
    panel.hidden = false; panel.scrollTop = 0; target.setAttribute("aria-describedby", panel.id);
    const r = target.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(r.left, innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(r.bottom + 7, innerHeight - panel.offsetHeight - 8))}px`;
  };
  // Delegation avoids retaining removed evidence rows across snapshot refreshes.
  document.addEventListener("mouseover", e => { const target = e.target.closest?.(".evidence-excerpt"); if (target && target !== active) show(target); });
  document.addEventListener("mouseout", e => { if (e.target === active && !active.contains(e.relatedTarget)) deferHide(); });
  document.addEventListener("focusin", e => { if (content.has(e.target)) show(e.target); });
  document.addEventListener("focusout", e => { if (e.target === active) deferHide(); });
  panel.addEventListener("mouseenter", () => clearTimeout(timer)); panel.addEventListener("mouseleave", deferHide);
  document.addEventListener("scroll", e => { if (e.target !== panel) hide(); }, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape") hide(); });
  document.addEventListener("pointerdown", e => { if (!panel.contains(e.target) && e.target !== active) hide(); });
  window.addEventListener("resize", hide); window.addEventListener("pagehide", hide);
  return { hide, bind: (node, text, incomplete) => { content.set(node, { text, incomplete }); node.tabIndex = 0; } };
}
const replyPreview = mountReplyPreview();

/* Extension-owned manager: never expose the key in snapshots, exports, or page messages. */
(() => {
  const $ = id => document.getElementById(id);
  const setNodeText = (node, value) => { const text = String(value); if (node.textContent !== text) node.textContent = text; };
  const setLabel = (id, value) => setNodeText($(id), value);
  setLabel("extension-version", `v${chrome.runtime.getManifest().version}`);
  const params = new URLSearchParams(location.search);
  const sharedOnly = params.get("shared") === "1" && params.get("site") === "bilibili";
  document.body.classList.toggle("shared-settings", sharedOnly);
  $("shared-heading").hidden = !sharedOnly;
  $("shared-back").onclick = () => {
    const url = new URL("bilibili.html?view=rules&site=bilibili", location.href);
    for (const key of ["popup", "theme"]) if (params.has(key)) url.searchParams.set(key, params.get(key));
    location.href = url.href;
  };
  if (params.has("embedded")) document.body.classList.add("embedded");
  // Reuse the manager in Chrome's toolbar popup without changing the in-page drawer or options page.
  if (params.has("popup")) { document.documentElement.classList.add("popup"); document.body.classList.add("popup"); }
  let state, currentTab = ["dashboard", "observer", "history", "whitelist", "name-rules", "normal-accounts", "model", "settings"].includes(params.get("tab")) ? params.get("tab") : "dashboard";
  const expandedTasks = new Set(), taskLimits = new Map(), expandedObservers = new Set();
  let observerListSignature = "", nameLimit = 20, nameListSignature = "";
  let settingTab = "general", observerFilter = "all", observerLimit = 30, observerDirty = false, generalDirty = false;
  let filter = "all", limit = 20, settingsDirty = false, modelDirty = false, modelLoaded = false, loading = false, reloadAgain = false, toastTimer, refreshTimer;
  let account = params.get("account") || "";
  const drafts = createSettingsDrafts(localStorage, sharedOnly ? "blocksb.shared-settings-drafts.v1" : undefined);
  let draftsRestored = false, modelDraftChecked = false, seedLoaded = false, onboardingOpened = false;
  const preferenceKey = sharedOnly ? "blocksb.shared-view.v1" : "blocksb.manager-view.v1";
  let remembered = {};
  try { remembered = JSON.parse(localStorage.getItem(preferenceKey) || "{}"); } catch { /* Preferences are optional. */ }
  if (!params.has("tab") && ["dashboard", "observer", "history", "whitelist", "name-rules", "normal-accounts", "model", "settings"].includes(remembered?.tab)) currentTab = remembered.tab;
  if (sharedOnly && !["settings", "model"].includes(currentTab)) currentTab = "settings";
  if (params.has("seed")) currentTab = "name-rules";
  const rememberView = () => { try { localStorage.setItem(preferenceKey, JSON.stringify({ tab: currentTab, section: settingTab })); } catch { /* Navigation still works without storage. */ } };
  let loadedView = "", localizedLocale = "", historySignature = "", whitelistSignature = "", whiteLimit = 50;
  const statusLabels = () => ({ pending: t("ui_pending"), running: t("ui_submitting"), submitted: t("ui_submitted"), blocked: t("ui_blocked"), preexisting: t("ui_already_blocked"), failed: t("ui_submission_failed"), uncertain: t("ui_needs_verification"), undo_pending: t("ui_unblock_pending"), undo_running: t("ui_unblocking"), undo_failed: t("ui_unblock_failed"), unblocked: t("ui_unblocked"), cancelled: t("ui_task_canceled") });
  const stanceHistory = h => !["observer", "name"].includes(h.module) || h.stanceOwner === true;
  const observerCategory = entry => entry?.label === "collected" ? t("ui_collected_unanalysed") : !entry?.customRule && ["ai_generated", "human_like", "spam", "template", "empty", "repetitive", "useful", "normal", "uncertain"].includes(entry?.label)
    ? t(`observer_category_${entry.label}`) : entry?.labelName || entry?.label || t("observer_category_uncertain");
  const pending = h => ["pending", "running", "undo_pending", "undo_running"].includes(h.status);
  const failed = h => ["failed", "undo_failed", "uncertain"].includes(h.status);
  const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
  const actionButton = (text, action, className = "subtle") => { const b = el("button", className, text); b.type = "button"; b.onclick = () => run(b, action); return b; };
  let dateFormatter, dateLocale;
  const date = value => {
    if (dateLocale !== globalThis.BlockSBI18n.locale) { dateLocale = globalThis.BlockSBI18n.locale; dateFormatter = new Intl.DateTimeFormat(dateLocale, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }); }
    return dateFormatter.format(Number(value) || 0);
  };
  async function send(type, payload = {}) { const r = await chrome.runtime.sendMessage({ type, ...payload }); if (!r?.ok) throw new Error(r?.error || t("ui_cannot_connect_to_the_extension")); return r.data; }
  function toast(text) { setLabel("toast", String(text)); $("toast").hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").hidden = true; }, 5500); }
  async function run(button, fn) { button.disabled = true; button.setAttribute("aria-busy", "true"); try { await fn(); } catch (e) { toast(e.message); } finally { button.disabled = false; button.removeAttribute("aria-busy"); } }
  // Animate only user navigation, never background refreshes or list updates.
  function enterPanel(panel) {
    if (!state || !panel || (state.settings.reducedMotion && matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
    for (const animation of panel.getAnimations()) animation.cancel();
    panel.animate([{ opacity: .55, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: 140, easing: "ease-out" });
  }
  function tab(value) {
    const changedView = currentTab !== value;
    settingsHelp.hide();
    replyPreview.hide();
    currentTab = value;
    if (value !== "name-rules") document.body.classList.remove("filter-editing");
    else document.body.classList.toggle("filter-editing", !!document.querySelector("details.filter-rule[open]"));
    if (value === "normal-accounts") void loadNormalAccounts();
    rememberView();
    if (params.has("embedded")) parent.postMessage({ type: "blocksb:view", tab: value }, "*");
    if (state && loadedView !== value) void refresh();
    for (const name of ["dashboard", "history", "observer", "whitelist", "name-rules", "normal-accounts", "model", "settings"]) $("view-" + name).hidden = name !== value;
    document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === (["whitelist", "normal-accounts", "model"].includes(value) ? "settings" : value))));
    if (changedView) enterPanel($("view-" + value));
    if (state) $("onboarding").hidden = state.settings.configured || ["settings", "name-rules", "normal-accounts", "model"].includes(value);
  }
  document.querySelectorAll("[data-tab]").forEach(b => { b.onclick = () => tab(b.dataset.tab); });
  function settingsTab(value) {
    if (sharedOnly) value = "general";
    settingsHelp.hide();
    const changedSection = settingTab !== value;
    settingTab = value;
    rememberView();
    for (const [name, id] of [["general", "settings-general"], ["observer", "observer-form"], ["support", "settings-form"]]) $(id).hidden = name !== value;
    document.querySelectorAll("[data-setting-tab]").forEach(button => button.setAttribute("aria-selected", String(button.dataset.settingTab === value)));
    if (changedSection) enterPanel($(value === "general" ? "settings-general" : value === "observer" ? "observer-form" : "settings-form"));
    $("settings-about").hidden = value === "observer";
    if (value === "observer" && !normalLoaded && !normalFlight) void loadNormalAccounts();
  }
  document.querySelectorAll("[data-setting-tab]").forEach(button => { button.onclick = () => settingsTab(button.dataset.settingTab); });
  $("connect-now").onclick = () => { tab("settings"); settingsTab("general"); };
  const guide = mountGuide({ t, getSettings: () => state?.settings, showBanner: !sharedOnly, sharedOnly,
    onAccept: async () => {
      const receipt = await send("LEGAL_ACCEPT", { version: LEGAL_VERSION, accepted: true });
      state.settings.legalAcceptance = receipt; state.settings.needsOnboarding = false;
      $("shared-legal-notice").hidden = true;
    },
    onConnect: async ({ key: secret, apiFormat, endpoint, model }) => {
      const next = updateSettings(state.settings, { apiFormat, endpoint, model });
      const permission = chrome.permissions.request({ origins: [endpointPermission(next.endpoint)] });
      if (!await permission) throw new Error(t("ui_access_to_this_api_endpoint_was_not_granted_settings_were"));
      await send("SAVE_MODEL_CONFIG", { value: secret, config: { apiFormat: next.apiFormat, endpoint: next.endpoint, model: next.model } });
      clearModelDraft(); modelDirty = false; modelLoaded = false; $("discard-model").hidden = true; setModelFeedback(""); await refresh();
    },
    onSave: async value => {
      const high = state.presets[value.preset]?.high ?? state.settings.high;
      const maskThreshold = Math.min(state.settings.maskThreshold, Math.max(0, high - 0.01));
      await send("SAVE_SETTINGS", { value: { preset: value.preset, maskThreshold, animationEffect: value.animationEffect,
        observer: { enabled: value.enabled, mode: value.mode, scope: value.scope, minHits: value.minHits, skipFollowing: value.skipFollowing, ...(value.mode === "cumulative" ? { preset: value.observerPreset } : {}) } } });
      // Preserve unrelated general drafts while keeping the wizard's saved effect consistent.
      for (const radio of document.querySelectorAll('[name="animation-effect"]')) radio.checked = radio.value === value.animationEffect;
      if (generalDirty) drafts.capture("general", $("general-form"));
      for (const group of ["support", "observer"]) { drafts.clear(group); $("discard-" + group).hidden = true; }
      settingsDirty = false; observerDirty = false;
      await refresh(); toast(t("ui_saved"));
    }
  });
  $("replay-guide").onclick = () => guide.open();
  $("shared-legal-open").onclick = () => guide.open();
  $("service-settings").onclick = () => { tab("settings"); settingsTab("general"); toggleModel(true); };
  $("custom-filters-enabled").onchange = () => run($("custom-filters-enabled"), async () => {
    try { await send("SAVE_SETTINGS", { value: { customFiltersEnabled: $("custom-filters-enabled").checked } }); await refresh(); }
    catch (error) { $("custom-filters-enabled").checked = state.settings.customFiltersEnabled !== false; throw error; }
  });
  $("history-settings-link").onclick = () => { tab("settings"); settingsTab("support"); };
  $("observer-settings-top").onclick = () => { tab("settings"); settingsTab("observer"); };
  const updateFilterEditor = mountFilterEditor(send, toast, refresh);
  const updateSubscriptions = mountSubscriptions({ send, refresh, toast });
  let selectedFilter = "";
  $("filter-history-select").onchange = () => { selectedFilter = $("filter-history-select").value; nameListSignature = ""; renderNameRules(); };
  const filterUndoable = () => state?.history.filter(h => selectedFilter && h.nameRuleIds?.includes(selectedFilter) && h.nameOwner && !h.nameRuleWithdrawn
    && (["pending", "running", "failed"].includes(h.status) || h.owned && ["submitted", "blocked", "undo_failed"].includes(h.status))) || [];
  $("filter-undo-all").onclick = () => run($("filter-undo-all"), async () => {
    const records = filterUndoable();
    if (!records.length) return;
    try { for (const h of records) await send("UNDO", { id: h.id, module: "name", ruleId: selectedFilter }); }
    finally { await refresh(); }
  });
  $("name-more").onclick = () => { nameLimit += 20; renderNameRules(); };
  function renderNameRules() {
    if (currentTab !== "name-rules" || loadedView !== "name-rules") return;
    const rules = state.settings;
    updateFilterEditor(state);
    // Deleted rules remain addressable in history so their submitted blocks can be undone.
    const choices = new Map((rules.filterRules || []).map(r => [r.id, r.name]));
    for (const h of state.history) for (const id of h.nameRuleIds || []) if (!choices.has(id)) choices.set(id, h.nameRuleNames?.[id] || id);
    for (const e of state.filterEvents || []) e.ruleIds.forEach((id, i) => { if (!choices.has(id)) choices.set(id, e.names[i] || id); });
    const selector = $("filter-history-select"), choiceSignature = JSON.stringify([...choices]);
    if (selector.dataset.signature !== choiceSignature) {
      selector.dataset.signature = choiceSignature; selector.replaceChildren();
      const allOption = el("option", "", t("ui_all")); allOption.value = ""; selector.append(allOption);
      for (const [id, name] of choices) { const option = el("option", "", name); option.value = id; selector.append(option); }
      selector.value = selectedFilter;
      if (selector.value !== selectedFilter) { selectedFilter = ""; selector.value = ""; }
    }
    $("filter-undo-all").disabled = !filterUndoable().length;
    const all = state.history.filter(h => h.nameRuleIds?.length && (!selectedFilter || h.nameRuleIds.includes(selectedFilter))), visible = all.slice(0, nameLimit);
    const maskEvents = (state.filterEvents || []).filter(e => e.action === "mask" && (!selectedFilter || e.ruleIds.includes(selectedFilter)));
    $("name-more").hidden = all.length <= nameLimit && maskEvents.length <= nameLimit;
    const signature = JSON.stringify([globalThis.BlockSBI18n.locale, rules.filterRules, selectedFilter, visible, state.filterEvents]);
    if (nameListSignature === signature) return; nameListSignature = signature;
    const list = $("name-records"); list.replaceChildren();
    for (const h of visible) {
      const card = el("article", "record"); card.append(profileHead(h.target, h.status));
      card.append(el("p", "record-meta", t("ui_name_hit", h.nameRuleIds.map(id => h.nameRuleNames?.[id] || rules.filterRules?.find(r => r.id === id)?.name || id).join(" / "))), el("p", "record-meta", t("ui_observer_actor", h.account)));
      if (h.error) card.append(el("p", "record-error", h.error));
      const actions = el("div", "record-actions"), attached = h.nameOwner || h.module === "name";
      if (!h.nameRuleWithdrawn && attached && (["pending", "running"].includes(h.status) || h.owned && ["submitted", "blocked", "undo_failed"].includes(h.status))) actions.append(actionButton(t("ui_name_undo"), async () => {
        await send("UNDO", { id: h.id, module: "name" }); await refresh();
      }));
      if (h.status === "failed" && !h.nameRuleWithdrawn && attached && matchingNameRules(rules, h.target).length) actions.append(actionButton(t("ui_retry"), async () => { await send("RETRY_JOB", { id: h.id }); await refresh(); }));
      if (h.status === "uncertain") actions.append(actionButton(t("ui_verify_status"), async () => { await send("RECONCILE", { id: h.id }); await refresh(); }));
      actions.append(actionButton(t("ui_add_to_allowlist"), async () => { await send("WHITELIST_ADD", h.target); await refresh(); }, "text-button"));
      card.append(actions); list.append(card);
    }
    const masks = maskEvents.slice(-nameLimit).reverse();
    for (const entry of masks) {
      const card = el("article", "record");
      card.append(el("strong", "", `@${entry.target.handle}`), el("p", "record-meta", t("ui_filter_mask", entry.names.join(" / "))), el("p", "record-meta", t("ui_observer_actor", entry.account)));
      const link = el("a", "text-button", t("ui_filter_view_reply")); link.href = `https://x.com/${entry.target.handle}/status/${entry.replyId}`; link.target = "_blank"; link.rel = "noopener noreferrer";
      card.append(link); list.append(card);
    }
    if (!all.length && !masks.length) empty(list, t("ui_name_empty"));
  }
  $("manage-white").onclick = () => tab("whitelist");
  $("white-back").onclick = () => { tab("settings"); settingsTab("general"); };
  $("observer-search").oninput = () => { observerLimit = 30; renderObservers(); };
  $("observer-more").onclick = () => { observerLimit += 30; renderObservers(); };
  document.querySelectorAll("[data-observer-filter]").forEach(button => { button.onclick = () => {
    observerFilter = button.dataset.observerFilter; observerLimit = 30;
    document.querySelectorAll("[data-observer-filter]").forEach(b => b.classList.toggle("selected", b === button)); renderObservers();
  }; });
  $("observer-quick-enable").onchange = () => run($("observer-quick-enable"), async () => {
    try { await send("SAVE_SETTINGS", { value: { observer: { enabled: $("observer-quick-enable").checked } } }); }
    finally { await refresh(); if (!observerDirty) $("observer-enabled").checked = !!state.settings.observer.enabled; }
  });
  function toggleModel(open = currentTab !== "model") {
    settingsHelp.hide();
    if (open) { if (!modelDirty) setModelFeedback(""); tab("model"); window.scrollTo(0, 0); $("api-key").focus(); }
    else { tab("settings"); settingsTab("general"); }
  }
  $("model-back").onclick = $("model-cancel").onclick = () => toggleModel(false);
  $("edit-key").onclick = () => toggleModel(true); $("model-details").onclick = () => toggleModel();
  $("cache-limit").oninvalid = () => { $("cache-details").hidden = false; $("cache-toggle").setAttribute("aria-expanded", "true"); };
  $("cache-toggle").onclick = () => { $("cache-details").hidden = !$("cache-details").hidden; $("cache-toggle").setAttribute("aria-expanded", String(!$("cache-details").hidden)); };
  $("clear-cache").onclick = () => run($("clear-cache"), async () => {
    setLabel("cache-feedback", "");
    const result = await send("CLEAR_JEV_CACHE"); setLabel("cache-feedback", t("ui_cache_cleared", result.cleared));
  });
  // Only extension-owned manager documents use this preference; it survives popup/drawer closure.
  const noticeKey = "blocksb.whitelist-notice-dismissed";
  const betaNoticeKey = "blocksb.observer-beta-notice-dismissed";
  try { $("observer-beta-notice").hidden = localStorage.getItem(betaNoticeKey) === "1"; }
  catch { $("observer-beta-notice").hidden = false; }
  $("dismiss-observer-beta").onclick = () => {
    $("observer-beta-notice").hidden = true;
    try { localStorage.setItem(betaNoticeKey, "1"); } catch { /* Dismiss for this view even if storage is unavailable. */ }
  };
  window.addEventListener("storage", event => {
    if (event.key === betaNoticeKey && event.newValue === "1") $("observer-beta-notice").hidden = true;
  });
  try { $("whitelist-notice").hidden = localStorage.getItem(noticeKey) === "1"; }
  catch { $("whitelist-notice").hidden = false; }
  $("dismiss-whitelist-notice").onclick = () => {
    $("whitelist-notice").hidden = true;
    try { localStorage.setItem(noticeKey, "1"); } catch { /* Still dismiss for this view if storage is unavailable. */ }
  };
  document.querySelectorAll("[data-filter]").forEach(b => { b.onclick = () => { filter = b.dataset.filter; limit = 20; document.querySelectorAll("[data-filter]").forEach(n => n.classList.toggle("selected", n === b)); renderHistory(); }; });
  $("history-search").oninput = () => { limit = 20; renderHistory(); };
  $("white-search").oninput = () => { whiteLimit = 50; renderWhitelist(); };
  $("whitelist-more").onclick = () => { whiteLimit += 50; renderWhitelist(); };
  $("account-filter").onchange = e => { account = e.target.value; limit = 20; renderHistory(); };
  $("show-more").onclick = () => { limit += 20; renderHistory(); };
  $("global-pause").onclick = () => run($("global-pause"), async () => { await send("TOGGLE_PAUSE"); await refresh(); });
  $("resume-services").onclick = () => run($("resume-services"), async () => { await send("RESUME_SERVICES"); await refresh(); toast(t("ui_tasks_resumed_failed_items_can_be_retried_individually")); });

  function empty(parent, title, text) { const n = el("div", "empty"); n.append(el("strong", "", title)); if (text) n.append(el("p", "", text)); parent.append(n); }
  function profileHead(target, status) {
    const header = el("div", "record-head"), identity = el("div", "identity");
    identity.append(el("strong", "", target.name || target.handle), el("span", "", `@${target.handle}`));
    header.append(el("div", "avatar", (target.name || target.handle).slice(0, 1).toUpperCase()), identity);
    if (status) header.append(el("span", `status ${status === "waiting_following" ? "pending" : status}`, status === "waiting_following" ? t("ui_waiting_following") : statusLabels()[status] || status));
    return header;
  }
  /** Group repeated sessions by selected tweet and acting account, keeping legacy records intact. */
  function historyTasks() {
    const groups = new Map();
    const add = (root, owner, created) => {
      const key = `${owner}:${root.id}`;
      if (!groups.has(key)) groups.set(key, { key, account: owner, root, created, rows: [], sessions: [] });
      const group = groups.get(key); group.created = Math.max(group.created || 0, created || 0); return group;
    };
    for (const h of state.history) if (stanceHistory(h) && (!account || h.account === account)) add(h.root, h.account, h.created).rows.push(h);
    for (const session of state.sessions) if ((!account || session.account === account) && (!session.stopped || groups.has(`${session.account}:${session.root.id}`))) add(session.root, session.account, session.created).sessions.push(session);
    return [...groups.values()].sort((a, b) => b.created - a.created);
  }
  function matchesStatus(h) {
    return filter === "all" || filter === "pending" && pending(h) || filter === "failed" && failed(h)
      || filter === "blocked" && ["submitted", "blocked", "preexisting"].includes(h.status)
      || filter === "unblocked" && ["unblocked", "cancelled"].includes(h.status);
  }
  function recordCard(h) {
    const record = el("article", "record"); record.append(profileHead(h.target, h.waitingFollowing ? "waiting_following" : h.status));
    record.append(el("div", "quote", h.reply?.text || h.root.text || t("ui_the_original_post_contains_media")));
    const explanation = h.reason === "observer" ? `${t("ui_observer_title")} · ${observerCategory(h.decision)} ${Math.round((h.decision?.score || 0) * 100)}%` : h.reason === "author" ? t("ui_original_author") : h.reason === "manual" ? t("ui_blocked_manually") : `${h.decision?.customRule ? t("match_probability") : t("support_probability")} ${Math.round((h.decision?.support || 0) * 100)}%`;
    record.append(el("div", "record-meta", `${explanation} · ${date(h.created)}`));
    if (h.error) record.append(el("p", "record-error", String(h.error)));
    const actions = el("div", "record-actions"); actions.append(actionButton(t("ui_view_reason"), () => detail(h), "text-button"));
    if (["submitted", "blocked", "undo_failed"].includes(h.status) && h.owned) actions.append(actionButton(t("ui_unblock"), () => undo(h)));
    if (h.status === "uncertain") actions.append(actionButton(t("ui_verify_status"), async () => { await send("RECONCILE", { id: h.id }); await refresh(); toast(t("ui_current_block_status_on_x_verified")); }));
    if (h.status === "failed" && !h.taskWithdrawn) actions.append(actionButton(t("ui_retry"), async () => { await send("RETRY_JOB", { id: h.id }); await refresh(); }));
    if (["pending", "undo_pending"].includes(h.status)) actions.append(actionButton(t("ui_cancel_task"), async () => { await send("CANCEL_JOB", { id: h.id }); await refresh(); }));
    record.append(actions); return record;
  }
  async function undoTask(group) {
    const plan = await send("TASK_UNDO_PREVIEW", { account: group.account, rootId: group.root.id });
    const body = el("div");
    body.append(el("p", "modal-copy", t("ui_undo_this_entire_task_for_s_post_using_includes_the", group.root.handle, group.account)));
    const numbers = el("div", "task-undo-counts");
    for (const [label, count] of [[t("ui_queue_for_unblocking"), plan.ready], [t("ui_cancel_unsent_requests"), plan.cancel], [t("ui_undo_after_request_completes"), plan.inFlight], [t("ui_already_queued_for_undo"), plan.existing]]) numbers.append(el("p", "", t("ui_accounts", label, count)));
    body.append(numbers, el("p", "modal-copy", t("ui_also_stops_analysis_of_this_post_in_all_tabs_to")));
    if (plan.review) body.append(el("p", "hint", t("ui_failed_or_unconfirmed_items_need_separate_review_they_will_not", plan.review)));
    if (plan.protected) body.append(el("p", "hint", t("ui_existing_blocks_or_accounts_managed_by_later_records_will_be", plan.protected)));
    body.append(el("p", "hint", t("ui_for_http_only_records_the_previous_block_status_was_not")));
    modal(t("ui_undo_this_task_s_blocks"), body, async () => {
      const result = await send("UNDO_TASK", { account: group.account, rootId: group.root.id });
      expandedTasks.add(group.key); await refresh();
      toast(t("ui_task_stopped_accounts_queued_for_undo_unsent_requests_canceled_requests", result.ready, result.cancel, result.inFlight));
    }, t("ui_undo_task"));
  }
  function renderHistory() {
    if (!state || currentTab !== "history" || loadedView !== "history") return;
    const groups = historyTasks();
    const query = $("history-search").value.trim().toLowerCase();
    const selected = groups.map(group => {
      const rootMatch = [group.root.text, group.root.handle, group.root.name, group.account].join(" ").toLowerCase().includes(query);
      return { ...group, matching: group.rows.filter(h => matchesStatus(h) && (rootMatch || [h.target.handle, h.target.name, h.reply?.text].join(" ").toLowerCase().includes(query))), rootMatch };
    }).filter(group => group.matching.length || filter === "all" && group.rootMatch && !group.rows.length);
    const signature = JSON.stringify([globalThis.BlockSBI18n.locale, account, filter, query, [...expandedTasks], [...taskLimits], selected.slice(0, limit)]);
    $("show-more").hidden = selected.length <= limit;
    if (historySignature === signature) return; historySignature = signature;
    const list = $("history-list"); list.replaceChildren();
    for (const group of selected.slice(0, limit)) {
      const card = el("section", "task-card");
      const head = el("div", "task-heading");
      head.append(el("h3", "", t("ui_post_by", group.root.handle)));
      const undoing = group.rows.some(h => ["undo_pending", "undo_running"].includes(h.status) || h.undoRequested && h.status === "running");
      const withdrawn = group.rows.length && group.rows.every(h => h.taskWithdrawn);
      const label = undoing ? t("ui_undoing") : withdrawn ? group.rows.some(failed) ? t("ui_undo_needs_attention") : group.rows.every(h => ["unblocked", "cancelled"].includes(h.status)) ? t("ui_undone") : t("ui_task_stopped") : group.sessions.some(s => !s.stopped) ? t("ui_task_running") : t("ui_task_history");
      head.append(el("span", "status", label)); card.append(head);
      card.append(el("p", "task-root", group.root.text || t("ui_the_original_post_contains_media_2")));
      card.append(el("p", "task-meta", t("ui_via_records", group.account, date(group.created), group.rows.length)));
      const summary = el("div", "task-counts");
      for (const [name, count] of [[t("ui_submitted_blocked"), group.rows.filter(h => ["submitted", "blocked", "preexisting"].includes(h.status)).length], [t("ui_queued"), group.rows.filter(pending).length], [t("ui_undone_canceled"), group.rows.filter(h => ["unblocked", "cancelled"].includes(h.status)).length], [t("ui_needs_attention"), group.rows.filter(failed).length]]) summary.append(el("span", "", `${name} ${count}`));
      card.append(summary);
      const actions = el("div", "task-actions");
      const link = el("a", "text-button", t("ui_view_original")); link.href = group.root.url; link.target = "_blank"; link.rel = "noreferrer"; actions.append(link);
      if (group.sessions.some(s => !s.stopped)) actions.append(actionButton(t("ui_stop_task"), async () => {
        await Promise.all(group.sessions.filter(s => !s.stopped).map(s => send("STOP_SESSION", { tabId: s.tabId })));
        await refresh(); toast(t("ui_task_stopped_submitted_blocks_remain_use_undo_all_blocks_to"));
      }, "text-button"));
      actions.append(actionButton(t("ui_undo_all_blocks"), () => undoTask(group), "subtle task-undo"));
      const expanded = expandedTasks.has(group.key);
      const toggle = actionButton(expanded ? t("ui_hide_details") : t("ui_show_details", group.matching.length), () => { if (expandedTasks.has(group.key)) expandedTasks.delete(group.key); else expandedTasks.add(group.key); renderHistory(); }, "text-button");
      toggle.setAttribute("aria-expanded", String(expanded)); actions.append(toggle); card.append(actions);
      if (expanded) {
        const details = el("div", "task-records"), count = taskLimits.get(group.key) || 20;
        if (group.matching.length !== group.rows.length) details.append(el("p", "hint", t("ui_showing_of_records_undo_still_applies_to_the_entire_task", group.matching.length, group.rows.length)));
        for (const h of group.matching.slice(0, count)) details.append(recordCard(h));
        if (!group.matching.length) details.append(el("p", "hint", t("ui_no_blocks_recorded_for_this_task_yet")));
        if (group.matching.length > count) details.append(actionButton(t("ui_show_more_accounts"), () => { taskLimits.set(group.key, count + 20); renderHistory(); }, "text-button wide"));
        card.append(details);
      }
      list.append(card);
    }
    if (!selected.length) empty(list, query || filter !== "all" ? t("ui_no_matching_tasks") : t("ui_no_block_history_yet"), query || filter !== "all" ? "" : t("ui_start_from_a_post_s_menu_on_x"));
    $("show-more").hidden = selected.length <= limit;
  }
  /** Account cards intentionally use local initials: no avatar URLs or image data are retained. */
  function renderObservers() {
    if (currentTab !== "observer" || loadedView !== "observer") return;
    if (!state) return;
    const config = state.settings.observer, rows = state.observer?.accounts || [], list = $("observer-list");
    const done = row => ["submitted", "blocked", "preexisting"].includes(row.status);
    const queued = row => ["pending", "running", "undo_pending", "undo_running"].includes(row.status);
    $("observer-quick-enable").checked = !!config.enabled;
    const status = !config.enabled ? "off" : state.settings.paused ? "paused" : !state.settings.configured ? "unconfigured" : state.modelError || state.queueError || state.queueNotice ? "error" : state.settings.debugDryRun ? "debug" : "active";
    setLabel("observer-state", t(`ui_observer_state_${status}`));
    const statusAction = $("observer-status-action"); statusAction.replaceChildren();
    statusAction.hidden = !["off", "paused", "unconfigured", "error", "limited", "debug"].includes(status);
    if (!statusAction.hidden) {
      const connection = status === "unconfigured" || status === "error" && !!state.modelError;
      statusAction.append(actionButton(t(connection ? "ui_check_connection" : status === "paused" ? "resume" : ["error", "debug"].includes(status) ? "ui_needs_attention" : "ui_observer_settings"), async () => {
        if (status === "paused") { await send("TOGGLE_PAUSE"); await refresh(); }
        else if (status === "debug") modal(t("ui_observer_state_debug"), t("ui_debug_protection_help"));
        else if (status === "error" && !connection) modal(t("ui_needs_attention"), [state.queueError, state.queueNotice].filter(Boolean).join(" "));
        else { tab("settings"); settingsTab(connection || status === "debug" ? "general" : "observer"); if (connection) toggleModel(true); }
      }, "text-button"));
      if (status === "paused") statusAction.append(el("span", "", t("ui_pause_scope")));
    }
    if (Number(state.nextActionAt) > Date.now()) { statusAction.hidden = false; statusAction.append(el("span", "", t("ui_observer_cooldown", date(state.nextActionAt)))); }
    $("observer-dot").className = "state-dot " + status;
    setLabel("observer-watching-count", rows.filter(row => !done(row) && !queued(row)).length);
    setLabel("observer-queued-count", rows.filter(queued).length);
    setLabel("observer-blocked-count", rows.filter(done).length);
    const query = $("observer-search").value.trim().toLowerCase();
    const matching = rows.filter(row => (!query || [row.name, row.handle, row.userId].join(" ").toLowerCase().includes(query)) && (observerFilter === "all" || observerFilter === "blocked" && done(row) || observerFilter === "watching" && !done(row) && !queued(row)));
    const visible = matching.slice(0, observerLimit), signature = JSON.stringify([globalThis.BlockSBI18n.locale, observerFilter, query, [...expandedObservers], config.mode, config.reviewMinReplies, config.minHits, visible]);
    $("observer-more").hidden = matching.length <= observerLimit;
    if (signature === observerListSignature) return;
    observerListSignature = signature;
    replyPreview.hide();
    list.replaceChildren();
    for (const row of visible) {
      const key = `${row.account}:${row.userId}`, open = expandedObservers.has(key), card = el("article", "observer-card");
      const heading = el("button", "observer-heading"); heading.type = "button"; heading.setAttribute("aria-expanded", String(open));
      heading.onclick = () => { if (expandedObservers.has(key)) expandedObservers.delete(key); else expandedObservers.add(key); renderObservers(); };
      const identity = el("div", "observer-identity"), name = el("div", "observer-name");
      name.append(el("strong", "", row.name || row.handle));
      if (row.blueVerified) { const badge = el("span", "verified-badge", "✓"); badge.title = t("ui_observer_blue_verified"); badge.setAttribute("aria-label", badge.title); name.append(badge); }
      name.append(el("span", "muted", `@${row.handle}`));
      identity.append(name, el("p", "observer-summary", config.mode === "combined" ? t("ui_collection_progress", row.collected || 0, config.reviewMinReplies, row.collectedThreads || 0) : t("ui_observer_evidence_summary", row.hits, row.valid, row.threads)));
      if (config.mode !== "combined") identity.append(el("p", "observer-progress", t("ui_hits_progress", row.hits, config.minHits)));
      if (row.accountReview) identity.append(el("p", "observer-progress", t("ui_observer_review_result", row.accountReview.samples, Math.round(row.accountReview.score * 100), Math.round(row.accountReview.confidence * 100))));
      if (config.mode === "combined" && row.collection && !row.accountReview && ["fetching", "insufficient", "limited", "unavailable"].includes(row.collection.status)) {
        identity.append(el("p", "observer-progress", t(`ui_collection_${row.collection.status}`)));
      }
      if (Number(row.snoozedUntil) > Date.now()) identity.append(el("p", "observer-progress", t("ui_observer_snoozed", date(row.snoozedUntil))));
      const label = row.status === "observing" || !row.status || row.status === "cancelled" ? t("ui_observer_watching") : row.status === "simulated" ? t("ui_observer_simulated") : statusLabels()[row.status] || t("ui_observer_watching");
      heading.append(el("span", "avatar", (row.name || row.handle || "?").slice(0, 1).toUpperCase()), identity, el("span", `status ${done(row) ? "observer-blocked" : queued(row) ? "pending" : row.status === "failed" ? "failed" : "observing"}`, label), el("span", "observer-chevron", open ? "⌄" : "›"));
      card.append(heading);
      if (open) {
        const evidence = el("div", "observer-evidence");
        const dimensions = row.accountReview?.dimensions;
        if (dimensions) {
          const facts = el("div", "observer-account-facts");
          facts.append(el("strong", "", t("ui_account_material")), el("p", "hint", t(dimensions.profile ? "ui_account_profile_available" : "ui_account_profile_unknown")));
          const activity = dimensions.activity;
          if (activity) {
            facts.append(el("p", "hint", t("ui_account_observed", activity.count, activity.distinctOriginals)));
            facts.append(el("p", "hint", Number.isFinite(activity.medianGapSeconds) && activity.densest5Minutes
              ? t("ui_account_rhythm", activity.medianGapSeconds, activity.densest5Minutes.count, activity.densest5Minutes.distinctOriginals)
              : t("ui_account_rhythm_unknown")));
          }
          evidence.append(facts);
        }
        for (const item of row.evidence || []) {
          const line = el("div", "evidence-row"), icon = el("span", "evidence-icon", "▢"); icon.setAttribute("aria-hidden", "true");
          const category = observerCategory(item);
          const label = el("span", "evidence-label", category); if (Number.isFinite(item.score)) label.title = `${Math.round(item.score * 100)}%`;
          const excerpt = el("span", "evidence-excerpt", item.excerpt || "—");
          if (item.text || item.excerpt) replyPreview.bind(excerpt, item.text || item.excerpt, item.textIncomplete ?? !item.text);
          const time = el("time", "evidence-time", date(item.observedAt));
          line.append(icon, label, excerpt, time);
          // Build links from validated numeric IDs; snapshots never supply executable URLs to the UI.
          if (/^\d+$/.test(String(item.replyId))) { const link = el("a", "evidence-link", "↗"); link.href = `https://x.com/i/status/${item.replyId}`; link.target = "_blank"; link.rel = "noopener noreferrer"; link.title = t("ui_view_post_on_x"); link.setAttribute("aria-label", link.title); line.append(link); }
          evidence.append(line);
        }
        if (!row.evidence?.length) evidence.append(el("p", "hint", t("ui_observer_no_evidence")));
        card.append(evidence);
        const footer = el("div", "observer-card-footer");
        const owner = el("span", "hint", t("ui_observer_actor", row.account)); owner.title = `ID ${row.userId}`; footer.append(owner);
        if (row.error) card.append(el("p", "record-error", row.error));
        const canUndo = row.owned && ["submitted", "blocked", "undo_failed"].includes(row.status);
        const canCancel = ["pending", "running"].includes(row.status);
        if (row.historyId && canUndo) footer.append(actionButton(t("ui_unblock"), () => {
          const record = state.history.find(item => item.id === row.historyId) || { id: row.historyId, account: row.account, target: { handle: row.handle, userId: row.userId, name: row.name }, verification: "http-only" };
          undo(record, "observer");
        }));
        else if (row.historyId && canCancel) footer.append(actionButton(t("ui_cancel_task"), async () => {
          await send("UNDO", { id: row.historyId, module: "observer", account: row.account, userId: row.userId }); await refresh();
        }));
        else if (row.historyId && row.status === "failed") footer.append(actionButton(t("ui_retry"), async () => {
          await send("RETRY_JOB", { id: row.historyId }); await refresh();
        }));
        else if (row.historyId && row.status === "uncertain") footer.append(actionButton(t("ui_verify_status"), async () => {
          await send("RECONCILE", { id: row.historyId }); await refresh();
        }));
        else if (!queued(row)) footer.append(actionButton(t("ui_observer_forget"), () => modal(t("ui_observer_forget"), t("ui_observer_forget_copy", row.handle), async () => {
          await send("OBSERVER_FORGET", { account: row.account, userId: row.userId }); await refresh();
        }), "text-button"));
        footer.append(actionButton(t("ui_add_to_allowlist"), async () => { await send("WHITELIST_ADD", { handle: row.handle, userId: row.userId, name: row.name }); await refresh(); toast(t("ui_added_to_allowlist")); }, "text-button"));
        card.append(footer);
      }
      list.append(card);
    }
    if (!matching.length) empty(list, rows.length ? t("ui_observer_no_matches") : t("ui_observer_empty"), rows.length ? "" : t("ui_observer_empty_hint"));
    $("observer-more").hidden = matching.length <= observerLimit;
  }
  function renderWhitelist() {
    if (!state || currentTab !== "whitelist" || loadedView !== "whitelist") return;
    setLabel("white-count", String(state.whitelist.length));
    const list = $("whitelist-list"); const query = $("white-search").value.toLowerCase().trim();
    const records = state.whitelist.filter(w => [w.handle, w.name, w.note].join(" ").toLowerCase().includes(query));
    $("whitelist-more").hidden = records.length <= whiteLimit;
    const signature = JSON.stringify([globalThis.BlockSBI18n.locale, query, records.slice(0, whiteLimit)]);
    if (whitelistSignature === signature) return; whitelistSignature = signature;
    list.replaceChildren();
    for (const w of records.slice(0, whiteLimit)) {
      const row = el("article", "record"); row.append(profileHead(w));
      row.append(el("p", "record-meta", w.note || t("ui_no_analysis_no_automatic_blocking")));
      const actions = el("div", "record-actions");
      actions.append(actionButton(t("ui_edit_note"), () => editWhite(w), "text-button"), actionButton(t("ui_remove_from_allowlist"), () => {
        modal(t("ui_remove_from_allowlist_2"), t("ui_future_replies_by_will_follow_the_current_rules_existing_blocks", w.handle), async () => { await send("WHITELIST_REMOVE", { handle: w.handle }); await refresh(); }, t("ui_remove"));
      })); row.append(actions); list.append(row);
    }
    if (!records.length) empty(list, query ? t("ui_no_matching_users") : t("ui_allowlist_is_empty"));
  }
  function modal(title, copy, confirm, confirmLabel = t("ui_confirm")) {
    setLabel("modal-title", title); $("modal-body").replaceChildren(); $("modal-actions").replaceChildren();
    if (typeof copy === "string") $("modal-body").append(el("p", "modal-copy", copy)); else if (copy) $("modal-body").append(copy);
    $("modal-actions").append(actionButton(t("ui_back"), () => $("modal").close(), "subtle"));
    if (confirm) $("modal-actions").append(actionButton(confirmLabel, async () => { await confirm(); $("modal").close(); }, "primary"));
    if (!$("modal").open) $("modal").showModal();
  }
  $("modal-close").onclick = () => $("modal").close();
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open]") && params.has("embedded")) parent.postMessage({ type: "blocksb:close" }, "*"); });
  function undo(h, module) {
    const body = el("div"); body.append(el("p", "modal-copy", t("ui_use_s_x_session_to_unblock_keep_an_x_page", h.account, h.target.handle)));
    if (h.verification === "http-only") body.append(el("p", "hint", t("ui_only_http_success_was_recorded_the_prior_block_status_was")));
    const label = el("label", "modal-check"), input = el("input"); input.type = "checkbox"; label.append(input, document.createTextNode(t("ui_also_allowlist_this_user_to_skip_future_analysis"))); body.append(label);
    modal(t("ui_unblock"), body, async () => { await send("UNDO", { id: h.id, module, whitelist: input.checked }); await refresh(); toast(t("ui_unblock_request_queued")); }, t("ui_unblock"));
  }
  function detail(h) {
    const body = el("div"); body.append(profileHead(h.target, h.waitingFollowing ? "waiting_following" : h.status));
    if (h.waitingFollowing) body.append(el("p", "hint", t("ui_waiting_following_hint")));
    if (h.verification === "http-only") body.append(el("p", "hint", t("ui_block_request_received_an_http_success_response_the_relationship_was")));
    body.append(el("p", "detail-label", t("ui_selected_original_post")), el("p", "detail-text", h.root.text || t("ui_no_readable_text")));
    if (h.reply) body.append(el("p", "detail-label", t("ui_reply_that_triggered_the_decision")), el("p", "detail-text", h.reply.text));
    if (h.decision) {
      const grid = el("div", "detail-grid");
      const isObserver = h.reason === "observer" || h.decision.module === "observer";
      const labelName = isObserver ? observerCategory(h.decision) : !h.decision.customRule && ["support", "oppose", "neutral", "uncertain"].includes(h.decision.label)
        ? t(`category_${h.decision.label}`) : h.decision.labelName || h.decision.label;
      for (const [label, value] of [[isObserver ? t("ui_observer_hits") : h.decision.customRule ? t("match_probability") : t("support_probability"), `${Math.round((isObserver ? h.decision.score : h.decision.support) * 100)}%`], [t("model_confidence"), `${Math.round(h.decision.confidence * 100)}%`], [t("ui_model"), h.decision.model], [t("ui_category"), labelName]]) { const item = el("div"); item.append(el("span", "", label), el("p", "", value)); grid.append(item); }
      body.append(el("p", "detail-label", t("ui_decision_details")), grid);
      if (h.decision.labelDescription) body.append(el("p", "detail-text", h.decision.labelDescription));
    } else body.append(el("p", "modal-copy", h.reason === "manual" ? t("ui_you_manually_blocked_this_user_using_the_reply_button_no") : t("ui_you_chose_to_block_the_original_author_no_model_decision")));
    if (h.error) body.append(el("p", "record-error", String(h.error)));
    const link = el("a", "text-button", t("ui_view_post_on_x")); link.href = h.root.url; link.target = "_blank"; link.rel = "noreferrer"; body.append(el("p", "detail-label", t("ui_recorded", date(h.created))), link);
    modal(t("ui_why_this_user_was_processed"), body);
    $("modal-actions").prepend(actionButton(t("ui_add_to_allowlist"), async () => { await send("WHITELIST_ADD", h.target); await refresh(); toast(t("ui_added_to_allowlist_existing_blocks_can_be_undone_in_history")); $("modal").close(); }, "text-button"));
  }
  function editWhite(w) {
    const input = el("input"); input.value = w.note || ""; input.maxLength = 100; input.setAttribute("aria-label", t("ui_note"));
    modal(t("ui_note_for", w.handle), input, async () => { await send("WHITELIST_ADD", { ...w, note: input.value }); await refresh(); }, t("ui_save"));
  }
  const submitButton = event => event.submitter || event.target.querySelector('[type="submit"]');
  const whiteDraftKey = "blocksb.whitelist-draft.v1";
  try {
    const savedWhite = JSON.parse(localStorage.getItem(whiteDraftKey) || "null");
    if (typeof savedWhite?.handle === "string") $("white-handle").value = savedWhite.handle.slice(0, 120);
    if (typeof savedWhite?.note === "string") $("white-note").value = savedWhite.note.slice(0, 100);
  } catch { /* Drafts are optional. */ }
  const saveWhiteDraft = () => {
    const handle = $("white-handle").value, note = $("white-note").value;
    try {
      if (!handle && !note) localStorage.removeItem(whiteDraftKey);
      else localStorage.setItem(whiteDraftKey, JSON.stringify({ handle: handle.slice(0, 120), note: note.slice(0, 100) }));
    } catch { /* Drafts are optional. */ }
  };
  $("whitelist-form").oninput = saveWhiteDraft;
  $("whitelist-form").onsubmit = e => { e.preventDefault(); run(submitButton(e), async () => { await send("WHITELIST_ADD", { handle: $("white-handle").value, note: $("white-note").value }); e.target.reset(); try { localStorage.removeItem(whiteDraftKey); } catch { /* Drafts are optional. */ } await refresh(); toast(t("ui_added_to_allowlist")); }); };
  const modelDraftKey = "blocksb.model-draft.v1";
  const modelKeyDraftStorageKey = "blocksb.model-key-draft.v1";
  const MODEL_KEY_DRAFT_TTL = 30 * 60 * 1000;
  let activeApiFormat = DEFAULT_API_FORMAT, formatInputs = {};
  const selectedApiFormat = () => document.querySelector('[name="api-format"]:checked')?.value || DEFAULT_API_FORMAT;
  const apiFormatLabel = format => t(format === OPENAI_DECISIONS_FORMAT ? "ui_api_format_openai_decisions" : "ui_api_format_jev");
  function setModelFeedback(message = "", tone = "") {
    setLabel("model-feedback", message);
    const feedback = $("model-feedback");
    if (tone) feedback.dataset.tone = tone;
    else delete feedback.dataset.tone;
  }
  function syncApiPlaceholders(format = selectedApiFormat()) {
    const preset = API_PRESETS[format] || API_PRESETS[DEFAULT_API_FORMAT];
    $("api-endpoint").placeholder = preset.endpoint;
    $("model").placeholder = preset.model;
  }
  function resolvedSavedModel(settings = state?.settings) {
    const format = settings?.apiFormat || DEFAULT_API_FORMAT;
    const preset = API_PRESETS[format] || API_PRESETS[DEFAULT_API_FORMAT];
    const endpoint = settings?.endpoint || preset.endpoint;
    const model = settings?.model || preset.model;
    if (!settings?.configured && endpoint === DEFAULT_ENDPOINT && LEGACY_DEFAULT_MODELS.includes(model)) return { format, endpoint, model: preset.model };
    return { format, endpoint, model };
  }
  function saveModelSessionKey(value) {
    try {
      const api = globalThis.chrome?.storage?.session;
      if (!api) return;
      if (value) void api.set({ [modelKeyDraftStorageKey]: { value: String(value).slice(0, 500), updatedAt: Date.now() } }).catch(() => {});
      else void api.remove(modelKeyDraftStorageKey).catch(() => {});
    } catch { /* Session draft storage is optional. */ }
  }
  function saveModelDraft() {
    formatInputs[activeApiFormat] = { endpoint: $("api-endpoint").value.slice(0, 2048), model: $("model").value.slice(0, 100) };
    saveModelSessionKey($("api-key").value);
    try {
      localStorage.setItem(modelDraftKey, JSON.stringify({ apiFormat: activeApiFormat, endpoint: $("api-endpoint").value.slice(0, 2048), model: $("model").value.slice(0, 100), formatInputs }));
      return true;
    } catch { return false; }
  }
  function clearModelDraft() {
    formatInputs = {};
    try { localStorage.removeItem(modelDraftKey); } catch { /* Storage unavailable. */ }
    saveModelSessionKey("");
  }
  function isModelEqualToSaved() {
    if (!state?.settings) return false;
    const saved = resolvedSavedModel(state.settings);
    return selectedApiFormat() === saved.format && $("api-endpoint").value === saved.endpoint && $("model").value === saved.model && !$("api-key").value;
  }
  function markModelDraft() {
    formatInputs[activeApiFormat] = { endpoint: $("api-endpoint").value.slice(0, 2048), model: $("model").value.slice(0, 100) };
    if (isModelEqualToSaved()) {
      clearModelDraft(); modelDirty = false; $("discard-model").hidden = true; setModelFeedback(""); updateKeyRequirement(); return;
    }
    modelDirty = true; $("discard-model").hidden = false;
    setModelFeedback(t(saveModelDraft() ? "ui_draft_retained" : "ui_model_memory_draft"), "draft");
    updateKeyRequirement();
  }
  function restoreModelLocalDraft() {
    try {
      const saved = JSON.parse(localStorage.getItem(modelDraftKey) || "null");
      if (!saved || !API_FORMATS.includes(saved.apiFormat) || typeof saved.endpoint !== "string" || saved.endpoint.length > 2048 || typeof saved.model !== "string" || saved.model.length > 100) return false;
      const formatRadio = document.querySelector(`[name="api-format"][value="${saved.apiFormat}"]`);
      if (formatRadio) formatRadio.checked = true;
      activeApiFormat = saved.apiFormat;
      formatInputs = {};
      if (saved.formatInputs && typeof saved.formatInputs === "object") {
        for (const [k, v] of Object.entries(saved.formatInputs)) if (API_FORMATS.includes(k) && typeof v?.endpoint === "string" && typeof v?.model === "string") {
          formatInputs[k] = { endpoint: v.endpoint.slice(0, 2048), model: v.model.slice(0, 100) };
        }
      }
      $("api-endpoint").value = saved.endpoint;
      $("model").value = saved.model;
      syncApiPlaceholders(activeApiFormat);
      modelDirty = true; modelLoaded = true; $("discard-model").hidden = false;
      setModelFeedback(t("ui_draft_retained"), "draft");
      return true;
    } catch { return false; }
  }
  async function restoreModelSessionKey() {
    try {
      const result = await globalThis.chrome?.storage?.session?.get?.(modelKeyDraftStorageKey);
      const savedKey = result?.[modelKeyDraftStorageKey];
      if (!savedKey || typeof savedKey.value !== "string" || Date.now() - savedKey.updatedAt > MODEL_KEY_DRAFT_TTL) {
        if (savedKey) saveModelSessionKey("");
        return;
      }
      if (!$("api-key").value) {
        $("api-key").value = savedKey.value.slice(0, 500);
        modelDirty = true; $("discard-model").hidden = false;
        setModelFeedback(t("ui_draft_retained"), "draft");
        updateKeyRequirement();
      }
    } catch { /* Session draft storage is optional. */ }
  }
  function updateKeyRequirement() {
    let changedOrigin = false;
    try { changedOrigin = new URL(normalizeEndpoint($("api-endpoint").value)).origin !== new URL(state.settings.endpoint || DEFAULT_ENDPOINT).origin; } catch { /* Form/backend validation reports invalid endpoints. */ }
    $("api-key").required = !state?.settings.configured || changedOrigin;
    $("api-key").placeholder = changedOrigin ? t("ui_enter_this_service_s_api_key") : state?.settings.configured ? t("ui_leave_blank_to_keep_the_saved_key") : t("ui_enter_api_key");
  }
  document.querySelectorAll('[name="api-format"]').forEach(radio => {
    radio.addEventListener("change", () => {
      formatInputs[activeApiFormat] = { endpoint: $("api-endpoint").value.slice(0, 2048), model: $("model").value.slice(0, 100) };
      const format = selectedApiFormat(), preset = API_PRESETS[format] || API_PRESETS[DEFAULT_API_FORMAT];
      activeApiFormat = format;
      const saved = state?.settings ? resolvedSavedModel(state.settings) : null;
      const rememberedFormat = formatInputs[format];
      if (rememberedFormat) {
        $("api-endpoint").value = rememberedFormat.endpoint;
        $("model").value = rememberedFormat.model;
      } else if (state?.settings?.configured && saved?.format === format) {
        $("api-endpoint").value = saved.endpoint;
        $("model").value = saved.model;
      } else {
        $("api-endpoint").value = preset.endpoint;
        $("model").value = preset.model;
      }
      syncApiPlaceholders(format);
      markModelDraft();
    });
  });
  $("key-form").oninput = () => markModelDraft();
  $("discard-model").onclick = () => {
    $("api-key").value = ""; $("api-key").type = "password"; setLabel("reveal-key", t("ui_show"));
    clearModelDraft();
    modelDirty = false; modelLoaded = false; $("discard-model").hidden = true;
    setModelFeedback(""); void refresh();
  };
  $("edit-rules").onclick = () => run($("edit-rules"), () => send("OPEN_RULE_EDITOR"));
  $("key-form").onsubmit = e => { e.preventDefault(); run($("save-key"), async () => {
    const next = updateSettings(state.settings, { apiFormat: selectedApiFormat(), endpoint: $("api-endpoint").value, model: $("model").value });
    const config = { apiFormat: next.apiFormat, endpoint: next.endpoint, model: next.model };
    const secret = $("api-key").value;
    // Request only the chosen host, directly within this user gesture (before any await).
    const permission = chrome.permissions.request({ origins: [endpointPermission(config.endpoint)] });
    setLabel("save-key", t("ui_connecting"));
    setModelFeedback(t("ui_connecting"), "pending");
    const fields = [...$("key-form").querySelectorAll("input, textarea, button"), $("model-back")].filter(n => n && n.id !== "save-key");
    fields.forEach(n => { n.disabled = true; });
    try {
      if (!await permission) throw new Error(t("ui_access_to_this_api_endpoint_was_not_granted_settings_were"));
      await send("SAVE_MODEL_CONFIG", { value: secret, config });
      $("api-key").value = ""; $("api-key").type = "password"; setLabel("reveal-key", t("ui_show"));
      clearModelDraft();
      modelDirty = false; modelLoaded = false;
      if (currentTab === "model") toggleModel(false);
      await refresh(); setModelFeedback(t("ui_saved_and_connected"), "ok"); toast(t("ui_saved_and_connected"));
      $("discard-model").hidden = true;
    } catch (error) {
      setModelFeedback(error.message, "error");
      throw error;
    } finally { fields.forEach(n => { n.disabled = false; }); setLabel("save-key", t("ui_save_and_connect")); }
  }); };
  $("reveal-key").onclick = () => { const reveal = $("api-key").type === "password"; $("api-key").type = reveal ? "text" : "password"; setLabel("reveal-key", reveal ? t("ui_hide") : t("ui_show")); };
  $("remove-key").onclick = () => modal(t("ui_remove_jev_api_key"), t("ui_new_analysis_will_stop_block_history_and_the_allowlist_will"), async () => {
    await send("REMOVE_KEY");
    $("api-key").value = ""; $("api-key").type = "password"; setLabel("reveal-key", t("ui_show"));
    clearModelDraft();
    modelDirty = false; modelLoaded = false; $("discard-model").hidden = true; setModelFeedback("");
    await refresh(); toast(t("ui_not_connected"));
  }, t("ui_remove_key"));
  const draftGroups = { general: ["general-form", "general-feedback"], support: ["settings-form", "settings-feedback"], observer: ["observer-form", "observer-feedback"] };
  function markDraft(group) {
    if (group === "general") generalDirty = true;
    if (group === "support") settingsDirty = true;
    if (group === "observer") {
      observerDirty = true;
    }
    const [formId, feedbackId] = draftGroups[group];
    setLabel(feedbackId, t(drafts.capture(group, $(formId)) ? "ui_draft_retained" : "ui_unsaved_changes"));
    $("discard-" + group).hidden = false;
    if (group === "observer") updateObserverMode();
  }
  for (const [group, [formId, feedbackId]] of Object.entries(draftGroups)) {
    $(formId).addEventListener("invalid", event => {
      let parent = event.target.parentElement;
      while (parent && parent !== $(formId)) { if (parent.tagName === "DETAILS") parent.open = true; parent = parent.parentElement; }
    }, true);
    $(formId).addEventListener("input", event => { if (!event.target.classList.contains("percent-input")) markDraft(group); });
    // Radio onchange applies its preset after input bubbles. Capture the resulting values too.
    $(formId).addEventListener("change", event => { if (!event.target.classList.contains("percent-input")) markDraft(group); });
    $("discard-" + group).onclick = () => {
      drafts.clear(group);
      if (group === "general") generalDirty = false;
      if (group === "support") settingsDirty = false;
      if (group === "observer") observerDirty = false;
      $("discard-" + group).hidden = true; setLabel(feedbackId, "");
      void refresh();
    };
  }
  function updateMaskRange() {
    const high = Number($("high").value);
    $("maskThreshold").max = 100;
    $("maskThreshold").value = Math.min(Number($("maskThreshold").value), high - 1);
    $("maskUpper").min = 0;
    $("maskUpper").value = high;
    $("maskThreshold").disabled = $("maskUpper").disabled = !$("mask-enabled").checked;
    setLabel("mask-range", `${$("maskThreshold").value}%–${high}%`);
    for (const key of ["high", "confidence"]) $(key).style.setProperty("--range-value", `${($(key).value - $(key).min) / ($(key).max - $(key).min) * 100}%`);
    const track = $("maskThreshold").parentElement; track.style.setProperty("--lower", `${$("maskThreshold").value}%`); track.style.setProperty("--upper", `${high}%`);
  }
  $("mask-enabled").onchange = updateMaskRange;
  $("maskUpper").oninput = () => {
    $("high").value = Math.max(1, Number($("maskThreshold").value) + 1, Number($("maskUpper").value)); setLabel("high-out", `${$("high").value}%`);
    document.querySelector('[name="preset"][value="custom"]').checked = true; updateMaskRange();
  };
  for (const key of ["high", "confidence", "maskThreshold"]) $(key).oninput = () => { if (key !== "maskThreshold") { $(key + "-out").textContent = `${$(key).value}%`; document.querySelector('[name="preset"][value="custom"]').checked = true; } updateMaskRange(); };
  document.querySelectorAll('[name="preset"]').forEach(input => { input.onchange = () => { const p = state.presets[input.value]; if (p) for (const key of ["high", "confidence"]) { $(key).value = Math.round(p[key] * 100); $(key + "-out").textContent = `${$(key).value}%`; } updateMaskRange(); }; });
  $("settings-form").onsubmit = e => { e.preventDefault(); run(submitButton(e), async () => {
    await send("SAVE_SETTINGS", { value: collectStance() });
    drafts.clear("support"); $("discard-support").hidden = true;
    settingsDirty = false; await refresh(); setLabel("settings-feedback", t("ui_saved"));
  }); };
  $("general-form").onsubmit = e => { e.preventDefault(); run(submitButton(e), async () => {
    await send("SAVE_SETTINGS", { value: sharedOnly ? { cacheLimit: Number($("cache-limit").value) } : { language: $("language").value, blockHiddenText: $("block-hidden-text").checked, cacheLimit: Number($("cache-limit").value), animation: true, animationEffect: document.querySelector('[name="animation-effect"]:checked').value, reducedMotion: $("reduced-motion").checked } });
    drafts.clear("general"); $("discard-general").hidden = true;
    generalDirty = false; await refresh(); setLabel("general-feedback", t("ui_saved"));
  }); };
  /** Match the group-blocking sliders' percentage labels and track fill. */
  function updateObserverRanges() {
    for (const key of ["threshold", "confidence", "reviewThreshold", "reviewConfidence"]) {
      const input = $("observer-" + key);
      setLabel("observer-" + key + "-out", `${input.value}%`);
      input.style.setProperty("--range-value", `${(input.value - input.min) / (input.max - input.min) * 100}%`);
    }
  }
  for (const key of ["threshold", "confidence"]) $("observer-" + key).oninput = () => {
    document.querySelector('[name="observer-preset"][value="custom"]').checked = true;
    updateObserverRanges();
  };
  document.querySelectorAll('[name="observer-preset"]').forEach(input => { input.onchange = () => {
    const preset = OBSERVER_PRESETS[input.value];
    if (preset) for (const key of ["threshold", "confidence"]) $("observer-" + key).value = Math.round(preset[key] * 100);
    updateObserverRanges();
  }; });
  /** Save this settings form's policy fields without overwriting the independent rule editor. */
  function updateObserverMode() {
    const combined = document.querySelector('[name="observer-mode"]:checked').value === "combined";
    for (const section of document.querySelectorAll(".observer-cumulative,.observer-combined")) {
      section.hidden = section.classList.contains("observer-combined") !== combined;
      for (const control of section.querySelectorAll("input,select")) control.disabled = section.hidden;
    }
    // These controls affect individual replies only; retain their values when switching modes.
    const customHits = !combined && document.querySelector('[name="observer-hit-policy"]:checked').value === "custom";
    $("observer-custom-hits").hidden = !customHits;
    $("observer-minHits").disabled = !customHits;
    for (const key of ["showMarkers", "mask"]) {
      const control = $("observer-" + key);
      control.disabled = combined;
      control.closest("label").hidden = combined;
    }
  }
  document.querySelectorAll('[name="observer-mode"]').forEach(input => input.addEventListener("change", updateObserverMode));
  document.querySelectorAll('[name="observer-hit-policy"]').forEach(input => input.addEventListener("change", updateObserverMode));
  for (const key of ["reviewThreshold", "reviewConfidence"]) $("observer-" + key).oninput = updateObserverRanges;
  function collectObserver() {
    const value = { enabled: $("observer-enabled").checked, mode: document.querySelector('[name="observer-mode"]:checked').value, scope: document.querySelector('[name="observer-scope"]:checked').value };
    if (value.mode === "cumulative") {
      value.preset = document.querySelector('[name="observer-preset"]:checked').value;
      for (const key of ["threshold", "confidence"]) value[key] = Number($("observer-" + key).value) / 100;
      const hits = document.querySelector('[name="observer-hit-policy"]:checked').value;
      value.minHits = Number(hits === "custom" ? $("observer-minHits").value : hits);
    } else {
      for (const key of ["reviewThreshold", "reviewConfidence"]) value[key] = Number($("observer-" + key).value) / 100;
      for (const key of ["reviewMinReplies"]) value[key] = Number($("observer-" + key).value);
    }
    for (const key of ["skipFollowing", "showMarkers", "mask"]) value[key] = $("observer-" + key).checked;
    normalizeObserverSettings(value, state.settings.observer); return value;
  }
  $("observer-form").onsubmit = e => { e.preventDefault(); run(submitButton(e), async () => {
    await send("SAVE_SETTINGS", { value: { observer: collectObserver() } });
    drafts.clear("observer"); $("discard-observer").hidden = true;
    observerDirty = false; await refresh(); setLabel("observer-feedback", t("ui_saved"));
  }); };
  /** Collect only stance policy fields. */
  function collectStance() {
    return { preset: document.querySelector('[name="preset"]:checked').value, high: Number($("high").value) / 100, confidence: Number($("confidence").value) / 100, skipFollowing: $("skip-following").checked, maskEnabled: $("mask-enabled").checked, maskThreshold: Number($("maskThreshold").value) / 100, autoLoadDefault: $("auto-load-default").checked };
  }
  // Percentage entry is staged separately: Enter commits, Escape restores, blur cancels.
  for (const id of ["high", "confidence", "observer-threshold", "observer-confidence", "observer-reviewThreshold", "observer-reviewConfidence"]) {
    const output = $(id + "-out"), input = document.createElement("input");
    input.type = "number"; input.min = "1"; input.max = "100"; input.step = "1"; input.className = "percent-input"; input.hidden = true;
    input.dataset.i18nAriaLabel = "ui_percent_input"; input.setAttribute("aria-label", t("ui_percent_input")); output.after(input);
    output.tabIndex = 0; output.setAttribute("role", "button"); output.dataset.i18nTitle = "ui_percent_edit"; output.title = t("ui_percent_edit");
    const close = () => { input.value = $(id).value; input.hidden = true; output.hidden = false; };
    const open = () => { input.value = $(id).value; input.setCustomValidity(""); output.hidden = true; input.hidden = false; input.focus(); input.select(); };
    output.onclick = open;
    output.onkeydown = event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); open(); } };
    input.onkeydown = event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); output.focus(); }
      if (event.key === "Enter") {
        event.preventDefault(); event.stopPropagation();
        if (!input.value || !input.checkValidity()) { input.reportValidity(); return; }
        $(id).value = input.value; close(); $(id).dispatchEvent(new Event("input", { bubbles: true })); output.focus();
      }
    };
    input.onblur = close;
  }
  $("observer-advanced").onclick = () => run($("observer-advanced"), () => send("OPEN_RULE_EDITOR", { module: "observer", mode: document.querySelector('[name="observer-mode"]:checked').value }));
  let normalAccounts = [], normalLimit = 50, normalLoaded = false, normalFlight = null, normalReturnScroll = 0;
  function renderNormalAccounts() {
    const query = $("normal-search").value.trim().replace(/^@/, "").toLowerCase();
    const rows = normalAccounts.filter(r => `${r.handle} ${r.name}`.toLowerCase().includes(query));
    $("normal-count").hidden = !normalLoaded;
    setLabel("normal-count", t("ui_normal_count", normalAccounts.length));
    setLabel("normal-status", t("ui_normal_count", normalAccounts.length));
    $("normal-list").replaceChildren();
    for (const row of rows.slice(0, normalLimit)) {
      const line = el("div", "compact-row"), identity = el("div");
      identity.append(el("strong", "", row.name || `@${row.handle}`), el("p", "muted", `@${row.handle}`), el("p", "hint", t("ui_observer_actor", row.account)));
      line.classList.add("normal-account-row");
      line.append(el("span", "avatar", (row.name || row.handle || "?").slice(0, 1)), identity, actionButton(t("ui_normal_remove"), async () => {
        await send("OBSERVER_NORMAL_REMOVE", { account: row.account, userId: row.userId });
        normalAccounts = normalAccounts.filter(r => r.account !== row.account || r.userId !== row.userId); renderNormalAccounts();
      }));
      $("normal-list").append(line);
    }
    if (!rows.length) $("normal-list").append(el("p", "hint", t(query && normalAccounts.length ? "ui_observer_no_matches" : "ui_normal_empty")));
    $("normal-more").hidden = rows.length <= normalLimit;
  }
  /** Lazy, shared load: entering the secondary view never starts analysis or saves drafts. */
  function loadNormalAccounts() {
    if (normalFlight) return normalFlight;
    $("normal-list").setAttribute("aria-busy", "true");
    $("normal-search").disabled = true; $("normal-more").hidden = true;
    $("normal-retry").hidden = true; $("normal-list").replaceChildren();
    setLabel("normal-status", t("ui_loading"));
    normalFlight = send("OBSERVER_NORMAL_LIST").then(rows => {
      normalAccounts = rows; normalLoaded = true; normalLimit = 50; renderNormalAccounts();
    }).catch(error => {
      setLabel("normal-status", error.message); $("normal-retry").hidden = false;
    }).finally(() => {
      normalFlight = null; $("normal-search").disabled = false;
      $("normal-list").setAttribute("aria-busy", "false");
    });
    return normalFlight;
  }
  $("normal-accounts").onclick = () => {
    normalReturnScroll = window.scrollY;
    tab("normal-accounts"); window.scrollTo(0, 0); $("normal-title").focus({ preventScroll: true });
  };
  $("normal-back").onclick = () => {
    tab("settings"); settingsTab("observer");
    requestAnimationFrame(() => { window.scrollTo(0, normalReturnScroll); $("normal-accounts").focus({ preventScroll: true }); });
  };
  $("normal-retry").onclick = () => { void loadNormalAccounts(); };
  $("normal-search").addEventListener("input", e => { e.stopPropagation(); normalLimit = 50; renderNormalAccounts(); });
  $("normal-more").onclick = () => { normalLimit += 50; renderNormalAccounts(); };
  $("export").onclick = () => run($("export"), async () => { const data = await send("EXPORT"); const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })); const link = el("a"); link.href = url; link.download = `block-sb-${new Date().toISOString().slice(0, 10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 2000); });
  $("clear-finished").onclick = () => modal(t("ui_clear_canceled_records"), t("ui_only_unblocked_or_canceled_local_records_will_be_deleted_active"), async () => { await send("CLEAR_FINISHED"); await refresh(); }, t("ui_clear_records"));

  async function refresh() {
    if (loading) { reloadAgain = true; return; }
    loading = true;
    try {
      const previousRevision = state?.settings.analysisRevision;
      const requestedView = currentTab;
      const boot = globalThis.blockSBInitialSnapshot;
      delete globalThis.blockSBInitialSnapshot;
      const initial = boot ? await boot : null;
      state = initial?.ok ? initial.data : await send("SNAPSHOT", { view: ["normal-accounts", "model"].includes(requestedView) ? "settings" : requestedView });
      loadedView = initial?.ok ? "settings" : requestedView;
      if (loadedView !== currentTab) reloadAgain = true;
      await globalThis.BlockSBI18n.setLanguage(state.settings.language || "auto");
      $("observer-modes-help").href = `modes.html?language=${encodeURIComponent(state.settings.language || "auto")}`;
      const localeChanged = localizedLocale !== globalThis.BlockSBI18n.locale;
      if (localeChanged) {
        localizeDocument(document); localizedLocale = globalThis.BlockSBI18n.locale;
        if (normalLoaded && !normalFlight) renderNormalAccounts();
      }
      document.body.dataset.reduceMotion = String(state.settings.reducedMotion !== false);
      $("custom-filters-enabled").checked = state.settings.customFiltersEnabled !== false;
      $("custom-filters-enabled").title = t("ui_custom_filters_toggle_help");
      if (currentTab === "name-rules") updateSubscriptions(state.filterSubscriptions || []);
      setLabel("white-count", String(state.whitelist.length));
      // Draft values survive locale changes; their status text should follow the new locale.
      if (localeChanged) for (const [id, dirty] of [["settings-feedback", settingsDirty], ["general-feedback", generalDirty], ["observer-feedback", observerDirty], ["model-feedback", modelDirty]]) {
        if (dirty) {
          if (id === "model-feedback") setModelFeedback(t("ui_draft_retained"), "draft");
          else $(id).textContent = t("ui_draft_retained");
        }
      }
      setLabel("reveal-key", $("api-key").type === "password" ? t("ui_show") : t("ui_hide"));
      if (previousRevision !== state.settings.analysisRevision && !modelDirty) modelLoaded = false;
      setLabel("global-pause", state.settings.paused ? t("resume") : t("pause"));
      $("global-pause").title = t("ui_pause_scope");
      $("service-settings").hidden = !state.modelError;
      $("onboarding").hidden = state.settings.configured || ["settings", "name-rules", "normal-accounts", "model"].includes(currentTab);
      $("shared-legal-notice").hidden = !(sharedOnly && state.settings.needsOnboarding);
      $("service-error").hidden = !(state.queueError || state.queueNotice || state.modelError);
      setLabel("service-error-text", [state.modelError, state.queueError, state.queueNotice].filter(Boolean).map(value => String(value)).join(" "));
      const savedFormat = state.settings.apiFormat || DEFAULT_API_FORMAT;
      const savedDisplay = resolvedSavedModel(state.settings);
      setLabel("connection-model", `${apiFormatLabel(savedFormat)} · ${savedDisplay.model}`);
      const statusLabel = state.settings.configured ? t("ui_observer_connected") : t("ui_not_connected");
      const statusClass = `status ${state.settings.configured ? "connected" : ""}`;
      setLabel("key-status", statusLabel); $("key-status").className = statusClass;
      setLabel("model-status", statusLabel); $("model-status").className = statusClass;
      $("remove-key").hidden = !state.settings.configured;
      setLabel("key-mask", state.settings.configured ? "••••••••••••••••" : "—");
      if (!modelDraftChecked) {
        modelDraftChecked = true;
        restoreModelLocalDraft();
        void restoreModelSessionKey();
      }
      if (!modelLoaded && !modelDirty) {
        const formatRadio = document.querySelector(`[name="api-format"][value="${savedDisplay.format}"]`);
        if (formatRadio) formatRadio.checked = true;
        activeApiFormat = savedDisplay.format;
        $("api-endpoint").value = savedDisplay.endpoint;
        $("model").value = savedDisplay.model;
        formatInputs[savedDisplay.format] = { endpoint: savedDisplay.endpoint, model: savedDisplay.model };
        syncApiPlaceholders(savedDisplay.format);
        modelLoaded = true;
      }
      const probabilityLabel = customRuleEnabled(state.settings) ? t("match_probability") : t("support_probability");
      document.querySelectorAll(".probability-label").forEach(n => setNodeText(n, probabilityLabel));
      updateMaskRange();
      updateKeyRequirement();
      if (currentTab === "history") {
      const accounts = [...new Set([...state.history.filter(stanceHistory).map(h => h.account), ...state.sessions.map(s => s.account), ...(account ? [account] : [])])].sort();
      const options = $("account-filter"); options.replaceChildren(new Option(t("ui_all_accounts"), ""), ...accounts.map(a => new Option(`@${a}`, a))); options.value = account;
      }
      if (!settingsDirty) {
        $("maskThreshold").max = 100;
        for (const key of ["high", "confidence", "maskThreshold"]) { $(key).value = Math.round(state.settings[key] * 100); if (key !== "maskThreshold") setLabel(key + "-out", `${$(key).value}%`); }
        $("skip-following").checked = state.settings.skipFollowing; $("mask-enabled").checked = state.settings.maskEnabled; $("auto-load-default").checked = !!state.settings.autoLoadDefault; updateMaskRange();
        document.querySelector(`[name="preset"][value="${state.settings.preset}"]`).checked = true;
      }
      if (!generalDirty) {
        $("language").value = state.settings.language || "auto"; $("cache-limit").value = state.settings.cacheLimit; $("reduced-motion").checked = state.settings.reducedMotion;
        $("block-hidden-text").checked = !!state.settings.blockHiddenText;
        document.querySelector(`[name="animation-effect"][value="${state.settings.animationEffect === "particles" ? "particles" : "fly"}"]`).checked = true;
      }
      setLabel("cache-summary", t("ui_cache_summary", state.settings.cacheLimit, 30));
      if (!observerDirty) {
        const config = state.settings.observer;
        document.querySelector(`[name="observer-mode"][value="${config.mode === "combined" ? "combined" : "cumulative"}"]`).checked = true;
        for (const key of ["reviewMinReplies"]) $("observer-" + key).value = config[key] ?? 3;
        for (const key of ["reviewThreshold", "reviewConfidence"]) $("observer-" + key).value = Math.round((config[key] ?? ({reviewThreshold:.9,reviewConfidence:.8}[key])) * 100);
        document.querySelector(`[name="observer-preset"][value="${config.preset}"]`).checked = true;
        for (const key of ["threshold", "confidence"]) $("observer-" + key).value = Math.round(config[key] * 100);
        updateObserverRanges();
        $("observer-enabled").checked = !!config.enabled;
        document.querySelector(`[name="observer-scope"][value="${config.scope === "all" ? "all" : "blue"}"]`).checked = true;
        $("observer-minHits").value = config.minHits;
        document.querySelector(`[name="observer-hit-policy"][value="${[1, 2].includes(config.minHits) ? config.minHits : "custom"}"]`).checked = true;
        for (const key of ["skipFollowing", "showMarkers", "mask"]) $("observer-" + key).checked = !!config[key];
      }
      if (!draftsRestored) {
        draftsRestored = true;
        for (const [group, [formId]] of Object.entries(draftGroups)) if (drafts.restore(group, $(formId))) markDraft(group);
        updateMaskRange(); updateObserverRanges();
        for (const id of ["high", "confidence"]) setLabel(id + "-out", `${$(id).value}%`);
      }
      updateObserverMode();
      if (currentTab === "history") renderHistory();
      if (currentTab === "whitelist") renderWhitelist();
      if (currentTab === "observer") renderObservers();
      if (currentTab === "name-rules") renderNameRules();
      if (currentTab === "dashboard") renderDashboard(state);
      if (!onboardingOpened) {
        if (guide.hasDraft()) { onboardingOpened = true; guide.resume(); }
        else if (state.settings.needsOnboarding) { onboardingOpened = true; guide.open(); }
      }
      setLabel("global-state-label", t(state.settings.paused ? "ui_paused" : state.modelError || state.queueError ? "ui_needs_attention" : "dash_running"));
      $("global-state").dataset.paused = String(state.settings.paused);
      setLabel("observer-mode-label", t(state.settings.observer.mode === "combined" ? "ui_mode_combined" : "ui_mode_cumulative"));
      if (!seedLoaded && params.has("seed") && loadedView === "name-rules") {
        seedLoaded = true;
        const seed = await send("FILTER_SEED_GET", { token: params.get("seed") });
        await updateFilterEditor.seed(seed);
        params.delete("seed");
        const cleanUrl = new URL(location.href); cleanUrl.searchParams.delete("seed"); history.replaceState(null, "", cleanUrl);
      }
    } catch (e) { toast(e.message); }
    finally { loading = false; if (reloadAgain) { reloadAgain = false; clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 0); } }
  }
  chrome.runtime.onMessage.addListener(m => { if (m?.type === "STATE_CHANGED") { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 150); } });
  const renderDashboard = mountDashboard({ send, refresh, navigate: tab, showRecord: detail, toast, undoRecord: async (h, module) => {
    if (["pending", "running"].includes(h.status)) { await send(module === "stance" ? "CANCEL_JOB" : "UNDO", { id: h.id, module }); await refresh(); }
    else undo(h, module);
  } });
  tab(currentTab); settingsTab(["general", "observer", "support"].includes(params.get("section")) ? params.get("section") : ["general", "observer", "support"].includes(remembered?.section) ? remembered.section : "general"); void refresh();
})();
