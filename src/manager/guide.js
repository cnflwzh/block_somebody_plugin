import { LEGAL_VERSION, LEGAL_SECTIONS } from "../lib/legal.js";
import { API_FORMATS, API_PRESETS, DEFAULT_API_FORMAT, DEFAULT_ENDPOINT, LEGACY_DEFAULT_MODELS, normalizeEndpoint } from "../lib/core.js";
const COMPLETED = "blocksb.setup.completed.v1";
const SETUP_DRAFT_KEY = "blocksb.setup-draft.v1";
const SETUP_KEY_DRAFT_KEY = "blocksb.setup-key-draft.v1";
const DRAFT_TTL = 30 * 60 * 1000;
/** Setup writes model configuration on Connect and selected policies on Finish.
 * Secrets are transient and buffered only in session memory when the popup closes mid-setup. */
export function mountGuide({ t, getSettings, onConnect, onSave, onAccept, showBanner = true, sharedOnly = false }) {
  const lastStep = sharedOnly ? 0 : 4;
  const stepKeys = sharedOnly ? ["legal_step", "setup_connect"] : ["legal_step", "setup_connect", "ui_observer_title", "block_history", "ui_display_animation", "setup_confirm"];
  const node = (tag, cls = "", text = "") => { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
  const btn = (key, fn, cls = "subtle") => { const b = node("button", cls, t(key)); b.type = "button"; b.onclick = fn; return b; };
  const dialog = node("dialog", "bs-setup"), title = node("h2"), count = node("span", "muted");
  title.id = "setup-title"; dialog.setAttribute("aria-labelledby", title.id);
  const header = node("div", "bs-setup-header"), body = node("form"), footer = node("div", "bs-setup-footer"), error = node("p", "record-error");
  error.setAttribute("role", "alert");
  // Expand collapsed details before native validation tries to focus a hidden input.
  body.addEventListener("invalid", event => {
    let parent = event.target.parentElement;
    while (parent && parent !== body) { if (parent.tagName === "DETAILS") parent.open = true; parent = parent.parentElement; }
  }, true);
  const close = btn("ui_close", () => dismiss(false)), back = btn("guide_previous", () => { capture(); step--; render(-1); });
  const skip = btn("guide_skip", () => dismiss(true), "text-button");
  const next = node("button", "primary"); next.type = "submit";
  const steps = node("ol", "setup-steps");
  header.append(title, close); footer.append(skip, back, count, next); dialog.append(header, steps, body, error); document.body.append(dialog);
  let step = 0, busy = false, values, fields = {}, notice, focus;
  const animations = new Set(), timers = new Set();
  let sceneVersion = 0;
  const reduced = () => getSettings().reducedMotion && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function stopAnimations() { sceneVersion++; for (const timer of timers) clearTimeout(timer); timers.clear(); for (const a of animations) a.cancel(); animations.clear(); }
  function motion(el, frames, duration = 600) {
    const a = el.animate(frames, { duration: reduced() ? 1 : duration, easing: "ease-in-out", fill: "forwards" });
    animations.add(a); a.finished.catch(() => {}); return a;
  }
  function later(fn, ms) { const version = sceneVersion, timer = setTimeout(() => { timers.delete(timer); if (version === sceneVersion && dialog.open && !document.hidden) fn(); }, ms); timers.add(timer); }
  const completed = () => { try { localStorage.setItem(COMPLETED, "1"); } catch {} notice?.remove(); };
  const clearSecret = () => { if (fields.key) fields.key.value = ""; };
  const saveSessionKey = value => {
    try {
      const api = globalThis.chrome?.storage?.session;
      if (!api) return;
      if (value) void api.set({ [SETUP_KEY_DRAFT_KEY]: { value: String(value).slice(0, 500), updatedAt: Date.now() } }).catch(() => {});
      else void api.remove(SETUP_KEY_DRAFT_KEY).catch(() => {});
    } catch { /* Session draft storage is optional. */ }
  };
  const clearSessionKey = () => saveSessionKey("");
  const readLocalDraft = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(SETUP_DRAFT_KEY) || "null");
      if (!raw || !Number.isFinite(raw.updatedAt) || Date.now() - raw.updatedAt > DRAFT_TTL) {
        if (raw) localStorage.removeItem(SETUP_DRAFT_KEY);
        return null;
      }
      if (!Number.isInteger(raw.step) || raw.step < 0 || raw.step > 4 || !raw.values || typeof raw.values !== "object") return null;
      if (sharedOnly && raw.step > lastStep) return null;
      return raw;
    } catch { return null; }
  };
  const clearDraft = () => {
    try { localStorage.removeItem(SETUP_DRAFT_KEY); } catch { /* Storage unavailable. */ }
    clearSessionKey();
  };
  const saveDraft = () => {
    if (step < 0 || !values) return;
    if (step === 0 && fields.endpoint && fields.model && fields.apiFormat) {
      values.apiFormat = fields.apiFormat.value;
      values.endpoint = fields.endpoint.value.slice(0, 2048);
      values.model = fields.model.value.slice(0, 100);
      values.formatInputs = values.formatInputs || {};
      values.formatInputs[values.apiFormat] = { endpoint: values.endpoint, model: values.model };
    }
    try {
      localStorage.setItem(SETUP_DRAFT_KEY, JSON.stringify({ step, values, updatedAt: Date.now() }));
    } catch { /* Keep in-memory state if storage is unavailable. */ }
  };
  function dismiss(done) { if (busy) return; clearSecret(); stopAnimations(); clearDraft(); dialog.close(); if (done && !sharedOnly) completed(); focus?.focus(); }
  dialog.addEventListener("cancel", e => { e.preventDefault(); dismiss(false); });
  window.addEventListener("pagehide", () => { clearSecret(); stopAnimations(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopAnimations(); });
  function field(key, label, type, value) {
    const row = node("label", "bs-setup-field", t(label)), input = node("input"); input.type = type; input.value = value || "";
    input.autocomplete = "off"; input.spellcheck = false; fields[key] = input; row.append(input); return row;
  }
  function select(key, label, choices, value) {
    if (["apiFormat", "preset", "observerPreset", "scope", "animationEffect", "mode", "minHitsChoice"].includes(key)) {
      const row = node("div", "compact-row setup-choice-row"), group = node("div", "segments"); group.style.setProperty("--choice-count", choices.length); row.append(node("span", "", t(label)), group);
      for (const [id, text] of choices) { const item = node("label"), input = node("input"); input.type = "radio"; input.name = "setup-" + key; input.value = id; input.checked = id === value; item.append(input, node("span", "", t(text))); group.append(item); }
      Object.defineProperty(group, "value", { get: () => group.querySelector("input:checked")?.value || value });
      fields[key] = group; return row;
    }
    const row = node("label", "compact-row", t(label)), input = node("select");
    for (const [id, text] of choices) { const o = node("option", "", t(text)); o.value = id; input.append(o); }
    input.value = value; fields[key] = input; row.append(input); return row;
  }
  function capture() {
    if (step === 0 && fields.apiFormat && fields.endpoint && fields.model) {
      values.apiFormat = fields.apiFormat.value;
      values.endpoint = fields.endpoint.value;
      values.model = fields.model.value;
      values.formatInputs = values.formatInputs || {};
      values.formatInputs[values.apiFormat] = { endpoint: values.endpoint, model: values.model };
    }
    if (step === 1) { for (const key of ["scope", "observerPreset", "mode"]) values[key] = fields[key].value; values.enabled = fields.enabled.checked; values.minHits = Number(fields.minHitsChoice.value === "custom" ? fields.minHits.value : fields.minHitsChoice.value); values.skipFollowing = fields.skipFollowing.checked; }
    if (step === 2) values.preset = fields.preset.value;
    if (step === 3) values.animationEffect = fields.animationEffect.value;
    saveDraft();
  }
  const policies = [["careful", "ui_cautious"], ["balanced", "ui_balanced"], ["active", "ui_aggressive"], ["custom", "ui_custom"]];
  /** Match the real X thread and extension controls; only sample DOM is changed. */
  function demo(page, autoRemove = false) {
    const stage = node("section", "setup-demo"), toolbar = node("div", "setup-demo-toolbar");
    toolbar.append(node("span", "muted", t("setup_demo")), btn("guide_replay", () => { stopAnimations(); stage.replaceWith(demo(page, autoRemove)); }, "text-button")); stage.append(toolbar);
    const screen = node("div", "guide-x-screen"); stage.append(screen);
    const heading = node("div", "guide-x-heading", "←  " + t("setup_x_post")); screen.append(heading);
    function tweet(handle, text, root = false) {
      const row = node("article", "guide-x-tweet" + (root ? " guide-x-root" : ""));
      const avatar = node("span", "guide-x-avatar", handle.slice(0, 1).toUpperCase()), content = node("div", "guide-x-content"), line = node("div", "guide-x-author");
      line.append(node("strong", "", handle), node("span", "muted", "@" + handle + " · 1h"));
      content.append(line, node("p", "guide-x-text", text));
      const icons = node("div", "guide-x-actions"); icons.setAttribute("aria-hidden", "true");
      // Same stroke-based icon style as the X action row.
      for (const path of ["M20 11a8 8 0 0 1-8 8H5l-3 3V11a9 9 0 0 1 18 0Z", "m5 7 3-3 3 3M8 4v13h10m1 0-3 3-3-3M16 20V7H6", "M12 20 3 11C-2 3 8 0 12 6c4-6 14-3 9 5Z", "M5 20V12m7 8V4m7 16V8"]) { const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"); icon.setAttribute("viewBox", "0 0 24 24"); const p = document.createElementNS(icon.namespaceURI, "path"); p.setAttribute("d", path); icon.append(p); icons.append(icon); }
      content.append(icons); row.append(avatar, content); return { row, line, content };
    }
    const original = tweet("example", t(page >= 2 ? "setup_stance_original" : "setup_original_text"), true); screen.append(original.row);
    const more = btn("setup_demo_menu", () => { menu.hidden = !menu.hidden; more.setAttribute("aria-expanded", String(!menu.hidden)); }, "guide-x-more");
    more.setAttribute("aria-label", t("ui_reply_actions")); more.setAttribute("aria-expanded", "false"); original.line.append(more);
    const menu = node("div", "guide-x-menu"); menu.hidden = true; screen.append(menu);
    menu.append(node("div", "guide-x-menu-native", t("setup_native_block")));
    const slot = node("div", "setup-demo-slot"), reply = tweet("reader", t(page >= 2 ? "setup_stance_support" : "setup_sample_text")), card = reply.row;
    slot.append(card); screen.append(slot);
    const following = tweet("visitor", t(page >= 2 ? "setup_stance_oppose" : "setup_other_reply")); screen.append(following.row);
    const tools = node("span", "guide-x-tools"); tools.hidden = page === 2;
    const probability = btn("agreement_probability", () => { panel.hidden = !panel.hidden; }, "text-button"); probability.textContent = t(page === 1 ? "observer_category_ai_generated" : "agreement_probability") + " 96%";
    const manual = btn("ui_block", remove, "text-button"); tools.append(probability, manual); reply.line.append(tools);
    const panel = node("section", "guide-probability-panel"); panel.hidden = true; screen.append(panel);
    panel.append(node("strong", "", t("ui_view_probabilities_by_option")));
    const labels = page === 1 ? ["observer_category_ai_generated", "observer_category_human_like", "observer_category_uncertain"] : ["category_support", "category_oppose", "category_uncertain"];
    [96, 3, 1].forEach((score, index) => {
      const option = node("div", "guide-probability-option"), label = node("div", "guide-probability-label"); label.append(node("span", "", t(labels[index])), node("strong", "", score + "%"));
      const bar = node("div", "guide-probability-bar"), fill = node("div", "guide-probability-fill"); fill.style.width = score + "%"; fill.style.background = ["#1d9bf0", "#00ba7c", "#c27c00"][index]; bar.append(fill);
      if (!index) { const marker = node("i", "guide-probability-threshold"); marker.style.left = "92%"; bar.append(marker); }
      option.append(label, bar); panel.append(option);
    });
    panel.append(node("small", "muted", t("setup_threshold_note")));
    probability.onmouseenter = probability.onfocus = () => { panel.hidden = false; };
    probability.onmouseleave = probability.onblur = () => { panel.hidden = true; };
    const dock = node("div", "guide-x-dock"), trash = btn("", () => { history.hidden = !history.hidden; }, "guide-x-trash");
    trash.setAttribute("aria-label", t("ui_block_s_b_block_history"));
    trash.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7M14 10v7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    dock.append(trash, node("span", "guide-x-dock-icon", "Grok"), node("span", "guide-x-dock-icon", "◯")); screen.append(dock);
    const history = node("div", "guide-demo-history"); history.hidden = true; history.append(node("strong", "", t("block_history")), node("p", "", "@reader"), btn("ui_quick_undo", () => { stopAnimations(); stage.replaceWith(demo(page)); }, "text-button")); screen.append(history);
    const undo = node("div", "guide-quick-undo"); undo.hidden = true; undo.append(node("span", "", t("ui_quick_undo_preview_count", 1)), btn("ui_quick_undo", () => { stopAnimations(); stage.replaceWith(demo(page)); }, "text-button")); stage.append(undo);
    const progress = node("p", "setup-demo-progress"); stage.append(progress);
    let removing = false;
    function remove() {
      if (removing) return; removing = true; panel.hidden = true; mask.hidden = true;
      const height = slot.getBoundingClientRect().height; slot.style.height = height + "px";
      const from = card.getBoundingClientRect(), to = trash.getBoundingClientRect();
      // Animate a clone so the original position is blank throughout the flight.
      const ghost = card.cloneNode(true); ghost.classList.add("guide-x-ghost"); ghost.style.width = from.width + "px"; ghost.style.left = slot.offsetLeft + "px"; ghost.style.top = slot.offsetTop + "px"; screen.append(ghost); card.style.visibility = "hidden";
      if (values?.animationEffect === "particles" && !reduced()) for (let i = 0; i < 20; i++) { const p = node("span", "setup-particle"); slot.append(p); motion(p, [{ opacity: 1 }, { opacity: 0, transform: "translate(" + (i % 7 - 3) * 25 + "px," + (-20-i*4) + "px)" }]); }
      motion(ghost, values?.animationEffect === "particles" ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1 }, { opacity: 0, transform: "translate(" + (to.x-from.x-from.width/2) + "px," + (to.y-from.y) + "px) scale(.05)" }]);
      later(() => { ghost.remove(); motion(slot, [{ height: height + "px" }, { height: "0px" }], 300); undo.hidden = false; }, reduced() ? 20 : 620);
    }
    const mask = node("div", "guide-x-mask"); mask.hidden = page !== 3; mask.append(node("span", "", t("ui_auto_hidden", t("support_probability"), 85)), btn("ui_show_reply", () => { mask.hidden = true; }, "text-button")); card.append(mask);
    const start = btn("", () => { menu.hidden = true; tools.hidden = false; progress.textContent = t("setup_model_analysis"); later(remove, 900); }, "guide-menu-start"); start.textContent = t("ui_block_and_agreeing_repliers", "example"); menu.append(start);
    if (page === 1) {
      for (let n = 1; n <= 3; n++) later(() => { progress.textContent = t("setup_demo_evidence", n); motion(card, [{ opacity: .4 }, { opacity: 1 }], 250); if (n === 3) later(remove, 700); }, n*1000);
    } else if (page === 2) {
      later(() => motion(more, [{ boxShadow: "0 0 0 0 transparent" }, { boxShadow: "0 0 0 4px var(--blue-soft)" }], 400), 250);
    } else if (autoRemove) later(remove, 200);
    return stage;
  }
  function render(direction = 1) {
    stopAnimations();
    clearSecret(); fields = {}; error.textContent = ""; body.replaceChildren();
    steps.replaceChildren();
    stepKeys.forEach((key, index) => { const item = node("li", index === step + 1 ? "active" : index < step + 1 ? "complete" : ""); item.append(node("span", "", String(index + 1)), node("small", "", t(key))); steps.append(item); });
    skip.hidden = step === -1;
    if (step === -1) {
      title.textContent = t("legal_title"); count.textContent = `1 / ${stepKeys.length}`; back.hidden = true;
      next.textContent = t("legal_continue");
      const notice = node("div", "legal-notice");
      for (const key of LEGAL_SECTIONS) {
        const section = node("section"); section.append(node("h3", "", t(key + "_title")), node("p", "", t(key))); notice.append(section);
      }
      const license = node("details", "legal-license"), licenseTitle = node("summary", "", t("legal_full_license"));
      const full = node("pre"); full.tabIndex = 0; let loaded = false;
      license.append(licenseTitle, full); license.ontoggle = async () => {
        if (!license.open || loaded) return;
        try { const response = await fetch(chrome.runtime.getURL("LICENSE")); if (!response.ok) throw new Error(); full.textContent = await response.text(); loaded = true; }
        catch { full.textContent = t("legal_load_failed"); }
      };
      notice.append(license); body.append(notice);
      const checkbox = node("input"); checkbox.type = "checkbox"; checkbox.required = true; checkbox.checked = getSettings().legalAcceptance?.version === LEGAL_VERSION;
      fields.accept = checkbox; const consent = node("label", "legal-consent"); consent.append(checkbox, node("span", "", t("legal_acknowledge"))); body.append(consent);
      next.disabled = !checkbox.checked; checkbox.onchange = () => { next.disabled = !checkbox.checked; };
      body.append(footer); checkbox.focus(); return;
    }
    next.disabled = false;
    title.textContent = t(["setup_connect", "ui_observer_settings", "ui_support_settings", "ui_display_animation", "setup_confirm"][step]); count.textContent = `${step + 2} / ${stepKeys.length}`; back.hidden = false;
    next.textContent = t(step === lastStep ? (step === 0 && !getSettings().configured ? "ui_save_and_connect" : "setup_finish") : step === 0 && !getSettings().configured ? "setup_connect_next" : "guide_next");
    body.append(node("p", "setup-page-description", t(["setup_connect_description", "setup_auto_hint", "setup_manual_stance", "setup_display_description", "setup_finish_description"][step])));
    if (step > 0 && step < 4) body.append(demo(step));
    if (step === 0) {
      const current = getSettings(), currentFormat = API_FORMATS.includes(current.apiFormat) ? current.apiFormat : DEFAULT_API_FORMAT;
      const resolvedDefaultModel = format => {
        const preset = API_PRESETS[format] || API_PRESETS[DEFAULT_API_FORMAT];
        if (format === currentFormat && current.model && !(!current.configured && LEGACY_DEFAULT_MODELS.includes(current.model) && (!current.endpoint || current.endpoint === DEFAULT_ENDPOINT))) {
          return current.model;
        }
        return preset.model;
      };
      const resolvedDefaultEndpoint = format => format === currentFormat && current.endpoint ? current.endpoint : (API_PRESETS[format] || API_PRESETS[DEFAULT_API_FORMAT]).endpoint;
      let activeFormat = API_FORMATS.includes(values.apiFormat) ? values.apiFormat : currentFormat;
      const formatInputs = values.formatInputs && typeof values.formatInputs === "object" ? values.formatInputs : {};
      const activeEndpoint = typeof values.endpoint === "string" && values.endpoint ? values.endpoint : (formatInputs[activeFormat]?.endpoint || resolvedDefaultEndpoint(activeFormat));
      const activeModel = typeof values.model === "string" && values.model ? values.model : (formatInputs[activeFormat]?.model || resolvedDefaultModel(activeFormat));
      const activePreset = API_PRESETS[activeFormat] || API_PRESETS[DEFAULT_API_FORMAT];
      formatInputs[activeFormat] = { endpoint: activeEndpoint, model: activeModel };
      values.formatInputs = formatInputs;
      if (current.configured) body.append(node("p", "bs-setup-connected", t("ui_saved_and_connected")));
      body.append(select("apiFormat", "ui_api_format", [["jev", "ui_api_format_jev"], ["openai_decisions", "ui_api_format_openai_decisions"]], activeFormat));
      const keyRow = node("div", "bs-setup-field"), keyLabel = node("label", "", t("api_key")), keyAction = node("div", "input-action"), keyInput = node("input");
      keyInput.id = "setup-api-key"; keyLabel.htmlFor = keyInput.id;
      keyInput.type = "password"; keyInput.autocomplete = "off"; keyInput.spellcheck = false; keyInput.maxLength = 500;
      const reveal = btn("ui_show", () => {
        const show = keyInput.type === "password"; keyInput.type = show ? "text" : "password"; reveal.textContent = t(show ? "ui_hide" : "ui_show");
      });
      keyAction.append(keyInput, reveal); keyRow.append(keyLabel, keyAction); fields.key = keyInput; body.append(keyRow);
      const advanced = node("details"), summary = node("summary", "", t("setup_endpoint_model")); advanced.append(summary);
      advanced.append(field("endpoint", "ui_api_endpoint", "url", activeEndpoint), field("model", "ui_model", "text", activeModel));
      fields.endpoint.required = true; fields.endpoint.maxLength = 2048; fields.endpoint.placeholder = activePreset.endpoint;
      fields.model.required = true; fields.model.maxLength = 100; fields.model.placeholder = activePreset.model;
      const updateKeyRequirement = () => {
        let changedOrigin = false;
        try { changedOrigin = new URL(normalizeEndpoint(fields.endpoint.value)).origin !== new URL(current.endpoint || DEFAULT_ENDPOINT).origin; } catch { /* Native/backend validation reports invalid URLs. */ }
        fields.key.required = !current.configured || changedOrigin;
        fields.key.placeholder = t(changedOrigin ? "ui_enter_this_service_s_api_key" : current.configured ? "ui_leave_blank_to_keep_the_saved_key" : "ui_enter_api_key");
      };
      fields.apiFormat.onchange = () => {
        formatInputs[activeFormat] = { endpoint: fields.endpoint.value, model: fields.model.value };
        const nextFormat = fields.apiFormat.value, nextPreset = API_PRESETS[nextFormat] || API_PRESETS[DEFAULT_API_FORMAT];
        activeFormat = nextFormat;
        const remembered = formatInputs[nextFormat];
        if (remembered) {
          fields.endpoint.value = remembered.endpoint;
          fields.model.value = remembered.model;
        } else if (current.configured && nextFormat === currentFormat) {
          fields.endpoint.value = current.endpoint || nextPreset.endpoint;
          fields.model.value = current.model || nextPreset.model;
        } else {
          fields.endpoint.value = nextPreset.endpoint;
          fields.model.value = nextPreset.model;
        }
        formatInputs[nextFormat] = { endpoint: fields.endpoint.value, model: fields.model.value };
        fields.endpoint.placeholder = nextPreset.endpoint; fields.model.placeholder = nextPreset.model;
        updateKeyRequirement();
        saveDraft();
      };
      fields.key.oninput = () => { saveSessionKey(fields.key.value); };
      fields.endpoint.oninput = () => { formatInputs[activeFormat] = { endpoint: fields.endpoint.value, model: fields.model.value }; updateKeyRequirement(); saveDraft(); };
      fields.model.oninput = () => { formatInputs[activeFormat] = { endpoint: fields.endpoint.value, model: fields.model.value }; saveDraft(); };
      updateKeyRequirement();
      body.append(advanced);
      void globalThis.chrome?.storage?.session?.get?.(SETUP_KEY_DRAFT_KEY).then(result => {
        const savedKey = result?.[SETUP_KEY_DRAFT_KEY];
        if (!savedKey || typeof savedKey.value !== "string" || Date.now() - savedKey.updatedAt > DRAFT_TTL) {
          if (savedKey) clearSessionKey();
          return;
        }
        if (dialog.open && step === 0 && fields.key === keyInput && !keyInput.value) {
          keyInput.value = savedKey.value.slice(0, 500);
          updateKeyRequirement();
        }
      }).catch(() => {});
    } else if (step === 1) {
      const row = node("label", "switch-row", t("setup_auto_observe")), toggle = node("input"); toggle.type = "checkbox"; toggle.checked = values.enabled; toggle.setAttribute("role", "switch"); fields.enabled = toggle; row.append(toggle); body.append(row);
      body.append(select("scope", "ui_observer_scope", [["blue", "ui_observer_blue"], ["all", "ui_observer_all"]], values.scope));
      body.append(select("mode", "ui_observer_mode", [["cumulative", "ui_mode_cumulative"], ["combined", "ui_mode_combined"]], values.mode));
      const countChoice = select("minHitsChoice", "ui_observer_conditions", [["1","ui_hits_one"],["2","ui_hits_two"],["custom","ui_custom"]], [1,2].includes(values.minHits) ? String(values.minHits) : "custom"); body.append(countChoice);
      const customCount = field("minHits", "ui_observer_hits", "number", values.minHits); fields.minHits.min = "1"; fields.minHits.max = "100"; body.append(customCount);
      const followingRow = node("label", "switch-row", t("ui_skip_following")), following = node("input"); following.type="checkbox"; following.setAttribute("role","switch"); following.checked=values.skipFollowing; fields.skipFollowing=following; followingRow.append(following); body.append(followingRow);
      const policy = select("observerPreset", "ui_detection_policy", policies, values.observerPreset); policy.hidden = values.mode === "combined"; body.append(policy);
      const updateMode = () => { policy.hidden = fields.mode.value === "combined"; countChoice.hidden = fields.mode.value === "combined"; customCount.hidden = fields.mode.value === "combined" || fields.minHitsChoice.value !== "custom"; fields.minHits.disabled = customCount.hidden; };
      fields.mode.onchange = () => { updateMode(); capture(); }; fields.minHitsChoice.onchange = () => { updateMode(); capture(); }; updateMode();
      body.onchange = body.oninput = () => { if (step > 0 && step < 4) capture(); };

    } else if (step === 2) {
      body.append(select("preset", "ui_support_settings", policies, values.preset));
      body.onchange = () => capture();

    } else if (step === 3) {
      body.append(select("animationEffect", "ui_delete_effect", [["fly", "ui_fly_to_trash"], ["particles", "ui_particle_dissolve"]], values.animationEffect));
      fields.animationEffect.onchange = () => { capture(); stopAnimations(); body.querySelector(".setup-demo").replaceWith(demo(3, true)); };
    } else {
      const row = (label, value) => { const r = node("div", "compact-row"); r.append(node("span", "", t(label)), node("strong", "", value)); body.append(r); };
      row("setup_auto_observe", t(values.enabled ? "setup_on" : "setup_off"));
      row("ui_observer_mode", t(values.mode === "combined" ? "ui_mode_combined" : "ui_mode_cumulative"));
      if (values.mode !== "combined") row("ui_observer_settings", t(policies.find(p => p[0] === values.observerPreset)[1]));
      row("ui_support_settings", t(policies.find(p => p[0] === values.preset)[1]));
      row("ui_delete_effect", t(values.animationEffect === "particles" ? "ui_particle_dissolve" : "ui_fly_to_trash"));
    }
    body.append(footer); body.querySelector("input,select,button")?.focus();
    if (!(getSettings().reducedMotion && matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      const animation = body.animate([{ opacity: .4, transform: `translateX(${direction * 12}px)` }, { opacity: 1, transform: "translateX(0)" }], { duration: 180, easing: "ease-out" });
      animations.add(animation); animation.finished.then(() => animations.delete(animation), () => animations.delete(animation));
    }
  }
  body.onsubmit = async event => {
    event.preventDefault(); if (busy) return; capture();
    let operation, rendered = false;
    const controls = [...dialog.querySelectorAll("button,input,select")].filter(el => !el.disabled);
    try {
      if (step === -1) {
        if (!fields.accept.checked) return;
        busy = true; next.disabled = true; await onAccept(); busy = false; step = 0; rendered = true; render(); return;
      }
      const current = getSettings();
      if (step === 0 && (!current.configured || fields.key.value || fields.apiFormat.value !== (current.apiFormat || DEFAULT_API_FORMAT) || fields.endpoint.value !== current.endpoint || fields.model.value !== current.model)) {
        operation = onConnect({ key: fields.key.value, apiFormat: fields.apiFormat.value, endpoint: fields.endpoint.value, model: fields.model.value });
      } else if (step === 4) operation = onSave(values);
      busy = true; error.textContent = "";
      for (const el of controls) el.disabled = true;
      await operation;
      if (step === 0) clearSessionKey();
      busy = false;
      if (step === lastStep) { for (const el of controls) el.disabled = false; clearDraft(); dismiss(true); }
      else { step++; saveDraft(); rendered = true; render(); }
    } catch (e) { error.textContent = e.message; }
    finally { busy = false; if (!rendered) for (const el of controls) el.disabled = false; }
  };
  const defaultValues = s => ({ minHits: s.observer?.minHits || 3, skipFollowing: s.observer?.skipFollowing !== false, enabled: !!s.observer?.enabled, scope: s.observer?.scope || "blue", observerPreset: s.observer?.preset || "careful", mode: s.observer?.mode || "cumulative", preset: s.preset || "careful", animationEffect: s.animationEffect || "fly" });
  function open(saved = null) {
    if (!getSettings()) return;
    const s = getSettings();
    values = saved ? { ...defaultValues(s), ...saved.values } : defaultValues(s);
    focus = document.activeElement; step = saved && !s.needsOnboarding ? saved.step : -1; if (!dialog.open) dialog.showModal(); render();
  }
  const hasDraft = () => !!readLocalDraft();
  const resume = () => { const saved = readLocalDraft(); if (saved) open(saved); };
  let done = false; try { done = localStorage.getItem(COMPLETED) === "1"; } catch {}
  if (!done && showBanner) {
    notice = node("div", "bs-setup-entry"); notice.append(btn("setup_start", () => open(), "text-button"), btn("guide_skip", completed, "text-button"));
    document.querySelector(".topbar")?.after(notice);
  }
  return { open, resume, hasDraft };
}
