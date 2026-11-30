(() => {
  const { t } = globalThis.BlockSBI18n;
  let extensionBase;
  try { if (!chrome.runtime?.id) return; extensionBase = chrome.runtime.getURL(""); } catch { return; }
  let invalidated = false, pageObserver, pollTimer;
  const listeners = new AbortController();
  /** Page listeners belong to this content-script generation and stop together on reload. */
  function listen(target, type, callback, options = {}) {
    target.addEventListener(type, event => { if (contextAlive()) callback(event); },
      { ...(typeof options === "boolean" ? { capture: options } : options), signal: listeners.signal });
  }
  function contextAlive() {
    if (invalidated) return false;
    try { if (chrome.runtime?.id) return true; } catch { /* The old native bridge is gone. */ }
    dispose(); return false;
  }
  /** Restore only our own DOM changes. Worker-owned durable jobs are not cancelled here. */
  function dispose() {
    if (invalidated) return;
    invalidated = true; listeners.abort(); pageObserver?.disconnect(); clearInterval(pollTimer);
    for (const handle of [timer, refreshTimer, probabilityHideTimer, toastTimer, undoTimer]) clearTimeout(handle);
    stopReadingAnchor();
    observerEpoch++; nameEpoch++;
    hideProbabilityPanel(); hideReplyMenu(); menuTarget = null; menuTrigger = null;
    for (const article of new Set([...movingRows, ...document.querySelectorAll(".blocksb-removed,.blocksb-exiting,.blocksb-masked,.blocksb-folded")])) { clearMask(article); restore(article); }
    document.querySelectorAll(".blocksb-comment-tools,.blocksb-comment-actions,.blocksb-observer-marker,.blocksb-menu-item").forEach(node => node.remove());
    drawerOpen = false; iframe.removeAttribute("src"); host.remove(); stopReadingAnchor(); pointerArticle = null; delete document.documentElement.dataset.blocksbTheme;
    try { chrome.runtime.onMessage.removeListener(onStateChanged); } catch { /* Already detached by Chrome. */ }
  }
  let locale = globalThis.BlockSBI18n.locale;
  const metadata = new Map(), busy = new Set(), skipped = new Map(), rowState = new WeakMap(), manualPending = new Set();
  const analysisRetries = new Map();
  const contextPosts = new Map(), savedContext = new Map(), requestedContext = new Set();
  let contextFlight = null, contextRetryAt = 0, contextError = "";
  let contextRevision = 0, syncedContextRevision = -1;
  let scanPosts = null, scanRects = null;
  const maskState = new WeakMap(), revealedMasks = new Set();
  const timelineState = new Map();
  const keptReplies = new Set(), keptUsers = new Set();
  const whiteHandles = new Set(), whiteIds = new Set(), historyHandles = new Map(), historyIds = new Map();
  const followingUsers = new Map();
  let followingAccount = "";
  const movingRows = new Set(), played = new Set(), reportedFailures = new Set(), debugRows = new Map();
  const simulatedHandles = new Map();
  const trashReadPending = new Set();
  // Browser-local observation is independent of an explicitly armed agreement task.
  // Only reply IDs and decisions live here; the worker owns durable evidence/limits.
  const observerDecisions = new Map(), observerLoaded = new Set(), observerRetries = new Map();
  const observerAccountReviews = new Map();
  const observerHistory = new Map(), nameHistory = new Map(), nameResults = new Map();
  const nameSeen = new WeakMap();
  let nameFlight = null, nameEpoch = 0, nameConfig = "";
  const observerSimulated = new Map();
  const observerRelationships = new Map();
  const observerSeen = new WeakMap();
  let observerEpoch = 0, observerAccount = "", observerFlight = null, observerLookup = null, observerReload = true;
  let observerLookupAt = 0, observerConfig = "", observerRelationshipFlight = null, observerRelationshipRetryAt = 0;
  let debugVisible = false, debugBusy = false;
  let animationDebug = false, debugEffect = "fly", debugRoute = "", anchorUsers = 0, anchorStyle;
  let pageReady = false, sortFlow = null, loadNote = "", lastSortNote = "", autoAt = 0, loadWait = null, autoStopping = false;
  const openedSpam = new WeakSet();
  let state = null, menuTarget = null, menuTrigger = null, timer, refreshTimer, refreshing = false, refreshAgain = false, lastLocation = "", sessionId = "", failure = "", drawerOpen = false;
  let locationSending = false, locationRetryAt = 0, locationError = "";
  let readingAnchor = null, anchorFrame = 0, anchorSettling = 0, anchorResize = null;
  let readingPauseUntil = 0, pointerArticle = null;
  let previewUndo = null;
  let undoTimer, dismissedUndoToken = "", undoBusy = false;
  let themeReadAt = 0, dockReadAt = 0, dockSignature = "";
  let drawerTab = "";
  const setText = (node, value) => { const text = String(value); if (node.textContent !== text) node.textContent = text; };
  const route = () => location.pathname.match(/^\/\w+\/status\/(\d+)/)?.[1] || "";
  const viewer = () => globalThis.BlockSBX.viewer();
  // A saved, unfinished task proves explicit activation in this tab; pause retains its controls.
  const featureEnabled = () => !!(state?.session && !state.session.stopped && state.session.account === viewer());
  const threadEnabled = () => featureEnabled() && route() === state.session.root.id;
  const white = p => whiteHandles.has(p.handle) || !!(p.userId && whiteIds.has(p.userId));
  function followingObservation(p) {
    const account = viewer();
    let latest = p.followingAccount === account && typeof p.following === "boolean" ? p : null;
    const keys = [p.userId && `id:${p.userId}`, `handle:${p.handle}`].filter(Boolean);
    for (const key of keys) for (const entry of [followingAccount === account && followingUsers.get(key), state?.session?.account === account && state.session.following?.[key]]) {
      if (entry && (!p.userId || !entry.userId || p.userId === entry.userId) && (!latest || entry.followingAt >= latest.followingAt)) latest = entry;
    }
    return latest;
  }
  const followingStatus = p => followingObservation(p)?.following ?? null;
  const skipFollowing = p => state?.settings.skipFollowing && followingStatus(p) !== false;
  const kept = p => { const prefix = `${viewer()}:${route() || p.conversationId}:`; return keptReplies.has(prefix + p.id) || keptUsers.has(prefix + (p.userId || p.handle)); };
  const observerSurface = () => !!route() || /^\/home\/?$/.test(location.pathname);
  const nameEnabled = () => !!(state?.settings.blockHiddenText || (state?.settings.customFiltersEnabled !== false && [...(state?.settings.filterRules || []), ...(state?.settings.subscriptionRules || [])].some(r => r.enabled))) && observerSurface() && state.account === viewer();
  // Filter first, then allow model analysis only for replies that did not match.
  const nameMatches = p => nameEnabled() && !nameProtected(p) && ((nameResults.get(p.id)?.pendingUntil || 0) > Date.now()
    || nameAuthorization(p) || !!route() && !!nameContext(p) && nameResults.get(p.id)?.result?.action === "mask");
  const nameProtected = p => kept(p) || white(p) || p.handle === viewer() || p.handle?.toLowerCase() === "grok" || followingStatus(p) !== false;
  const observerEnabled = () => !!state?.settings.observer?.enabled && observerSurface() && state.account === viewer();
  const observerProtected = p => kept(p) || p.handle?.toLowerCase() === "grok" || white(p) || p.handle === viewer() || !!(state?.settings.observer?.skipFollowing && followingStatus(p) !== false);
  const hasDecision = p => {
    const result = state?.session?.results[p.id];
    return result && (result.error || !state.decisionVersion || result.decisionVersion === state.decisionVersion);
  };
  // Read the latest account relationship (including undo), but scope DOM hiding separately to its task.
  const historyFor = (p, account = viewer()) => {
    if (!state || state.account !== account) return null;
    if (state.settings.debugDryRun && threadEnabled() && simulatedHandles.has(p.handle)) return simulatedHandles.get(p.handle);
    const handle = historyHandles.get(p.handle), id = p.userId && historyIds.get(p.userId);
    return (id && (!handle || id.order > handle.order) ? id : handle)?.entry;
  };
  /** Rebuild once per snapshot, not once per comment. Preserve findLast ordering even after renames. */
  function indexSnapshot() {
    simulatedHandles.clear();
    if (state.session?.dryRun && state.session.authorSimulatedAt) simulatedHandles.set(state.session.root.handle,
      { id: `debug:${state.session.id}:author`, status: "blocked", rootId: state.session.root.id, updated: state.session.authorSimulatedAt });
    if (state.session?.dryRun) for (const [postId, result] of Object.entries(state.session.results)) {
      if (result.dryRun && result.action === "block" && result.handle) simulatedHandles.set(result.handle,
        { id: `debug:${state.session.id}:${postId}`, status: "blocked", rootId: state.session.root.id, updated: result.simulatedAt || Date.now() });
    }
    keptReplies.clear(); keptUsers.clear();
    for (const e of state.contentExceptions || []) if (e.account === viewer() && e.expires > Date.now()) {
      const prefix = `${e.account}:${e.rootId}:`;
      if (e.scope === "reply") keptReplies.add(prefix + e.replyId); else keptUsers.add(prefix + (e.userId || e.handle));
    }
    whiteHandles.clear(); whiteIds.clear(); historyHandles.clear(); historyIds.clear(); observerHistory.clear(); nameHistory.clear();
    for (const w of state.whitelist) { whiteHandles.add(w.handle); if (w.userId) whiteIds.add(w.userId); }
    state.history.forEach((entry, order) => {
      const value = { entry, order };
      historyHandles.set(entry.target.handle, value);
      if (entry.target.userId) historyIds.set(entry.target.userId, value);
      if ((entry.module === "name" || entry.nameOwner || entry.nameRuleIds?.length) && entry.target.userId) nameHistory.set(entry.target.userId, entry);
      if ((entry.module === "observer" || entry.observerOwner) && entry.target.userId) observerHistory.set(entry.target.userId, entry);
    });
  }
  const isBlocked = h => h && ["submitted", "blocked", "preexisting", "undo_pending", "undo_running", "undo_failed"].includes(h.status);
  const send = async (type, payload = {}) => {
    if (!contextAlive()) throw new Error(t("ui_extension_disconnected_refresh_this_page"));
    // Animation preview is local only, including clicks on normal controls while enabled.
    if ((animationDebug || debugBusy) && ["ARM", "CLASSIFY", "OBSERVE_REPLY", "MATCH_NAME_RULES", "MANUAL_BLOCK", "LOCATION", "AUTO_LOAD"].includes(type)) throw new Error(t("ui_animation_preview_analysis_and_new_blocks_are_disabled_exit_with"));
    let r;
    try { r = await chrome.runtime.sendMessage({ type, ...payload }); }
    catch (e) {
      if (!contextAlive() || /extension context invalidated/i.test(e.message || "")) dispose();
      throw e;
    }
    if (!contextAlive()) throw new Error(t("ui_extension_disconnected_refresh_this_page"));
    if (!r?.ok) throw new Error(r?.error || t("ui_extension_disconnected_refresh_this_page"));
    return r.data;
  };
  const element = (tag, className, text) => { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; };
  // Keep this merge consistent with thread-context.js; page scripts cannot import worker modules.
  function mergeContext(previous, post) {
    if (!previous || previous.id !== post.id || previous.handle !== post.handle) return post;
    const keepText = previous.text && (!post.text || !previous.incomplete && post.incomplete);
    return { ...post, userId: post.userId || previous.userId, conversationId: post.conversationId || previous.conversationId,
      parentId: post.parentId || previous.parentId, text: keepText ? previous.text : post.text,
      incomplete: keepText ? previous.incomplete : post.incomplete, hasMedia: post.hasMedia || previous.hasMedia,
      blueVerified: typeof post.blueVerified === "boolean" ? post.blueVerified : previous.blueVerified ?? null };
  }
  const sameContext = (a, b) => a && ["handle", "userId", "conversationId", "parentId", "text", "incomplete", "hasMedia", "following", "followingAccount", "followingAt"].every(key => a[key] === b[key]);
  const contextFor = id => {
    const live = metadata.get(id), cached = contextPosts.get(id);
    return live ? mergeContext(cached, live) : cached;
  };
  /** Persist observed text before hiding/analysis. Restored parents never become scan candidates.
   * Each bounded batch is tied to a session; late replies cannot leak into a different task.
   */
  function syncContext(s, account) {
    if (contextFlight) return true;
    if (Date.now() < contextRetryAt) return true;
    if (syncedContextRevision === contextRevision) return false;
    const posts = [], missing = new Set();
    for (const raw of metadata.values()) {
      const p = mergeContext(contextPosts.get(raw.id), raw);
      if (p.conversationId !== s.root.conversationId || white(p)) continue;
      if (!sameContext(savedContext.get(p.id), p) && posts.length < 40) posts.push(p);
      let next = p.parentId;
      const seen = new Set([p.id]);
      for (let depth = 0; next && next !== s.root.id && depth < 30 && !seen.has(next); depth++) {
        seen.add(next);
        const parent = contextFor(next);
        if (!parent || !parent.text?.trim() && !parent.hasMedia || !parent.parentId) {
          if (!requestedContext.has(next) && missing.size < 40) missing.add(next);
          break;
        }
        if (white(parent)) break;
        next = parent.parentId;
      }
    }
    if (!posts.length && !missing.size) { syncedContextRevision = contextRevision; return false; }
    const token = {}; contextFlight = token;
    send("THREAD_CONTEXT", { sessionId: s.id, account, posts, missingIds: [...missing] }).then(result => {
      if (state.session?.id !== s.id || viewer() !== account || route() !== s.root.id) return;
      for (const p of posts) savedContext.set(p.id, p);
      for (const p of result) {
        if (white(p)) continue;
        contextPosts.delete(p.id); contextPosts.set(p.id, p);
        const live = metadata.get(p.id);
        if (live) {
          const merged = mergeContext(p, live);
          metadata.set(p.id, merged);
          // A new observation can arrive while the transaction is pending; only mark the
          // returned version durable so richer/newer live text is saved by the next batch.
          savedContext.set(p.id, p);
        }
      }
      for (const id of missing) requestedContext.add(id);
      while (contextPosts.size > 3000) contextPosts.delete(contextPosts.keys().next().value);
      while (savedContext.size > 3000) savedContext.delete(savedContext.keys().next().value);
      while (requestedContext.size > 3000) requestedContext.delete(requestedContext.values().next().value);
      contextError = ""; contextRetryAt = 0;
    }).catch(() => {
      if (state.session?.id === s.id && viewer() === account) {
        contextError = t("ui_could_not_save_reply_context_retrying"); contextRetryAt = Date.now() + 5000;
      }
    }).finally(() => { if (contextFlight === token) contextFlight = null; schedule(); });
    return true;
  }
  const button = (text, action, className = "") => {
    const b = element("button", className, text); b.type = "button";
    b.addEventListener("click", e => {
      e.preventDefault(); e.stopPropagation();
      // Shared-page DOM is not an authorization boundary. MAIN-world .click() must
      // not spend the user's model quota or modify extension-private policy.
      if (!e.isTrusted || !contextAlive()) return;
      // An extension reload may reject a pending click handler's message promise.
      const failed = error => { if (contextAlive()) toast(error?.message || String(error)); };
      try { Promise.resolve(action(e)).catch(failed); } catch (error) { failed(error); }
    });
    return b;
  };
  const host = element("div"); host.id = "blocksb-overlay"; host.lang = locale;
  const shadow = host.attachShadow({ mode: "closed" });
  const css = element("link"); css.rel = "stylesheet"; css.href = `${extensionBase}src/content/overlay.css`; shadow.append(css);
  const trash = button("", () => { openDrawer(featureEnabled() ? "history" : observerEnabled() ? "observer" : "name-rules"); void readTrash(); }, "trash"); trash.title = t("ui_block_s_b_block_history"); trash.setAttribute("aria-label", trash.title);
  trash.hidden = true;
  // Static SVG only. All page-derived strings use textContent.
  trash.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7M14 10v7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const badge = element("span", "badge", "0"); badge.hidden = true; trash.append(badge);
  const status = element("div", "session-bar"); status.hidden = true;
  const statusText = element("span");
  const pause = button(t("pause"), async () => { try { await send("TOGGLE_PAUSE"); } catch (e) { toast(e.message); } });
  const stop = button(t("ui_stop"), async () => { try { await send("STOP_SESSION"); } catch (e) { toast(e.message); } });
  const autoLoad = button(t("auto_load_off"), async () => {
    if (autoLoad.disabled) return;
    autoLoad.disabled = true;
    try {
      await send("AUTO_LOAD", { sessionId: state.session.id, account: viewer(), enabled: !state.session.autoLoad });
      loadNote = ""; loadWait = null; autoAt = 0; await refresh();
    } catch (e) { toast(e.message); }
    finally { autoLoad.disabled = false; }
  });
  autoLoad.title = t("ui_automatically_load_more_replies_pauses_when_you_switch_pages_or");
  status.append(statusText, autoLoad, pause, stop);
  const backdrop = button("", closeDrawer, "backdrop"); backdrop.hidden = true; backdrop.setAttribute("aria-label", t("ui_close_panel"));
  const drawer = element("section", "drawer"); drawer.hidden = true; drawer.setAttribute("role", "dialog"); drawer.setAttribute("aria-modal", "true"); drawer.setAttribute("aria-label", t("ui_block_s_b_panel"));
  const close = button("×", closeDrawer, "drawer-close"); close.setAttribute("aria-label", t("ui_close_panel"));
  const iframe = element("iframe"); iframe.title = t("ui_block_somebody_panel");
  drawer.append(close, iframe);
  const toastEl = element("div", "toast"); toastEl.hidden = true; toastEl.setAttribute("role", "status");
  const probabilityPanel = element("section", "probability-panel"); probabilityPanel.hidden = true;
  probabilityPanel.setAttribute("role", "tooltip"); probabilityPanel.setAttribute("aria-label", t("ui_probabilities_by_option"));
  const probabilityDetails = new WeakMap();
  let probabilityAnchor = null, probabilityHideTimer, probabilitySignature = "";
  const undoBar = element("div", "quick-undo"); undoBar.hidden = true; undoBar.setAttribute("role", "status");
  const undoText = element("span");
  const undoButton = button(t("ui_quick_undo"), async () => {
    const grant = previewUndo || state?.quickUndo, account = viewer();
    if (undoBusy || !grant || grant.expires <= Date.now() || state.account !== account) return;
    if (grant === previewUndo) {
      const count = grant.count; resetDebugPreview(); schedule(); toast(t("ui_quick_undo_done", count)); return;
    }
    undoBusy = true; undoButton.disabled = true;
    try {
      const result = await send("QUICK_UNDO", { account, token: grant.token, count: grant.count });
      dismissedUndoToken = grant.token; undoBar.hidden = true;
      await refresh(); schedule();
      toast(t(result.skipped ? "ui_quick_undo_partial" : "ui_quick_undo_done", result.count));
    } catch (error) { toast(error.message); }
    finally { undoBusy = false; undoButton.disabled = false; }
  });
  const undoDismiss = button("×", () => { dismissedUndoToken = (previewUndo || state?.quickUndo)?.token || ""; undoBar.hidden = true; });
  undoDismiss.setAttribute("aria-label", t("ui_quick_undo_dismiss")); undoBar.append(undoText, undoButton, undoDismiss);
  const replyMenu = element("div", "reply-actions-menu"); replyMenu.hidden = true; replyMenu.setAttribute("role", "menu");
  let replyMenuAnchor = null;
  function hideReplyMenu() { replyMenuAnchor?.setAttribute("aria-expanded", "false"); replyMenuAnchor = null; replyMenu.hidden = true; replyMenu.replaceChildren(); }
  function openReplyMenu(article, anchor, selectedText = "") {
    const post = readPost(article), rootId = route();
    if (!post || !rootId || post.id === rootId) return;
    const root = contextFor(rootId), chain = root && ancestors(post, root);
    if (!root || !chain) { toast(t("ui_missing_parent_context_in_this_page_and_local_records_load")); return; }
    const context = { root, ancestors: chain };
    hideReplyMenu(); replyMenuAnchor = anchor; anchor.setAttribute("aria-expanded", "true");
    const account = viewer();
    const add = (key, action) => { const b = button(t(key), async () => {
      if (viewer() !== account || route() !== rootId || readPost(article)?.id !== post.id) { hideReplyMenu(); return; }
      hideReplyMenu(); await action();
    }); b.setAttribute("role", "menuitem"); replyMenu.append(b); };
    const retain = scope => async () => {
      await send("KEEP_CONTENT", { account, rootId, reply: post, scope, ...context });
      await refresh(); schedule(); toast(t(scope === "clear" ? "ui_reply_resumed" : "ui_reply_retained"));
    };
    if (kept(post)) add("ui_reply_resume", retain("clear"));
    else { add("ui_reply_keep_one", retain("reply")); add("ui_reply_keep_user", retain("thread-user")); }
    add("ui_add_to_allowlist", async () => { await send("WHITELIST_ADD", post); await refresh(); });
    add("ui_filter_from_name", () => send("OPEN_FILTER_FROM_REPLY", { account, rootId, reply: post, field: "name", ...context }));
    add(selectedText ? "ui_filter_from_selection" : "ui_filter_from_text", () => send("OPEN_FILTER_FROM_REPLY", { account, rootId, reply: post, field: "text", value: selectedText || post.text, ...context }));
    replyMenu.hidden = false;
    const r = anchor.getBoundingClientRect();
    replyMenu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - replyMenu.offsetWidth - 8))}px`;
    replyMenu.style.top = `${Math.max(8, Math.min(r.bottom + 6, innerHeight - replyMenu.offsetHeight - 8))}px`;
    replyMenu.firstElementChild?.focus();
  }
  shadow.append(trash, status, backdrop, drawer, toastEl, probabilityPanel, undoBar, replyMenu); document.body.append(host);
  const debugPanel = element("section", "debug-panel"); debugPanel.hidden = true;
  debugPanel.setAttribute("aria-label", t("ui_debug_panel"));
  const debugHeading = element("div", "debug-heading");
  const debugExit = button(t("ui_debug_exit"), async event => {
    if (!event.isTrusted || debugBusy) return;
    if (state?.settings.debugDryRun && !await setDebugDryRun(false, event)) return;
    resetDebugPreview(); animationDebug = false; debugVisible = false; updateOverlay(); schedule();
  });
  debugHeading.append(element("strong", "", t("ui_debug_panel")), debugExit);
  const debugToggle = (key, change) => {
    const label = element("label", "debug-toggle"), input = element("input"); input.type = "checkbox"; input.setAttribute("role", "switch");
    label.append(element("span", "", t(key)), input);
    input.addEventListener("change", event => { if (event.isTrusted) change(input.checked, event); else renderDebugPanel(); });
    return { label, input };
  };
  const dryToggle = debugToggle("ui_debug_no_block", (value, event) => void setDebugDryRun(value, event));
  const previewToggle = debugToggle("ui_debug_preview_only", value => {
    resetDebugPreview(); animationDebug = value; debugRoute = route(); renderDebugPanel(); schedule();
  });
  const effectLabel = element("label", "debug-toggle", t("ui_animation_style")), debugSelect = element("select");
  for (const [value, key] of [["fly", "ui_fly_to_trash"], ["particles", "ui_particle_dissolve"]]) {
    const option = element("option", "", t(key)); option.value = value; debugSelect.append(option);
  }
  debugSelect.onchange = event => { if (event.isTrusted) debugEffect = debugSelect.value; else renderDebugPanel(); };
  effectLabel.append(debugSelect);
  const debugActions = element("div", "debug-actions");
  const debugPlay = button(t("ui_debug_play"), event => { if (event.isTrusted) playDebugPreview(); });
  const debugReset = button(t("ui_debug_restore"), event => { if (!event.isTrusted) return; resetDebugPreview(); updateOverlay(); schedule(); });
  debugActions.append(debugPlay, debugReset);
  const debugStatus = element("p", "debug-status"); debugStatus.setAttribute("role", "status");
  debugPanel.append(debugHeading, dryToggle.label, previewToggle.label, effectLabel, debugActions, debugStatus, element("p", "debug-hint", t("ui_debug_hint")));
  shadow.append(debugPanel);
  function renderDebugPanel() {
    if (invalidated) return;
    // A persisted guard stays visible after refresh or in another X tab; hiding it must not
    // silently resume real block jobs. Page messages can only reveal this panel.
    debugPanel.hidden = !debugVisible && !state?.settings.debugDryRun;
    if (debugPanel.hidden) return;
    dryToggle.input.checked = !!state?.settings.debugDryRun;
    previewToggle.input.checked = animationDebug;
    debugSelect.value = debugEffect;
    debugExit.disabled = dryToggle.input.disabled = previewToggle.input.disabled = debugBusy;
    debugPlay.disabled = debugReset.disabled = !animationDebug || debugBusy;
    debugStatus.textContent = debugBusy ? t("ui_debug_updating") : state?.settings.debugDryRun ? t("ui_debug_active", simulatedHandles.size) : t("ui_debug_live");
  }
  /** Change the global guard only from a real interaction in our closed-shadow UI. */
  async function setDebugDryRun(enabled, event) {
    if (!event?.isTrusted || debugBusy) return false;
    debugBusy = true; renderDebugPanel();
    try {
      const ack = await send("DEBUG_DRY_RUN", { enabled });
      if (state) state.settings.debugDryRun = ack.enabled;
      skipped.clear(); await refresh(); return true;
    } catch (error) { toast(error.message); return false; }
    finally { debugBusy = false; renderDebugPanel(); schedule(); }
  }
  function resetDebugPreview() {
    previewUndo = null; undoBar.hidden = true; clearTimeout(undoTimer);
    debugRows.clear();
    for (const article of new Set([...movingRows, ...document.querySelectorAll(".blocksb-removed,.blocksb-exiting")])) if (rowState.get(article)?.debug) restore(article);
  }
  function playDebugPreview(postId = "") {
    if (!animationDebug || !route() || debugBusy) return;
    const article = articles().find(article => {
      const p = readPost(article), r = article.getBoundingClientRect();
      return p && p.id !== route() && !white(p) && p.handle !== viewer() && !rowState.has(article)
        && (postId ? p.id === postId : r.bottom > 0 && r.top < innerHeight);
    });
    const post = article && readPost(article);
    if (post) { debugRows.set(post.id, post.handle); while (debugRows.size > 1000) debugRows.delete(debugRows.keys().next().value); updateOverlay(); removeCard(article, post, true, true); previewUndo = { token: `preview:${Date.now()}`, count: debugRows.size, expires: Date.now() + 15000 }; renderQuickUndo(); }
    else toast(t("ui_block_s_b_no_reply_to_preview_scroll_to_the"));
  }
  let probabilityFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const probabilityPercent = value => `${probabilityFormat.format(value * 100)}%`;
  function hideProbabilityPanel() {
    clearTimeout(probabilityHideTimer);
    probabilityAnchor?.setAttribute("aria-expanded", "false");
    probabilityAnchor = null; probabilitySignature = ""; probabilityPanel.hidden = true;
  }
  function deferProbabilityHide() {
    clearTimeout(probabilityHideTimer);
    probabilityHideTimer = setTimeout(() => {
      if (!probabilityPanel.matches(":hover") && !probabilityAnchor?.matches(":hover,:focus")) hideProbabilityPanel();
    }, 180);
  }
  /** One floating panel outside X's virtual list. Missing legacy scores stay unknown, never invented.
   * Rebuild only when data changes, and discard anchors as soon as X recycles or hides their card.
   */
  function refreshProbabilityPanel() {
    const anchor = probabilityAnchor, detail = anchor && probabilityDetails.get(anchor);
    const observer = detail?.module === "observer";
    const article = anchor?.closest('article[data-testid="tweet"]');
    const validScope = observer ? observerEnabled() && state.settings.observer.showMarkers && detail.account === viewer()
      && detail.policy === observerConfig && anchor.dataset.postId === detail.postId
      && article && readPost(article)?.id === detail.postId
      : threadEnabled() && detail?.sessionId === state.session?.id
        && anchor?.closest(".blocksb-comment-tools")?.dataset.postId === detail?.postId;
    if (!anchor?.isConnected || !detail || !validScope || drawerOpen || document.hidden
      || detail.revision !== state.settings.analysisRevision
      || anchor.closest(".blocksb-masked,.blocksb-exiting,.blocksb-removed")) { hideProbabilityPanel(); return; }
    const rect = anchor.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= innerHeight || !rect.width) { hideProbabilityPanel(); return; }
    const options = (observer ? state.settings.observer.ruleOptions : state.settings.ruleOptions) || [];
    const combined = observer && detail.combined;
    const decision = detail.decision, high = observer ? (combined ? state.settings.observer.reviewThreshold : state.settings.observer.threshold) : state.settings.high;
    const confidence = observer ? (combined ? state.settings.observer.reviewConfidence : state.settings.observer.confidence) : state.settings.confidence;
    const signature = JSON.stringify([detail, options, high, confidence]);
    if (signature !== probabilitySignature) {
      probabilitySignature = signature;
      probabilityPanel.replaceChildren();
      const heading = element("div", "probability-heading");
      heading.append(element("strong", "", t("ui_option_probabilities")), element("span", "", Number.isFinite(decision?.confidence) ? t("ui_confidence", probabilityPercent(decision.confidence)) : t("ui_not_analyzed_yet")));
      probabilityPanel.append(heading);
      const list = element("div", "probability-options");
      const palette = ["#d97706", "#0d9488", "#3982d5", "#9261cb", "#dc5277", "#728b20"];
      let missing = false;
      options.forEach((option, index) => {
        // Legacy records retain only support or the observer's winning score, never the other probabilities.
        const value = decision?.probabilities?.[option.id] ?? (observer ? option.id === decision?.label ? decision.score : undefined : !decision?.customRule && option.id === "support" ? decision?.support : undefined);
        const known = Number.isFinite(value) && value >= 0 && value <= 1;
        if (!known) missing = true;
        const row = element("div", "probability-option");
        row.style.setProperty("--option-color", palette[index] || `hsl(${Math.round(index * 137.508) % 360} 62% 48%)`);
        const optionName = observer && !state.settings.observer.customRule ? t(`observer_category_${option.id}`)
          : !observer && !state.settings.customRule && ["support", "oppose", "neutral", "uncertain"].includes(option.id) ? t(`category_${option.id}`) : option.name;
        const line = element("div", "probability-option-heading"), name = element("span", "probability-option-name", optionName);
        const tags = element("span", "probability-tags");
        if (option.block) tags.append(element("span", "probability-tag", t(observer && !combined ? "ui_observer_count_evidence" : "ui_block_target")));
        if (decision?.label === option.id) tags.append(element("span", "probability-tag chosen", t("ui_model_selection")));
        line.append(name, tags, element("strong", "probability-value", known ? probabilityPercent(value) : "—"));
        const bar = element("div", "probability-bar");
        bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", optionName);
        bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100");
        if (known) bar.setAttribute("aria-valuenow", String(Math.round(value * 1000) / 10));
        else bar.setAttribute("aria-valuetext", t("ui_no_probability_available"));
        const fill = element("div", "probability-fill"); fill.style.width = `${known ? value * 100 : 0}%`; bar.append(fill);
        if (option.block) {
          const marker = element("span", "probability-threshold"); marker.style.left = `${high * 100}%`;
          marker.setAttribute("aria-label", observer ? `${t(combined ? "ui_combined_probability" : "ui_observer_single_threshold")} ${probabilityPercent(high)}` : t("ui_block_threshold", probabilityPercent(high))); bar.append(marker);
        }
        const scale = element("div", "probability-scale"); scale.append(element("span", "", "0%"), element("span", "", "100%"));
        row.append(line, bar, scale); list.append(row);
      });
      const legend = element("div", "probability-legend");
      legend.append(element("span", "probability-legend-marker"), document.createTextNode(t(observer && !combined ? "ui_observer_probability_threshold" : "ui_block_threshold_confidence_must_be", probabilityPercent(high), probabilityPercent(confidence))));
      probabilityPanel.append(list, legend);
      if (missing && decision && !decision.error) probabilityPanel.append(element("p", "probability-note", t("ui_older_results_may_lack_a_full_distribution_missing_values_show")));
      probabilityPanel.append(element("p", "probability-note", detail.explanation));
    }
    probabilityPanel.hidden = false;
    const bounds = probabilityPanel.getBoundingClientRect(), margin = 12, gap = 10;
    const left = Math.max(margin, Math.min(rect.left, innerWidth - bounds.width - margin));
    const below = rect.bottom + gap, above = rect.top - bounds.height - gap;
    const top = below + bounds.height <= innerHeight - margin ? below : above >= margin ? above : Math.max(margin, Math.min(below, innerHeight - bounds.height - margin));
    probabilityPanel.style.left = `${left}px`; probabilityPanel.style.top = `${top}px`;
  }
  function showProbabilityPanel(anchor) {
    clearTimeout(probabilityHideTimer);
    if (probabilityAnchor !== anchor) probabilityAnchor?.setAttribute("aria-expanded", "false");
    probabilityAnchor = anchor; anchor.setAttribute("aria-expanded", "true"); refreshProbabilityPanel();
  }
  function probabilityBadge(className = "blocksb-probability") {
    const badge = element("button", className); badge.type = "button"; badge.setAttribute("aria-expanded", "false");
    badge.addEventListener("pointerenter", e => { if (e.pointerType !== "touch") showProbabilityPanel(badge); });
    badge.addEventListener("pointerleave", deferProbabilityHide);
    badge.addEventListener("focus", () => showProbabilityPanel(badge)); badge.addEventListener("blur", deferProbabilityHide);
    badge.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); showProbabilityPanel(badge); });
    return badge;
  }
  probabilityPanel.addEventListener("pointerenter", () => clearTimeout(probabilityHideTimer));
  probabilityPanel.addEventListener("pointerleave", deferProbabilityHide);
  listen(document, "keydown", e => { if (e.key === "Escape") { hideProbabilityPanel(); if (!replyMenu.hidden) { const anchor = replyMenuAnchor; hideReplyMenu(); anchor?.focus(); } } }, true);
  listen(document, "pointerdown", e => { if (e.target !== probabilityAnchor && !e.composedPath().includes(host)) hideProbabilityPanel(); }, true);
  listen(document, "visibilitychange", () => { if (document.hidden) hideProbabilityPanel(); else { schedule(); void refresh(); } });
  let toastTimer;
  replyMenu.addEventListener("keydown", event => {
    if (event.key === "Escape") { const anchor = replyMenuAnchor; hideReplyMenu(); anchor?.focus(); event.preventDefault(); }
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      const buttons = [...replyMenu.querySelectorAll("button")], index = buttons.indexOf(shadow.activeElement);
      buttons[(index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus(); event.preventDefault();
    }
  });
  listen(document, "pointerdown", event => { if (event.isTrusted && event.target !== host && !event.target.closest?.(".blocksb-more-button")) hideReplyMenu(); }, true);
  function renderQuickUndo() {
    clearTimeout(undoTimer);
    const grant = previewUndo || state?.quickUndo;
    undoBar.hidden = !grant || grant.token === dismissedUndoToken || grant.expires <= Date.now() || state.account !== viewer();
    if (undoBar.hidden) return;
    setText(undoText, t(grant === previewUndo ? "ui_quick_undo_preview_count" : "ui_quick_undo_count", grant.count));
    setText(undoButton, t("ui_quick_undo"));
    undoTimer = setTimeout(() => { undoBar.hidden = true; }, Math.max(0, grant.expires - Date.now()));
  }
  function toast(text) { if (invalidated) return; toastEl.textContent = String(text); toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 6000); }
  function openDrawer(tab) {
    if (!contextAlive()) return;
    themeReadAt = 0; updateOverlay();
    hideProbabilityPanel();
    // An empty srcdoc injected by another page script takes precedence over src and leaves the drawer blank.
    iframe.removeAttribute("srcdoc");
    const source = `${extensionBase}src/manager/manager.html?embedded=1&tab=${tab}&theme=${host.dataset.theme || "light"}&account=${encodeURIComponent(viewer())}`;
    // Closing only hides this iframe; reuse it when reopening the same view/account/theme.
    if (iframe.getAttribute("src") !== source || drawerTab !== tab) { iframe.src = source; drawerTab = tab; }
    drawerOpen = true; drawer.hidden = backdrop.hidden = false; close.focus();
  }
  function closeDrawer() { drawerOpen = false; drawer.hidden = backdrop.hidden = true; trash.focus(); }
  /** Clear immediately, then persist only this click's unread records across X tabs/reloads. */
  async function readTrash() {
    if (!state || state.account !== viewer()) return;
    const account = state.account;
    const ids = state.history.filter(h => h.trashUnread && !trashReadPending.has(h.id)).map(h => h.id);
    if (!ids.length) return;
    ids.forEach(id => trashReadPending.add(id)); updateOverlay();
    try {
      for (let offset = 0; offset < ids.length; offset += 5000) await send("READ_TRASH", { account, ids: ids.slice(offset, offset + 5000) });
      void refresh();
    } catch (e) {
      ids.forEach(id => trashReadPending.delete(id)); updateOverlay(); toast(e.message);
    }
  }
  listen(document, "keydown", e => { if (e.key === "Escape" && drawerOpen) { e.stopPropagation(); closeDrawer(); } }, true);
  listen(window, "message", e => {
    if (e.source === window && e.origin === location.origin && e.data?.channel === "blocksb:animation-debug:v1") {
      // Console code and site scripts share MAIN world. Neither source/origin nor a
      // trusted MessageEvent authenticates the user. Legacy commands only open UI;
      // do not apply their effect/preview payload or touch any task/backend state.
      if (["enable", "reset", "disable", "play"].includes(e.data.command)) {
        debugVisible = true; renderDebugPanel();
      }
      return;
    }
    if (e.source === iframe.contentWindow && e.origin === new URL(extensionBase).origin && e.data?.type === "blocksb:close") closeDrawer();
    if (e.source === iframe.contentWindow && e.origin === new URL(extensionBase).origin && e.data?.type === "blocksb:view"
      && ["dashboard", "observer", "history", "settings", "whitelist", "name-rules", "normal-accounts", "model"].includes(e.data.tab)) drawerTab = e.data.tab;
    if (e.source === window && e.origin === location.origin && e.data?.channel === "blocksb:timeline:v1") {
      const event = e.data;
      if (!/^\d{5,25}$/.test(event.rootId || "") || typeof event.recent !== "boolean" || !Number.isFinite(event.observedAt)) return;
      const previous = timelineState.get(event.rootId);
      if (!previous || event.observedAt > previous.observedAt) timelineState.set(event.rootId, {
        rootId: event.rootId, recent: event.recent, observedAt: Math.min(Date.now(), event.observedAt),
        startedAt: Number.isFinite(event.startedAt) ? Math.min(Date.now(), event.startedAt) : 0,
        firstStartedAt: Number.isFinite(event.firstStartedAt) ? Math.min(Date.now(), event.firstStartedAt) : 0,
        firstPage: event.firstPage === true, firstReady: event.firstReady === true,
        ok: event.ok === true, ended: event.ended === true, status: Number.isInteger(event.status) ? event.status : 0
      });
      while (timelineState.size > 20) timelineState.delete(timelineState.keys().next().value);
      schedule(); return;
    }
    if (e.source !== window || e.origin !== location.origin || e.data?.channel !== "blocksb:metadata:v1" || !Array.isArray(e.data.posts)) return;
    if (followingAccount !== viewer()) { followingUsers.clear(); followingAccount = viewer(); }
    for (const p of e.data.posts.slice(0, 40)) {
      if (!p || !/^\d{5,25}$/.test(p.id) || !/^[a-z0-9_]{1,15}$/.test(p.handle)) continue;
      const previous = metadata.get(p.id);
      const userId = /^\d{5,25}$/.test(p.userId || "") ? String(p.userId) : "";
      const observedAt = Number.isFinite(e.data.observedAt) ? Math.min(Date.now(), e.data.observedAt) : 0;
      const relation = { following: typeof p.following === "boolean" ? p.following : null,
        followingAccount: p.followingAccount === followingAccount ? followingAccount : "",
        followingAt: Number.isFinite(p.followingAt) ? Math.max(0, Math.min(Date.now(), p.followingAt)) : 0 };
      if (relation.followingAccount && typeof relation.following === "boolean" && relation.followingAt) {
        for (const key of [userId && `id:${userId}`, `handle:${p.handle}`].filter(Boolean)) {
          if ((followingUsers.get(key)?.followingAt || 0) <= relation.followingAt) followingUsers.set(key, { ...relation, userId });
        }
        skipped.delete(`${state?.session?.id}:${p.id}`);
        if (/^\d{5,25}$/.test(p.userId || "") && relation.followingAt > (observerRelationships.get(p.userId)?.followingAt || 0)) {
          observerRelationships.set(p.userId, { id: p.id, userId: p.userId, handle: p.handle, name: String(p.name || p.handle).slice(0, 80), ...relation });
        }
      }
      metadata.set(p.id, mergeContext(previous, { id: p.id, handle: p.handle, userId, name: String(p.name || p.handle).slice(0, 80),
        ...relation, blueVerified: typeof p.blueVerified === "boolean" ? p.blueVerified : null,
        text: String(p.text || "").slice(0, 14000), conversationId: /^\d{5,25}$/.test(p.conversationId || "") ? String(p.conversationId) : "", parentId: /^\d{5,25}$/.test(p.parentId || "") ? String(p.parentId) : "", hasMedia: !!p.hasMedia, incomplete: !!p.incomplete,
        domSeen: e.data.source === "dom" || !!previous?.domSeen,
        networkAt: e.data.source === "network" ? Math.max(previous?.networkAt || 0, observedAt) : previous?.networkAt || 0 }));
    }
    while (metadata.size > 2500) metadata.delete(metadata.keys().next().value);
    while (followingUsers.size > 5000) followingUsers.delete(followingUsers.keys().next().value);
    while (observerRelationships.size > 2500) observerRelationships.delete(observerRelationships.keys().next().value);
    contextRevision++;
    schedule();
  });
  window.postMessage({ channel: "blocksb:replay:v1" }, location.origin);

  const permalinkMatch = link => link?.getAttribute("href")?.match(/^\/(\w{1,15})\/status\/(\d+)(?:[/?#]|$)/);
  /** Locate the card's own timestamp permalink, skipping timestamps inside embedded quotes. */
  function ownTimeLink(article) {
    if (!article) return null;
    const header = article.querySelector('[data-testid="User-Name"] time')?.closest("a");
    if (permalinkMatch(header)) return header;
    for (const time of [...article.querySelectorAll("time")].reverse()) {
      const link = time.closest("a");
      if (permalinkMatch(link)) return link;
    }
    return null;
  }
  /** Read the card's own permalink, excluding quotes; merge DOM/network context by ID and author. */
  function readPost(article) {
    if (scanPosts?.has(article)) return scanPosts.get(article);
    if (!article) return null;
    // Timeline/reply timestamps live in the author header. The expanded post's
    // timestamp comes after its quoted content; quote timestamps may have no link.
    const match = permalinkMatch(ownTimeLink(article));
    if (!match) return null;
    const handle = match[1].toLowerCase(), id = match[2];
    const meta = metadata.get(id);
    const text = article.querySelector('[data-testid="tweetText"]')?.innerText || "";
    const p = { id, handle, name: article.querySelector('[data-testid="User-Name"] a')?.textContent || handle, text,
      userId: "", conversationId: "", parentId: "", hasMedia: !!article.querySelector('[data-testid="tweetPhoto"],video,[data-testid="card.wrapper"]'),
      incomplete: !!article.querySelector('[data-testid="tweet-text-show-more-link"]'), url: `https://x.com/${handle}/status/${id}` };
    const result = meta?.handle === handle ? Object.assign(p, mergeContext(p, mergeContext(contextPosts.get(id), meta))) : p;
    scanPosts?.set(article, result); return result;
  }
  const articles = () => [...document.querySelectorAll('[data-testid="primaryColumn"] article[data-testid="tweet"]')];
  /** Prove descent to the selected post, not merely membership of a larger conversation. */
  function ancestors(reply, root) {
    const chain = [], seen = new Set([reply.id]);
    let next = reply.parentId;
    while (next && next !== root.id && chain.length < 30) {
      if (seen.has(next)) return null;
      seen.add(next);
      const p = contextFor(next);
      if (!p || !p.text.trim() && !p.hasMedia || p.conversationId !== root.conversationId || white(p)) return null;
      chain.push(p); next = p.parentId;
    }
    return next === root.id ? chain : null;
  }
  /** Return only complete, already-observed reply ancestry. No profile or parent fetches:
   * context missing from a home feed is a reason to wait, not to guess the conversation.
   */
  function observerContext(post) {
    if (!post?.userId || !/^\d{5,25}$/.test(post.userId) || !post.parentId || !post.conversationId || post.id === post.conversationId) return null;
    const root = contextFor(post.conversationId);
    if (!root || root.id !== root.conversationId || post.handle === root.handle) return null;
    const chain = ancestors(post, root);
    // Media presence is not missing ancestry. A media-only parent/root still lets
    // Jev assess the reply text; unseen_media tells it which context it cannot read.
    if (!chain || !post.text?.trim() || [root, post, ...chain].some(p => !p.text?.trim() && !p.hasMedia || p.incomplete || white(p))) return null;
    return { root, ancestors: chain };
  }
  const observerDecision = post => {
    const value = observerDecisions.get(post.id);
    return value?.userId === post.userId && value?.handle === post.handle ? value : null;
  };
  function indexObserverSimulations() {
    observerSimulated.clear();
    observerAccountReviews.clear();
    // Account scores are presentation-only; never reuse them as per-reply analysis/action results.
    for (const value of observerDecisions.values()) if (value.accountReview) observerAccountReviews.set(value.userId, value);
    for (const value of observerDecisions.values()) if (value.status === "simulated") observerSimulated.set(value.userId, value);
  }
  /** Render removal only for replies on the current thread, or context-complete feed replies.
   * A past account decision must never blank a profile or a root post.
   */
  function observerRemoval(post) {
    if (!observerEnabled() || observerProtected(post) || !post.userId || !post.parentId || post.id === post.conversationId || post.id === route()) return null;
    const rootId = route();
    if (rootId) {
      const focal = contextFor(rootId);
      if (!focal || post.conversationId !== focal.conversationId || (focal.id !== focal.conversationId && ancestors(post, focal) === null)) return null;
    } else if (!observerContext(post)) return null;
    const decision = observerDecision(post), history = observerHistory.get(post.userId);
    if (history) {
      if (history.undoRequested) return null;
      if (isBlocked(history) || ["pending", "running"].includes(history.status) && !history.waitingFollowing) return history;
      // Undo, cancellation and failures override a stale reply classification.
      return null;
    }
    if (decision?.status === "simulated" && state.settings.debugDryRun) return { ...decision, id: `observer-debug:${post.userId}`, updated: decision.simulatedAt || Date.now() };
    if (decision?.historyId && ["pending", "running", "submitted", "blocked"].includes(decision.status)) return { ...decision, id: decision.historyId, updated: Date.now() };
    // A later reply by this author can trigger a simulated account-level action.
    const simulated = state.settings.debugDryRun && observerSimulated.get(post.userId);
    if (simulated) return { ...simulated, id: `observer-debug:${post.userId}`, updated: simulated.simulatedAt || Date.now() };
    return null;
  }
  /** Rehydrate visible decisions in bounded batches. One worker lookup also refreshes
   * account-level queue/undo state, so a third hit updates earlier visible replies.
   */
  function loadObserverDecisions(posts) {
    if (observerLookup || !observerEnabled() || Date.now() < observerLookupAt) return;
    const ids = [...new Set(posts.filter(p => p?.userId && p.parentId && !observerProtected(p)).map(p => p.id))];
    const requested = (observerReload ? ids : ids.filter(id => !observerLoaded.has(id))).slice(0, 100);
    if (!requested.length) { observerReload = false; return; }
    const epoch = observerEpoch, account = viewer(), token = {};
    observerLookup = token; observerReload = false;
    send("OBSERVER_DECISIONS", { account, replyIds: requested }).then(values => {
      if (epoch !== observerEpoch || account !== viewer() || !Array.isArray(values)) return;
      // A forgotten/expired observation must also invalidate old simulated author
      // state, including offscreen replies retained in this tab's bounded cache.
      const returned = new Set(values.map(value => value.replyId));
      const invalidated = new Set(requested.filter(id => !returned.has(id)).map(id => observerDecisions.get(id)?.userId).filter(Boolean));
      if (invalidated.size) for (const [id, value] of observerDecisions) if (invalidated.has(value.userId)) observerDecisions.delete(id);
      for (const id of requested) { observerDecisions.delete(id); observerLoaded.add(id); }
      for (const value of values) if (requested.includes(value.replyId)) observerDecisions.set(value.replyId, value);
      while (observerLoaded.size > 2500) observerLoaded.delete(observerLoaded.values().next().value);
      while (observerDecisions.size > 2500) observerDecisions.delete(observerDecisions.keys().next().value);
      indexObserverSimulations();
      observerLookupAt = Date.now() + 600;
    }).catch(() => { observerReload = true; observerLookupAt = Date.now() + 5000; })
      .finally(() => { if (observerLookup === token) observerLookup = null; schedule(); });
  }
  function syncObserverRelationships() {
    if (!state?.settings.observer?.enabled || observerRelationshipFlight || Date.now() < observerRelationshipRetryAt) return !!observerRelationshipFlight;
    const account = viewer(), posts = [...observerRelationships.values()].filter(p => p.followingAccount === account).slice(0, 40);
    if (!posts.length) return false;
    const token = {}; observerRelationshipFlight = token;
    send("OBSERVER_RELATIONSHIPS", { account, posts }).then(() => {
      for (const p of posts) if (observerRelationships.get(p.userId) === p) observerRelationships.delete(p.userId);
      observerRelationshipRetryAt = 0;
    }).catch(() => { observerRelationshipRetryAt = Date.now() + 5000; })
      .finally(() => { if (observerRelationshipFlight === token) observerRelationshipFlight = null; schedule(); });
    return true;
  }
  /** Observe only replies that remain in the viewport. The worker deduplicates across
   * tabs/restarts, enforces daily allowance and rechecks every protection before Jev/X.
   */
  function nameContext(post) {
    if (!post?.userId || !post.parentId || post.id === post.conversationId || post.id === route()) return null;
    const root = contextFor(route() || post.conversationId);
    if (!root || root.conversationId !== post.conversationId) return null;
    const chain = ancestors(post, root);
    return chain ? { root, ancestors: chain } : null;
  }
  // Filtering suppresses redundant model requests on every observation surface;
  // hiding remains separately limited to the corresponding comment thread.
  function nameRemoval(post) { return route() ? nameAuthorization(post) : null; }
  function nameAuthorization(post) {
    if (!nameEnabled() || nameProtected(post) || !nameContext(post)) return null;
    const h = nameHistory.get(post.userId), local = nameResults.get(post.id)?.result;
    if (h && state.settings.customFiltersEnabled === false && !(state.settings.blockHiddenText && h.nameRuleIds?.includes("__hidden_text_spam"))) return null;
    if (h) return !h.undoRequested && (h.nameRootIds || [h.rootId]).includes(nameContext(post).root.id) && h.nameOwner && !h.nameRuleWithdrawn && (isBlocked(h) || ["pending", "running"].includes(h.status)) ? h : null;
    // Real removals require the current history authorization. A cached enqueue reply
    // must not resurrect a withdrawn block after its history record is cleared.
    return local?.status === "simulated" && state.settings.debugDryRun ? local : null;
  }
  // Quote cards can contain their own tweetText/media. Never attribute that text to the reply.
  function filterOwnNode(article, selector) {
    return [...article.querySelectorAll(selector)].find(node => {
      const quote = node.closest('[data-testid="quoteTweet"], [role="link"][tabindex="0"]');
      return !quote || quote === article || !article.contains(quote)
        || !quote.matches('[data-testid="quoteTweet"]') && !quote.querySelector('time,[data-testid="User-Name"]');
    });
  }
  /** Name rules need no Jev key and are separate from both model-driven modules. */
  function scanNameRules(rows) {
    if (!nameEnabled() || state.settings.paused || document.hidden || animationDebug || debugBusy || nameFlight) return;
    for (const article of rows) {
      const p = readPost(article), rect = scanRect(article);
      // A missing display name must never fall back to matching the @handle.
      const displayName = article.querySelector('[data-testid="User-Name"] a')?.textContent?.trim();
      if (!p || !displayName || rect.bottom <= 0 || rect.top >= innerHeight || rect.width <= 0 || nameProtected(p)) continue;
      const context = nameContext(p); if (!context) continue;
      const textNode = filterOwnNode(article, '[data-testid="tweetText"]');
      const own = metadata.get(p.id);
      const filterText = own?.handle === p.handle ? own.text : textNode?.textContent || "";
      const filterMedia = !!filterOwnNode(article, '[data-testid="tweetPhoto"],video');
      const hasLink = !!textNode?.querySelector('a[href^="https://t.co/"],a[target="_blank"]') || /https?:\/\//i.test(filterText);
      const signature = JSON.stringify([p.id, displayName, filterText, p.incomplete, filterMedia, hasLink, p.blueVerified]), previous = nameSeen.get(article);
      if (!previous || previous.signature !== signature) {
        // A card may leave the viewport before its dwell time completes. Never let
        // an unstarted check permanently hold the model/automatic loading pipeline.
        nameResults.set(p.id, { pendingUntil: Date.now() + 900 });
        while (nameResults.size > 1000) nameResults.delete(nameResults.keys().next().value);
        nameSeen.set(article, { signature, at: Date.now() }); continue;
      }
      if (Date.now() - previous.at < 900 || (nameResults.get(p.id)?.retryAt || 0) > Date.now() || nameRemoval(p)) continue;
      const relation = followingObservation(p), epoch = nameEpoch, token = {};
      nameResults.set(p.id, { pendingUntil: Date.now() + 30000 });
      nameFlight = token;
      send("MATCH_NAME_RULES", { account: viewer(), root: context.root, ancestors: context.ancestors, displayName, hasLink,
        reply: { ...p, name: displayName, text: filterText, hasMedia: filterMedia, following: relation?.following ?? null, followingAccount: relation?.followingAccount || "", followingAt: relation?.followingAt || 0 } }).then(result => {
        if (epoch !== nameEpoch) return;
        nameResults.set(p.id, { result, retryAt: result?.action === "skip" ? Date.now() + 30000 : Infinity });
        while (nameResults.size > 1000) nameResults.delete(nameResults.keys().next().value);
        if (result?.action === "block" && result.status !== "simulated") {
          // Keep the analysis gate closed until the queued authorization arrives
          // in a fresh snapshot; do not use the enqueue result as hiding authority.
          nameResults.get(p.id).pendingUntil = Date.now() + 30000;
          void refresh();
        }
      }).catch(() => { if (epoch === nameEpoch) nameResults.set(p.id, { retryAt: Date.now() + 5000 }); })
        .finally(() => { if (nameFlight === token) nameFlight = null; schedule(); });
      return;
    }
  }
  function analysisHandledOnPage(post) {
    const h = historyFor(post);
    return h && ["pending", "running", "submitted", "blocked", "preexisting", "undo_pending", "undo_running", "uncertain"].includes(h.status);
  }
  function scanObserver(rows) {
    if (!observerEnabled()) return;
    const config = state.settings.observer, account = viewer(), now = Date.now();
    const posts = [], candidates = [];
    for (const article of rows) {
      const post = readPost(article), rect = scanRect(article);
      if (post) posts.push(post);
      if (!post || document.hidden || rect.bottom <= 0 || rect.top >= innerHeight || rect.width <= 0 || rect.height <= 0) { observerSeen.delete(article); continue; }
      const seen = observerSeen.get(article);
      if (!seen || seen.id !== post.id) { observerSeen.set(article, { id: post.id, at: now }); continue; }
      if (now - seen.at >= 900) candidates.push(post);
    }
    loadObserverDecisions(posts);
    if (syncObserverRelationships()) return;
    if (observerFlight || document.hidden || animationDebug || debugBusy || state.settings.paused || state.modelError || !state.settings.configured) return;
    for (const post of candidates) {
      if (analysisHandledOnPage(post) || nameMatches(post) || !observerLoaded.has(post.id) || observerDecision(post) || observerProtected(post)
        || config.scope === "blue" && post.blueVerified !== true || (observerRetries.get(post.id) || 0) > now
        || observerRemoval(post)) continue;
      const context = observerContext(post);
      if (!context) continue;
      const relationship = followingObservation(post);
      // Reuse the actual observation timestamp: revisiting a card must not make an
      // old "not following" flag newer than a follow action observed in another tab.
      const reply = { ...post, following: relationship?.following ?? null, followingAccount: relationship?.followingAccount || "", followingAt: relationship?.followingAt || 0 };
      const epoch = observerEpoch, token = {};
      observerFlight = token;
      send("OBSERVE_REPLY", { account, root: context.root, reply, ancestors: context.ancestors }).then(result => {
        if (epoch !== observerEpoch || account !== viewer()) return;
        if (result?.action === "skip") observerRetries.set(post.id, ["withdrawn", "previous-error"].includes(result.why) ? Infinity : Date.now() + (result.why === "daily-limit" ? 300000 : result.why === "account-cooldown" ? 60000 : 30000));
        else if (result?.replyId === post.id) { observerDecisions.set(post.id, result); indexObserverSimulations(); observerReload = true; }
        while (observerRetries.size > 2500) observerRetries.delete(observerRetries.keys().next().value);
        schedule();
      }).catch(() => {
        if (epoch === observerEpoch) observerRetries.set(post.id, Date.now() + 60000);
      }).finally(() => {
        if (observerFlight === token) observerFlight = null;
        clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 200);
      });
      break;
    }
  }
  function observerMarker(article, post) {
    let marker = article.querySelector(".blocksb-observer-marker");
    const combined = state.settings.observer.mode === "combined";
    const entry = observerDecision(post), accountResult = observerAccountReviews.get(post.userId);
    const review = entry?.accountReview || (accountResult?.handle === post.handle ? accountResult.accountReview : null);
    const decision = combined ? (review && { ...review, spamScore: review.score, score: review.winningScore }) : entry;
    if (!observerEnabled() || observerProtected(post) || !state.settings.observer.showMarkers || !decision || !Number.isFinite(decision.spamScore)) { marker?.remove(); return; }
    const anchor = ownTimeLink(article);
    if (!anchor) { marker?.remove(); return; }
    if (!marker) marker = probabilityBadge("blocksb-observer-marker");
    if (anchor.nextElementSibling !== marker) anchor.after(marker);
    const text = t("observer_content_marker", Math.round(decision.spamScore * 100));
    if (marker.textContent !== text) marker.textContent = text;
    marker.dataset.suspicious = String(!!decision.suspicious);
    marker.dataset.postId = post.id;
    marker.removeAttribute("title");
    const explanation = combined ? t("observer_combined_marker_note", review.samples) : t("ui_observer_probability_note");
    marker.setAttribute("aria-label", t("ui_view_probabilities_by_option", text, explanation));
    probabilityDetails.set(marker, { module: "observer", account: viewer(), policy: observerConfig, postId: post.id, revision: state.settings.analysisRevision, decision, explanation, combined });
    if (probabilityAnchor === marker) refreshProbabilityPanel();
  }
  function observerMask(article, post) {
    const decision = observerDecision(post), key = `observer:${viewer()}:${post.id}`;
    if (!observerEnabled() || observerProtected(post) || state.settings.observer.mode === "combined" || !state.settings.observer.mask || !decision?.suspicious
      || !observerContext(post) || revealedMasks.has(key) || ["cancelled", "unblocked"].includes(decision.status)) return false;
    applyMask(article, key, t("observer_content_mask", Math.round((decision.spamScore ?? decision.score) * 100)), "observer");
    return true;
  }
  /** Only the originating task's replies may be hidden. Profiles, other timelines and
   * recommendations are outside scope, even when they contain the same blocked author.
   * A selected nested post also requires a proven parent chain within that branch.
   */
  function taskMayHide(post, history) {
    if (history?.module === "name" || !threadEnabled() || !pageReady || history?.rootId !== state.session.root.id) return false;
    const root = state.session.root;
    if (post.id === root.id || !root.conversationId || post.conversationId !== root.conversationId) return false;
    return root.id === root.conversationId || ancestors(post, root) !== null;
  }
  listen(document, "pointerdown", e => {
    if (!e.isTrusted) return;
    const trigger = e.target.closest?.('[data-testid="caret"]');
    if (trigger) { menuTrigger = trigger; menuTarget = readPost(trigger.closest('article[data-testid="tweet"]') || trigger); }
  }, true);
  listen(document, "keydown", e => {
    if (e.isTrusted && ["Enter", " "].includes(e.key) && e.target.matches?.('[data-testid="caret"]')) { menuTrigger = e.target; menuTarget = readPost(e.target.closest("article")); }
  }, true);
  /** Dismiss through X's own toggle so its focus trap and backdrop are cleaned up together. */
  function dismissMenu(entry) {
    if (menuTrigger?.isConnected && menuTrigger.getAttribute("aria-expanded") === "true") menuTrigger.click();
    else entry.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true, composed: true }));
  }
  function injectMenu() {
    const menu = document.querySelector('[role="menu"]');
    if (!menu || !menuTarget || menu.querySelector(".blocksb-menu-item")) return;
    const native = [...menu.querySelectorAll('[role="menuitem"]')].find(n => ["block", "unblock"].includes(n.dataset.testid) || /^(屏蔽\s*@|封鎖\s*@|封锁\s*@|Block\s*@|Unblock\s*@|解除屏蔽|取消屏蔽)/i.test(n.textContent.trim()));
    if (!native) return;
    const target = { ...menuTarget };
    const entry = button(state?.settings.customRule ? t("ui_block_and_apply_reply_rules", target.handle) : t("ui_block_and_agreeing_repliers", target.handle), async e => {
      dismissMenu(e.currentTarget);
      try {
        if (!state?.settings.configured) { openDrawer("settings"); return; }
        const card = menuTrigger?.closest('article[data-testid="tweet"]');
        const link = ownTimeLink(card);
        await send("ARM", { root: target, account: viewer() });
        await refresh();
        // Let X's router open the existing permalink. Sorting itself always uses X's menu.
        if (route() !== target.id) {
          if (link?.isConnected && link.getAttribute("href")?.match(/\/status\/(\d+)/)?.[1] === target.id) link.click();
          else toast(t("ui_task_created_open_this_post_s_replies_to_switch_automatically"));
        }
        schedule();
      } catch (e) { toast(e.message); }
    }, "blocksb-menu-item");
    entry.setAttribute("role", "menuitem"); native.after(entry);
    const allow = button(t("ui_add_to_allowlist_2", target.handle), async e => {
      dismissMenu(e.currentTarget);
      try { await send("WHITELIST_ADD", target); toast(t("ui_added_to_allowlist_2", target.handle)); } catch (e) { toast(e.message); }
    }, "blocksb-menu-item blocksb-allow-item");
    allow.setAttribute("role", "menuitem"); entry.after(allow);
  }

  /** A finished/cancelled animation must not keep detached card clones alive through rowState. */
  function releaseRowResources(info) {
    for (const animation of info.animations || []) animation.cancel();
    info.animations = [];
    info.releaseAnchor?.(); info.releaseAnchor = null;
    info.clone?.remove(); info.clone = null;
    for (const fragment of info.fragments || []) fragment.remove();
    info.fragments = [];
  }
  function restore(article) {
    clearMask(article);
    const info = rowState.get(article);
    if (!info) return;
    const release = holdScrollAnchor(article);
    info.cancelled = true;
    releaseRowResources(info);
    if (info.opacity && article.style.getPropertyValue("opacity") === "0") {
      if (info.opacity.value) article.style.setProperty("opacity", info.opacity.value, info.opacity.priority);
      else article.style.removeProperty("opacity");
    }
    article.inert = info.inert;
    article.classList.remove("blocksb-folded", "blocksb-removed", "blocksb-exiting");
    for (const [child, original] of info.hiddenChildren || []) {
      if (child.style.getPropertyValue("display") === "none") {
        if (original.value) child.style.setProperty("display", original.value, original.priority);
        else child.style.removeProperty("display");
      }
    }
    article.querySelector(":scope > .blocksb-foldbar")?.remove();
    info.cell?.classList.remove("blocksb-empty-cell");
    rowState.delete(article);
    movingRows.delete(article); release();
  }
  /** Restore interactivity without changing the original elements' size or display properties. */
  function clearMask(article) {
    const info = maskState.get(article);
    if (!info) return;
    info.cover.remove();
    article.classList.remove("blocksb-masked");
    for (const [child, inert] of info.children) child.inert = inert;
    maskState.delete(article);
  }
  /** Cover the existing card in-place; no folding, height animation or virtual-list offset changes. */
  function maskCard(article, post, decision) {
    const key = `${state.session?.id}:${post.id}`;
    const eligible = !kept(post) && threadEnabled() && pageReady && state.settings.maskEnabled && post.id !== route()
      && post.handle !== viewer() && !white(post) && !skipFollowing(post) && !state.session.excluded.includes(post.handle)
      && Number.isFinite(decision?.support) && (decision.customRule ? decision.matched : !["oppose", "neutral"].includes(decision.label))
      && decision.support >= state.settings.maskThreshold && decision.support < state.settings.high
      && !revealedMasks.has(key);
    const previous = maskState.get(article);
    if (previous && (!eligible || previous.key !== key)) clearMask(article);
    if (!eligible) return;
    applyMask(article, key, t("ui_auto_hidden", decision.customRule ? t("match_probability") : t("support_probability"), Math.round(decision.support * 100)), "agreement");
  }
  /** Shared equal-height cover; ownership keeps automatic observation and manual
   * agreement tasks from restoring each other's still-active visual treatment.
   */
  function applyMask(article, key, label, module) {
    if (!maskState.has(article) && readingInteraction(article)) return;
    if (maskState.get(article)?.key !== key) clearMask(article);
    let info = maskState.get(article);
    if (!info) {
      const cover = element("div", "blocksb-comment-mask");
      cover.setAttribute("role", "group"); cover.setAttribute("aria-label", t("ui_reply_automatically_hidden"));
      cover.append(element("span", "blocksb-mask-label"), button(t("ui_show_reply"), () => {
        revealedMasks.add(key);
        while (revealedMasks.size > 2500) revealedMasks.delete(revealedMasks.values().next().value);
        clearMask(article);
      }, "blocksb-mask-reveal"), button(t("ui_reply_actions"), event => openReplyMenu(article, event.currentTarget), "blocksb-more-button"));
      // Do not let the article's navigation handler receive clicks through the mask.
      cover.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
      info = { key, cover, children: new Map(), module };
      maskState.set(article, info);
      article.classList.add("blocksb-masked");
      article.append(cover);
    }
    if (info.cover.firstElementChild.textContent !== label) info.cover.firstElementChild.textContent = label;
    // X may replace child nodes while the card remains mounted. Protect new children too.
    for (const [child, inert] of info.children) if (child.parentElement !== article) {
      child.inert = inert; info.children.delete(child);
    }
    for (const child of article.children) if (child !== info.cover && !info.children.has(child)) {
      info.children.set(child, child.inert); child.inert = true;
    }
    if (!info.cover.isConnected) article.append(info.cover);
  }
  /** A compact contextual menu is available for active modules, including masked replies. */
  function replyTools(article, post) {
    let tools = article.querySelector(".blocksb-comment-actions");
    if (!route() || post.id === route() || !(featureEnabled() || observerEnabled() || nameEnabled())) { tools?.remove(); return; }
    if (tools?.dataset.postId !== post.id) { tools?.remove(); tools = null; }
    if (tools) return;
    const date = ownTimeLink(article); if (!date) return;
    tools = element("span", "blocksb-comment-actions"); tools.dataset.postId = post.id;
    let selected = "";
    const more = button("⋯", event => openReplyMenu(article, event.currentTarget, selected), "blocksb-more-button");
    more.setAttribute("aria-label", t("ui_reply_actions")); more.setAttribute("aria-haspopup", "menu"); more.setAttribute("aria-expanded", "false");
    more.addEventListener("pointerdown", event => { if (!event.isTrusted) return; const selection = document.getSelection(); selected = selection && article.contains(selection.anchorNode) && article.contains(selection.focusNode) ? selection.toString().trim().slice(0, 512) : ""; });
    tools.append(more); (article.querySelector(".blocksb-comment-tools") || date).after(tools);
  }
  /** Add stable, single-line controls beside this card's own date. Missing scores are never zeroes. */
  function commentTools(article, post, decision, history, rootId) {
    let tools = article.querySelector(".blocksb-comment-tools");
    if (!threadEnabled() || !pageReady || !rootId || post.id === rootId) { tools?.remove(); return; }
    const date = ownTimeLink(article);
    if (!date) { tools?.remove(); return; }
    if (tools?.dataset.postId !== post.id) { tools?.remove(); tools = null; }
    if (!tools) {
      tools = element("span", "blocksb-comment-tools"); tools.dataset.postId = post.id;
      tools.append(probabilityBadge(), button(t("ui_block"), async () => {
        const current = readPost(article), account = viewer(), selectedId = route();
        if (!threadEnabled() || !current || current.id !== post.id || !selectedId || !account) { toast(t("ui_task_ended_page_changed_or_account_unavailable_start_again_from")); return; }
        const token = `${account}:${current.handle}`;
        if (manualPending.has(token)) return;
        const root = metadata.get(selectedId) || articles().map(readPost).find(p => p?.id === selectedId) || { id: selectedId, handle: location.pathname.split("/")[1], text: "" };
        manualPending.add(token); schedule();
        try {
          const result = await send("MANUAL_BLOCK", { account, root, reply: current });
          if (["failed", "uncertain", "undo_failed"].includes(result.status)) { toast(t("ui_this_account_needs_review_open_the_trash_to_check_its")); openDrawer("history"); }
          await refresh();
        } catch (e) { toast(e.message); }
        finally { manualPending.delete(token); schedule(); }
      }, "blocksb-block-button"));
      date.after(tools);
    } else if (date.nextElementSibling !== tools) date.after(tools);
    const followingProtected = skipFollowing(post);
    const protectedUser = kept(post) || white(post) || followingProtected, self = post.handle === viewer();
    const scoreName = state.settings.customRule ? t("match_probability") : t("agreement_probability");
    const score = !protectedUser && decision?.error ? t("ui_invalid_analysis_result") : !protectedUser && Number.isFinite(decision?.support) ? `${scoreName} ${Math.round(decision.support * 100)}%` : `${scoreName} —`;
    const badge = tools.firstElementChild, control = tools.lastElementChild;
    if (badge.textContent !== score) badge.textContent = score;
    const s = state.session;
    const categoryName = decision && !decision.customRule && ["support", "oppose", "neutral", "uncertain"].includes(decision.label)
      ? t(`category_${decision.label}`) : decision?.labelName || decision?.label;
    const explanation = kept(post) ? t("ui_reply_retained") : white(post) ? t("ui_allowlisted_not_sent_to_jev") : followingProtected ? t(followingStatus(post) === true ? "ui_following_skipped" : "ui_following_unknown") : self ? t("ui_your_own_reply_not_analyzed")
      : decision?.error ? t("ui_reply_kept_no_automatic_retry_in_this_task", String(decision.error))
      : decision ? t("ui_confidence_2", categoryName, Math.round(decision.confidence * 100), decision.blockReasons?.length ? t("ui_not_auto_blocked", decision.blockReasons.join(locale.startsWith("zh") ? "；" : "; ")) : "", history?.status === "failed" ? t("ui_block_submission_failed_check_the_trash") : "")
      : post.handle === s.root.handle ? t("ui_original_author_blocked_by_this_task")
      : s.excluded.includes(post.handle) ? t("ui_excluded_from_this_automatic_task")
      : state.modelError ? t("ui_analysis_needs_attention", String(state.modelError))
      : state.settings.paused || s.paused ? t("ui_analysis_paused")
      : busy.has(`${s.id}:${post.id}`) ? t("ui_analyzing_this_reply")
      : !post.conversationId || !ancestors(post, s.root) ? t("ui_missing_parent_context_in_this_page_and_local_records_load")
      : !post.text.trim() ? t("ui_no_text_to_analyze")
      : t("ui_waiting_to_analyze_this_reply");
    badge.removeAttribute("title");
    badge.setAttribute("aria-label", t("ui_view_probabilities_by_option", score, explanation));
    probabilityDetails.set(badge, { postId: post.id, sessionId: s.id, revision: state.settings.analysisRevision, decision: protectedUser || self ? null : decision, explanation });
    if (probabilityAnchor === badge) refreshProbabilityPanel();
    const pending = manualPending.has(`${viewer()}:${post.handle}`) || ["pending", "running", "undo_pending", "undo_running"].includes(history?.status);
    const label = pending ? t("ui_processing") : t("ui_block");
    if (control.textContent !== label) control.textContent = label;
    control.hidden = followingProtected;
    control.disabled = !!(pending || protectedUser || self || isBlocked(history));
    control.title = kept(post) ? t("ui_reply_retained") : protectedUser ? t("ui_this_user_is_allowlisted") : self ? t("ui_you_cannot_block_yourself") : t("ui_block_and_remove_their_other_replies", post.handle);
    control.setAttribute("aria-label", t("ui_block_2", post.handle));
  }
  /** Reading protection affects presentation only; backend queues continue normally. */
  function readingInteraction(article) {
    const selection = document.getSelection();
    const focused = document.activeElement;
    return !!(selection && !selection.isCollapsed || focused?.matches('textarea,input,[contenteditable="true"],[role="textbox"]')
      || article && (pointerArticle === article && article.matches(":hover") || article.contains(focused)));
  }
  function stopReadingAnchor() {
    cancelAnimationFrame(anchorFrame); anchorFrame = 0; readingAnchor = null; anchorSettling = 0;
    anchorResize?.disconnect(); anchorResize = null;
    const style = document.documentElement.style;
    if (anchorStyle && style.getPropertyValue("overflow-anchor") === "none") {
      if (anchorStyle[0]) style.setProperty("overflow-anchor", ...anchorStyle); else style.removeProperty("overflow-anchor");
    }
    anchorStyle = null;
  }
  function compensateReadingPosition() {
    const a = readingAnchor;
    if (!a) return;
    if (a.href !== location.href) { readingAnchor = null; return; }
    // X can replace/recycle the anchor DOM node while restoring a hidden row.
    // Follow the stable permalink, not the node instance or X's own scroll adjustment.
    if (!a.node.isConnected || ownTimeLink(a.node)?.getAttribute("href") !== a.post) {
      a.node = [...document.querySelectorAll('article[data-testid="tweet"]')].find(node => ownTimeLink(node)?.getAttribute("href") === a.post);
      if (!a.node) { readingAnchor = null; return; }
    }
    const delta = a.node.getBoundingClientRect().top - a.top;
    if (Math.abs(delta) > .5) window.scrollBy({ top: delta, behavior: "instant" });
  }
  /** One coordinator compensates simultaneous collapses/restores before paint.
   * Trusted user input cancels compensation; X's virtualizer adjustments do not.
   */
  function holdScrollAnchor(changingNode) {
    if (!anchorUsers++ && !anchorFrame) {
      const style = document.documentElement.style;
      anchorStyle = [style.getPropertyValue("overflow-anchor"), style.getPropertyPriority("overflow-anchor")];
      style.setProperty("overflow-anchor", "none", "important");
      const node = [...document.querySelectorAll('article[data-testid="tweet"]')].find(node => {
        if (node === changingNode || node.matches(".blocksb-removed,.blocksb-exiting") || movingRows.has(node)) return false;
        const r = node.getBoundingClientRect(); return r.bottom > 96 && r.top < innerHeight;
      });
      readingAnchor = node ? { node, top: node.getBoundingClientRect().top, href: location.href,
        post: ownTimeLink(node)?.getAttribute("href") } : null;
      // ResizeObserver runs after layout and before paint, including WAAPI height frames.
      // A rAF-only measurement can precede X's offset update and leave one frame of drift.
      anchorResize = new ResizeObserver(compensateReadingPosition);
      const tick = () => {
        anchorFrame = 0; compensateReadingPosition();
        if (invalidated || !anchorUsers && --anchorSettling <= 0) { stopReadingAnchor(); return; }
        anchorFrame = requestAnimationFrame(tick);
      };
      anchorFrame = requestAnimationFrame(tick);
    }
    if (changingNode) anchorResize?.observe(changingNode);
    let released = false;
    return () => {
      if (released) return; released = true;
      compensateReadingPosition();
      anchorUsers = Math.max(0, anchorUsers - 1); if (!anchorUsers) anchorSettling = 4;
    };
  }
  listen(document, "pointermove", e => { if (e.isTrusted) pointerArticle = e.target.closest?.('article[data-testid="tweet"]') || null; }, { passive: true });
  for (const type of ["wheel", "touchstart", "keydown", "pointerdown"]) listen(document, type, e => {
    if (!e.isTrusted) return;
    readingPauseUntil = Date.now() + (type === "wheel" && e.deltaY < 0 ? 8000 : 2500);
    readingAnchor = null;
  }, { passive: true, capture: true });
  listen(document, "selectionchange", () => { readingPauseUntil = Date.now() + 1500; schedule(); });
  listen(document, "pointerout", e => { if (e.isTrusted && !e.relatedTarget) pointerArticle = null; }, { passive: true });
  /** Scatter bounded, clipped pieces of the actual card.
   * No canvas readback, screenshots, external assets or image/model service is needed.
   * Returns completion of every fragment; cancellation shares the normal restore path.
   */
  function scatterCard(clone, rect, info) {
    const width = rect.width, height = Math.min(rect.height, 500);
    // Cap DOM cloning for complex media cards. Each compositor layer is only one small tile.
    const columns = clone.querySelectorAll("*").length > 250 ? 8 : 12;
    const rows = Math.max(2, Math.min(6, Math.ceil(height / 28)));
    const layer = document.createDocumentFragment(), completions = [];
    info.fragments = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
      const tile = element("div", "blocksb-flying-card blocksb-particle");
      tile.inert = true; tile.setAttribute("aria-hidden", "true");
      const left = x * width / columns, top = y * height / rows;
      Object.assign(tile.style, { left: `${rect.left + left}px`, top: `${rect.top + top}px`, width: `${width / columns + .5}px`, height: `${height / rows + .5}px` });
      const piece = clone.cloneNode(true);
      piece.classList.remove("blocksb-flying-card"); piece.classList.add("blocksb-particle-content");
      Object.assign(piece.style, { left: `${-left}px`, top: `${-top}px`, width: `${width}px`, maxHeight: `${height}px` });
      // Cloned media must never start playback inside the fragments.
      piece.querySelectorAll("video,audio").forEach(media => { media.removeAttribute("autoplay"); media.muted = true; });
      tile.append(piece); layer.append(tile); info.fragments.push(tile);
    }
    document.body.append(layer); clone.remove();
    for (let index = 0; index < info.fragments.length; index++) {
      const tile = info.fragments[index], x = index % columns;
      const drift = 35 + Math.random() * 120, lift = -20 - Math.random() * 85, rotation = (Math.random() - .5) * 65;
      const animation = tile.animate([
        { transform: "translate(0,0) scale(1)", opacity: 1, offset: 0 },
        { transform: `translate(${drift * .3}px,${lift * .3}px) rotate(${rotation * .3}deg) scale(.85)`, opacity: .8, offset: .35 },
        { transform: `translate(${drift}px,${lift}px) rotate(${rotation}deg) scale(.05)`, opacity: 0, offset: 1 }
      ], { delay: x * 20 + Math.random() * 70, duration: 650 + Math.random() * 180, easing: "cubic-bezier(.2,.65,.35,1)", fill: "both" });
      info.animations.push(animation); completions.push(animation.finished);
    }
    return Promise.all(completions).finally(() => { for (const fragment of info.fragments) fragment.remove(); });
  }
  /** Play the selected effect while the real row stays blank, then shrink it.
   * X's virtualizer observes the changing height; its cell offsets are never overwritten.
   * The operation is cancellable on undo, failure, account/route change or recycled DOM.
   */
  function removeCard(article, post, animate, debug = false, module = "agreement") {
    if (rowState.get(article)?.id === post.id && rowState.get(article).mode === "removed") { rowState.get(article).module = module; return; }
    if (!debug && (readingInteraction(article) || movingRows.size >= 2)) return;
    restore(article);
    const info = { id: post.id, mode: "removed", handle: post.handle, cancelled: false, debug, module, inert: article.inert, animations: [] };
    rowState.set(article, info);
    movingRows.add(article);
    const rect = article.getBoundingClientRect(), dest = trash.getBoundingClientRect();
    const key = `${module === "observer" ? `observer:${viewer()}` : sessionId}:${post.id}`;
    const motion = animate && (debug || !played.has(key)) && !trash.hidden && (debug || state.settings.animation) && !(state?.settings.reducedMotion && matchMedia("(prefers-reduced-motion: reduce)").matches) && rect.bottom > 0 && rect.top < innerHeight && rect.width > 0;
    const valid = () => !info.cancelled && article.isConnected && rowState.get(article) === info && readPost(article)?.id === post.id;
    const finish = () => {
      if (!valid()) { restore(article); return; }
      const release = holdScrollAnchor(article);
      article.classList.add("blocksb-removed"); article.classList.remove("blocksb-exiting");
      releaseRowResources(info);
      // Completed rows remain in a WeakMap for undo, not a strong global Set.
      movingRows.delete(article); release();
    };
    if (motion) {
      if (!debug) { played.add(key); while (played.size > 5000) played.delete(played.values().next().value); }
      const clone = article.cloneNode(true);
      clone.removeAttribute("id"); clone.querySelectorAll("[id]").forEach(n => n.removeAttribute("id"));
      clone.inert = true; clone.setAttribute("aria-hidden", "true");
      clone.classList.remove("blocksb-folded", "blocksb-removed"); clone.classList.add("blocksb-flying-card");
      Object.assign(clone.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, maxHeight: `${Math.min(rect.height, 500)}px` });
      document.body.append(clone); info.clone = clone;
      // Fade the entire original compositing layer, including media/descendants that
      // X may mark visible. Opacity preserves geometry throughout flight and collapse.
      info.opacity = { value: article.style.getPropertyValue("opacity"), priority: article.style.getPropertyPriority("opacity") };
      article.style.setProperty("opacity", "0", "important");
      article.classList.add("blocksb-exiting"); article.inert = true;
      let effectFinished;
      const effect = debug || debugVisible && state.settings.debugDryRun ? debugEffect : state.settings.animationEffect;
      if (effect === "particles") effectFinished = scatterCard(clone, rect, info);
      else {
        const flight = clone.animate([{ transform: "translate(0,0) scale(1)", opacity: .95 }, { transform: `translate(${dest.left + dest.width / 2 - rect.left - rect.width / 2}px,${dest.top + dest.height / 2 - rect.top - Math.min(rect.height, 500) / 2}px) scale(.04) rotate(8deg)`, opacity: 0 }], { duration: 700, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" });
        info.animations.push(flight); effectFinished = flight.finished;
      }
      const bounce = trash.animate([{ transform: "scale(1)" }, { transform: "scale(1.14) rotate(-5deg)" }, { transform: "scale(1)" }], { delay: 540, duration: 260 });
      info.animations.push(bounce);
      void (async () => {
        try {
          await effectFinished; clone.remove();
          if (info.cancelled) return;
          if (!valid()) { restore(article); return; }
          info.releaseAnchor = holdScrollAnchor(article);
          const style = getComputedStyle(article);
          const from = { height: `${article.getBoundingClientRect().height}px`, minHeight: "0px", maxHeight: "none" };
          const to = { height: "0px", minHeight: "0px", maxHeight: "none" };
          for (const property of ["paddingTop", "paddingBottom", "marginTop", "marginBottom", "borderTopWidth", "borderBottomWidth"]) { from[property] = style[property]; to[property] = "0px"; }
          const collapse = article.animate([from, to], { duration: 360, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" });
          info.animations.push(collapse);
          await collapse.finished;
          if (info.cancelled) return;
          if (valid()) finish(); else restore(article);
        } catch { if (!info.cancelled) { clone.remove(); finish(); } }
      })();
      return;
    }
    finish();
  }
  function updateOverlay() {
    if (!contextAlive()) return;
    // Read theme before mutating overlay text. Multiple scan phases call this function.
    if (Date.now() - themeReadAt >= 750) {
      themeReadAt = Date.now();
      const rgb = getComputedStyle(document.body).backgroundColor.match(/\d+/g)?.map(Number);
      const light = rgb ? rgb.slice(0, 3).reduce((a, b) => a + b, 0) : 765;
      const theme = light < 30 ? "dark" : light < 330 ? "dim" : "light";
      if (host.dataset.theme !== theme) host.dataset.theme = document.documentElement.dataset.blocksbTheme = theme;
    }
    renderDebugPanel();
    trash.hidden = !featureEnabled() && !observerEnabled() && !nameEnabled() && !(animationDebug && debugRows.size);
    alignTrash();
    const s = state?.session;
    const count = state?.account === viewer() ? state.history.filter(h => h.trashUnread && !trashReadPending.has(h.id) && ["blocked", "submitted"].includes(h.status)).length : 0;
    setText(badge, count > 99 ? "99+" : count); badge.hidden = !count;
    status.hidden = !featureEnabled();
    if (!status.hidden) {
      const paused = state.settings.paused || s.paused;
      const text = state.modelError || state.queueError || state.queueNotice ? t("ui_needs_attention_open_trash") : paused ? t("ui_paused")
        : !threadEnabled() ? t("ui_left_thread_queued_blocks_continue_in_background")
        : contextError ? contextError
        : !pageReady ? loadNote || t("ui_waiting_for_the_first_page_of_recent_replies")
        : !s.active ? locationError || t("ui_replies_ready_syncing_task_status")
        : loadNote || t("ui_checked", s.count, Object.values(s.results).some(r => r.error) ? t("ui_invalid_results", Object.values(s.results).filter(r => r.error).length) : "", s.autoLoad ? t("ui_auto_loading") : "", failure ? t("ui_some_replies_lack_context") : "");
      setText(statusText, text);
      setText(pause, state.settings.paused ? t("resume") : t("pause"));
      setText(autoLoad, s.autoLoad ? t("auto_load_on") : t("auto_load_off"));
      if (autoLoad.getAttribute("aria-pressed") !== String(!!s.autoLoad)) autoLoad.setAttribute("aria-pressed", String(!!s.autoLoad));
      autoLoad.hidden = !threadEnabled();
    }
  }
  /** Follow X's own dock geometry, including browser zoom and responsive layout. */
  function alignTrash() {
    if (trash.hidden) return;
    // X's dock is fixed. Coalesce scroll/mutation/refresh bursts instead of forcing
    // the same geometry reads and inline-style writes several times per scan.
    const now = Date.now();
    if (now - dockReadAt < 200) return;
    dockReadAt = now;
    const candidates = [...document.querySelectorAll('button[aria-label="Grok"],[role="button"][aria-label="Grok"]')];
    const grok = candidates.map(e => ({ e, r: e.getBoundingClientRect() })).find(({ r }) => r.width > 25 && r.width < 100 && r.left > innerWidth * .65 && r.top > innerHeight * .4);
    if (!grok) return;
    const chat = [...document.querySelectorAll('button[aria-label="聊天"],button[aria-label="Chat"],button[aria-label="チャット"],button[aria-label="채팅"],[role="button"][aria-label="聊天"],[role="button"][aria-label="Chat"],[role="button"][aria-label="チャット"],[role="button"][aria-label="채팅"]')]
      .map(e => e.getBoundingClientRect()).find(r => r.top > grok.r.bottom && Math.abs(r.left - grok.r.left) < 10);
    const gap = chat ? Math.max(6, Math.min(28, chat.top - grok.r.bottom)) : 12;
    const rect = grok.r, top = rect.top - rect.height - gap;
    const radius = getComputedStyle(grok.e).borderRadius;
    const signature = [rect.left, top, rect.width, rect.height, radius, innerWidth, innerHeight].join(":");
    if (signature === dockSignature) return;
    dockSignature = signature;
    Object.assign(trash.style, { left: `${rect.left}px`, right: "auto", top: `${top}px`, bottom: "auto", width: `${rect.width}px`, height: `${rect.height}px`, borderRadius: radius });
    Object.assign(status.style, { right: `${innerWidth - rect.left + 12}px`, bottom: `${innerHeight - top - rect.height / 2 - 21}px` });
  }
  function localizeOverlay() {
    locale = globalThis.BlockSBI18n.locale; host.lang = locale;
    probabilityFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    probabilitySignature = ""; hideProbabilityPanel();
    trash.title = t("ui_block_s_b_block_history"); trash.setAttribute("aria-label", trash.title);
    stop.textContent = t("ui_stop"); autoLoad.title = t("ui_automatically_load_more_replies_pauses_when_you_switch_pages_or");
    backdrop.setAttribute("aria-label", t("ui_close_panel")); close.setAttribute("aria-label", t("ui_close_panel"));
    drawer.setAttribute("aria-label", t("ui_block_s_b_panel")); iframe.title = t("ui_block_somebody_panel");
    probabilityPanel.setAttribute("aria-label", t("ui_probabilities_by_option"));
    debugPanel.setAttribute("aria-label", t("ui_debug_panel")); debugHeading.firstElementChild.textContent = t("ui_debug_panel");
    debugExit.textContent = t("ui_debug_exit"); dryToggle.label.firstElementChild.textContent = t("ui_debug_no_block");
    previewToggle.label.firstElementChild.textContent = t("ui_debug_preview_only");
    effectLabel.firstChild.textContent = t("ui_animation_style");
    debugSelect.options[0].textContent = t("ui_fly_to_trash"); debugSelect.options[1].textContent = t("ui_particle_dissolve");
    debugPlay.textContent = t("ui_debug_play"); debugReset.textContent = t("ui_debug_restore");
    debugPanel.querySelector(".debug-hint").textContent = t("ui_debug_hint");
    document.querySelectorAll(".blocksb-menu-item").forEach(node => node.remove());
    document.querySelectorAll(".blocksb-mask-reveal").forEach(node => { node.textContent = t("ui_show_reply"); });
  }
  async function refresh() {
    if (!contextAlive()) return;
    if (refreshing) { refreshAgain = true; return; }
    refreshing = true;
    try {
      const previousState = state;
      state = await send("SNAPSHOT", { account: viewer() });
      const unreadIds = new Set(state.history.filter(h => h.trashUnread).map(h => h.id));
      for (const id of trashReadPending) if (!unreadIds.has(id)) trashReadPending.delete(id);
      if (globalThis.BlockSBI18n.setLanguage && previousState?.settings.language !== state.settings.language) {
        await globalThis.BlockSBI18n.setLanguage(state.settings.language);
        localizeOverlay();
      }
      renderQuickUndo();
      const nextNames = JSON.stringify([viewer(), state.settings.filterRules, state.settings.subscriptionRules, state.settings.customFiltersEnabled, state.settings.blockHiddenText, state.settings.debugDryRun, state.settings.paused, state.whitelist, state.contentExceptions]);
      if (nameConfig !== nextNames) { nameConfig = nextNames; nameEpoch++; nameResults.clear(); }
      const nextObserverConfig = JSON.stringify([state.settings.observer, state.settings.analysisRevision, state.settings.debugDryRun]);
      if (observerAccount !== viewer() || observerConfig !== nextObserverConfig) {
        if (observerAccount !== viewer()) {
          for (const [id, p] of observerRelationships) if (p.followingAccount !== viewer()) observerRelationships.delete(id);
        }
        observerAccount = viewer(); observerConfig = nextObserverConfig; observerEpoch++;
        observerDecisions.clear(); observerAccountReviews.clear(); observerSimulated.clear(); observerLoaded.clear(); observerRetries.clear(); observerLookupAt = 0;
      }
      observerReload = true;
      indexSnapshot();
      if (previousState && JSON.stringify(previousState.whitelist) !== JSON.stringify(state.whitelist)) {
        syncedContextRevision = -1; requestedContext.clear();
        for (const [id, p] of contextPosts) if (white(p)) { contextPosts.delete(id); savedContext.delete(id); }
      }
      if (previousState && (previousState.modelError && !state.modelError || previousState.settings.paused && !state.settings.paused || previousState.settings.analysisRevision !== state.settings.analysisRevision || previousState.settings.skipFollowing !== state.settings.skipFollowing)) { skipped.clear(); observerRetries.clear(); }
      if (sessionId !== (state.session?.id || "")) {
        contextPosts.clear(); savedContext.clear(); requestedContext.clear(); contextFlight = null; contextRetryAt = 0; contextError = ""; syncedContextRevision = -1;
        sessionId = state.session?.id || ""; skipped.clear(); analysisRetries.clear(); failure = ""; lastLocation = ""; locationRetryAt = 0; locationError = "";
        pageReady = false; sortFlow = null; loadWait = null; loadNote = ""; autoAt = 0;
        // Starting a task must discover existing cards without waiting for a scroll or request.
        if (sessionId) window.postMessage({ channel: "blocksb:replay:v1" }, location.origin);
      }
      updateOverlay(); schedule();
    } catch (e) { statusText.textContent = String(e.message); }
    finally { refreshing = false; if (refreshAgain) { refreshAgain = false; void refresh(); } }
  }
  function scanRect(article) {
    if (!scanRects) return article.getBoundingClientRect();
    if (!scanRects.has(article)) scanRects.set(article, article.getBoundingClientRect());
    return scanRects.get(article);
  }
  function schedule() { if (contextAlive() && !timer && !document.hidden) timer = setTimeout(() => {
    timer = null; scanPosts = new WeakMap(); scanRects = new WeakMap();
    try { scan(); } finally { scanPosts = null; scanRects = null; }
  }, 160); }
  /** Drive X's native sort menu without changing location or reloading the document.
   * A selected label is not readiness: wait for a matching response or settled replacement rows.
   */
  function prepareThread(rows) {
    if (!threadEnabled()) { pageReady = false; sortFlow = null; loadWait = null; loadNote = ""; return; }
    const now = Date.now(), root = state.session.root;
    if (!sortFlow) sortFlow = { started: now, clicked: 0, attempted: false, opened: false, confirmed: false, signature: "", stableSince: now, before: "", scrolled: false };
    const flow = sortFlow;
    const visible = node => node?.isConnected && node.getBoundingClientRect().height > 0;
    const recentLabel = /^(最近|最新|最新順|新しい順|최신|최신순|Most recent|Recent|Latest)$/i;
    const sortLabel = /^(相关|相關|最近|最新|喜欢|喜歡|関連性の高い順|関連性|最新順|新しい順|いいね|いいねの多い順|관련성|관련성 높은 순|최신|최신순|마음에 들어요|Relevant|Most relevant|Most recent|Recent|Latest|Likes|Most liked)$/i;
    const focal = rows.find(a => readPost(a)?.id === root.id);
    const control = focal && [...focal.querySelectorAll('button,[role="button"]')].find(b => visible(b) && sortLabel.test(b.textContent.trim()));
    const recent = control && recentLabel.test(control.textContent.trim());
    const signature = rows.map(readPost).filter(p => p && p.id !== root.id && p.conversationId === root.conversationId).map(p => p.id).join(",");
    if (signature !== flow.signature) { flow.signature = signature; flow.stableSince = now; }
    const event = timelineState.get(route());
    const fresh = event && (!flow.clicked || event.firstStartedAt >= flow.clicked);
    if (recent || !control && event?.recent && fresh) flow.confirmed = true;
    if (control && !recent || fresh && event && !event.recent && !recent) {
      if (flow.confirmed) { flow.attempted = false; flow.opened = false; flow.started = now; }
      flow.confirmed = false; pageReady = false;
    }
    if (!flow.confirmed) {
      pageReady = false; loadNote = lastSortNote = t("ui_switching_to_most_recent_using_the_page_menu");
      if (document.hidden || drawerOpen || state.settings.paused || state.session.paused) return;
      const menu = document.querySelector('[role="menu"]');
      if (flow.opened && menu) {
        const option = [...menu.querySelectorAll('[role="menuitem"],[role="menuitemradio"]')].find(b => visible(b) && recentLabel.test(b.textContent.trim()));
        if (option && !flow.attempted) {
          flow.clicked = now; flow.before = signature; flow.attempted = true;
          option.click(); return;
        }
      } else if (control && !menu && !flow.opened && !flow.attempted) {
        flow.opened = true; control.click(); return;
      }
      if (!control && !flow.scrolled && scrollY > 0 && now - flow.started > 1500) {
        flow.scrolled = true; window.scrollTo({ top: 0, behavior: "instant" });
      }
      if (now - flow.started > 12000) loadNote = lastSortNote = t("ui_could_not_switch_automatically_choose_most_recent_on_x_to");
      return;
    }
    // Errors and stale first-page signals never authorize work, including after a manual sort change.
    if (fresh && event?.recent && !event.ok) { pageReady = false; loadNote = lastSortNote = t("ui_replies_failed_to_load_retry_on_x", event.status ? ` (HTTP ${event.status})` : ""); return; }
    const loading = !!document.querySelector('[data-testid="primaryColumn"] [role="progressbar"]');
    const settledDOM = recent && signature && !loading && now - flow.stableSince >= 800 && (!flow.clicked || signature !== flow.before);
    if (fresh && event?.recent && event.firstReady || settledDOM) {
      pageReady = true;
      // Readiness is state, not a prefix in a translated status message.
      if (loadNote === lastSortNote) loadNote = "";
    } else if (!pageReady) loadNote = lastSortNote = now - flow.started > 25000 ? t("ui_waiting_for_recent_replies_check_if_x_needs_a_retry") : t("ui_waiting_for_the_first_page_of_recent_replies");
  }
  /** Stop only scrolling; analysis and already-approved background block jobs retain their state. */
  async function stopAuto(note) {
    if (autoStopping) return;
    autoStopping = true; loadNote = note; loadWait = null;
    const s = state.session;
    try {
      await send("AUTO_LOAD", { sessionId: s.id, account: viewer(), enabled: false });
      if (state.session?.id === s.id) state.session.autoLoad = false;
    } catch (e) { toast(e.message); }
    finally { autoStopping = false; updateOverlay(); }
  }
  /** Scroll the native list in bounded steps, with analysis backpressure and a no-progress stop.
   * No synthetic X pagination requests, hidden-tab scrolling or automatic retries of errors.
   */
  function advanceComments(active) {
    const s = state?.session;
    if (!active || !pageReady || !s?.autoLoad || drawerOpen || document.hidden || autoStopping || movingRows.size || readingInteraction(pointerArticle?.isConnected ? pointerArticle : null) || Date.now() < readingPauseUntil) { loadWait = null; return; }
    const event = timelineState.get(route());
    if (state.modelError || state.queueError || state.queueNotice || event && !event.ok) {
      void stopAuto(t("ui_auto_load_stopped_due_to_a_service_or_loading_error")); return;
    }
    if (s.count >= 2000) { void stopAuto(t("ui_auto_load_stopped_this_task_reached_the_2_000_reply")); return; }
    // Drain already discovered, eligible replies before moving the viewport and triggering more pages.
    const account = viewer();
    const pending = busy.size || [...metadata.values()].some(p => {
      const token = `${s.id}:${p.id}`;
      if (!p.domSeen && !(p.networkAt > 0 && p.networkAt >= s.created)) return false;
      if (kept(p) || analysisHandledOnPage(p) || hasDecision(p) || skipped.has(token) || p.id === s.root.id || p.handle === account || p.handle === s.root.handle || white(p) || skipFollowing(p) || s.excluded.includes(p.handle) || isBlocked(historyFor(p, account)) || !p.text.trim()) return false;
      return p.conversationId === s.root.conversationId && ancestors(p, s.root) !== null;
    });
    if (pending) { loadWait = null; return; }
    const now = Date.now();
    if (now - autoAt < 2500) return;
    autoAt = now;
    if (loadWait && (loadWait.size !== metadata.size || (event?.observedAt || 0) > loadWait.responseAt)) loadWait = null;
    const atBottom = scrollY + innerHeight >= document.documentElement.scrollHeight - 100;
    if (!atBottom) { loadWait = null; window.scrollBy({ top: Math.max(240, innerHeight * .8), behavior: "instant" }); return; }
    const spam = [...document.querySelectorAll('[data-testid="primaryColumn"] button,[data-testid="primaryColumn"] [role="button"]')]
      .find(b => /^(显示可能的垃圾信息|显示可能的垃圾消息|顯示可能的垃圾訊息|顯示可能的垃圾回覆|スパムの可能性がある返信を表示|スパムと思われる返信を表示|스팸일 수 있는 답글 보기|Show probable spam)$/i.test(b.textContent.trim()) && b.getBoundingClientRect().height > 0 && !openedSpam.has(b));
    if (spam) { openedSpam.add(spam); spam.click(); loadWait = null; return; }
    if (event?.ok && event.ended) { void stopAuto(t("ui_end_of_x_s_results_queued_blocks_will_continue")); return; }
    if (!loadWait) loadWait = { since: now, size: metadata.size, responseAt: event?.observedAt || 0 };
    else if (now - loadWait.since > 30000) { void stopAuto(t("ui_no_new_replies_for_30_seconds_auto_load_stopped_check")); return; }
    window.scrollBy({ top: Math.max(240, innerHeight * .8), behavior: "instant" });
  }
  function scan() {
    if (!contextAlive() || document.hidden) return;
    if (probabilityAnchor) refreshProbabilityPanel();
    if (menuTrigger && !menuTrigger.isConnected) { menuTarget = null; menuTrigger = null; }
    injectMenu();
    if (debugRoute !== route()) { resetDebugPreview(); debugRoute = route(); }
    for (const article of movingRows) {
      const info = rowState.get(article), post = readPost(article);
      if (!article.isConnected || post?.id !== info.id || info.debug && (!animationDebug || !debugRows.has(info.id)) || info.module === "observer" && !observerEnabled() || info.module === "name" && !nameEnabled()) restore(article);
    }
    if (!observerEnabled() || state.settings.observer.mode === "combined") document.querySelectorAll(".blocksb-observer-marker,.blocksb-masked").forEach(node => {
      if (node.classList.contains("blocksb-observer-marker")) { if (!observerEnabled()) node.remove(); }
      else if (maskState.get(node)?.module === "observer") clearMask(node);
    });
    // Also clean recycled/hidden rows when the task ends or the user leaves its thread.
    if (!threadEnabled() || state?.account !== viewer()) {
      document.querySelectorAll(".blocksb-comment-tools").forEach(node => node.remove());
      document.querySelectorAll(".blocksb-masked,.blocksb-removed,.blocksb-exiting").forEach(article => {
        const owner = rowState.get(article)?.module || maskState.get(article)?.module;
        if (owner !== "observer" && owner !== "name" && !(animationDebug && debugRows.has(readPost(article)?.id))) restore(article);
      });
    }
    updateOverlay();
    if (!state) return;
    // Preview does not activate a task or send any model/account requests.
    if (animationDebug || debugBusy) return;
    const s = state.session, account = viewer(), rootId = route();
    const rows = articles();
    prepareThread(rows);
    if (state.account !== account) { void refresh(); return; }
    scanNameRules(rows);
    scanObserver(rows);
    const candidateRoot = rows.map(readPost).find(p => p?.id === s?.root.id) || metadata.get(s?.root.id);
    const focal = candidateRoot?.handle === s?.root.handle ? candidateRoot : null;
    // Save even replies by already-blocked authors: another comment may refer to them later.
    if (threadEnabled() && s.root.conversationId && syncContext(s, account)) { updateOverlay(); return; }
    const locationKey = `${location.href}|${account}|${sessionId}|${focal?.conversationId || ""}|${state.settings.paused}|${pageReady}`;
    if (s && locationKey !== lastLocation && !locationSending && Date.now() >= locationRetryAt) {
      locationSending = true;
      const ready = pageReady, onThread = account === s.account && rootId === s.root.id;
      if (rootId === s.root.id) window.postMessage({ channel: "blocksb:replay:v1" }, location.origin);
      send("LOCATION", { account, postId: rootId, root: focal, pageReady, sort: pageReady ? "recent" : "unknown", sessionId: s.id })
        .then(ack => {
          if (state.session?.id !== s.id || route() !== rootId || viewer() !== account) return;
          // A sent message is not an activation acknowledgement. Retry a transient route mismatch,
          // and serialize notifications so an older not-ready update cannot overtake a ready one.
          if (ack?.sessionId === s.id && ack.onThread === onThread && ack.pageReady === (onThread && ready)
            && ack.active === (!s.stopped && onThread && (!s.sortRequired || ready))) {
            lastLocation = locationKey; locationRetryAt = 0; locationError = "";
            Object.assign(state.session, ack);
          } else { lastLocation = ""; locationRetryAt = Date.now() + 1500; }
          return refresh();
        }).catch(e => {
          if (state.session?.id === s.id) { lastLocation = ""; locationRetryAt = Date.now() + 2500; locationError = t("ui_could_not_sync_task_status", String(e.message)); }
        }).finally(() => { locationSending = false; schedule(); });
    }
    const active = pageReady && s && !s.stopped && !s.paused && !state.settings.paused && s.active && s.account === account && rootId === s.root.id;
    for (const article of rows) {
      const p = readPost(article);
      if (!p) { restore(article); article.querySelector(".blocksb-comment-tools")?.remove(); article.querySelector(".blocksb-observer-marker")?.remove(); continue; }
      observerMarker(article, p); replyTools(article, p);
      if (kept(p)) { restore(article); clearMask(article); commentTools(article, p, null, null, rootId); continue; }
      const old = rowState.get(article);
      const decision = s?.root.id === rootId ? s.results[p.id] : null;
      // The classification response already confirms durable enqueue, before the X request completes.
      const h = historyFor(p, account) || (decision?.historyId ? { id: decision.historyId, rootId, status: "pending", updated: Date.now() } : null);
      const queued = ["pending", "running"].includes(h?.status) && !h?.waitingFollowing;
      const manualHide = !kept(p) && !h?.undoRequested && taskMayHide(p, h) && (isBlocked(h) || queued) && !white(p) && (p.handle === s.root.handle || !skipFollowing(p)) && p.handle !== account;
      const observedRemoval = observerRemoval(p);
      const namedRemoval = nameRemoval(p);
      const hide = manualHide || !!observedRemoval || !!namedRemoval;
      if (old && !hide && ["failed", "uncertain"].includes(h?.status) && !reportedFailures.has(h.id)) {
        reportedFailures.add(h.id);
        while (reportedFailures.size > 5000) reportedFailures.delete(reportedFailures.values().next().value);
        toast(t("ui_block_for_did_not_complete_replies_restored_check_the_trash", p.handle));
      }
      if (old && (old.id !== p.id || !hide || old.mode !== "removed")) restore(article);
      if (hide) {
        const removal = manualHide ? h : observedRemoval || namedRemoval;
        const recent = ["pending", "running", "simulated"].includes(removal.status) || ["blocked", "submitted"].includes(removal.status) && Date.now() - removal.updated < 6000;
        removeCard(article, p, recent, false, manualHide ? "agreement" : observedRemoval ? "observer" : "name"); continue;
      }
      commentTools(article, p, decision, h, rootId);
      const filtered = nameResults.get(p.id)?.result;
      const maskKey = `filter:${viewer()}:${p.id}:${nameEpoch}`;
      if (rootId && nameEnabled() && !state.settings.paused && !nameProtected(p) && nameContext(p) && filtered?.action === "mask" && !revealedMasks.has(maskKey)) {
        applyMask(article, maskKey, t("ui_filter_mask", (filtered.names || []).join(" / ")), "name");
      } else if (!observerMask(article, p)) maskCard(article, p, decision);
    }
    // Existing candidates come from DOM scans. New responses may add candidates after activation;
    // replayed old network data supplies context only. Both paths share deduplication and ancestry checks.
    failure = "";
    if (active && !state.modelError && state.settings.configured) for (const raw of metadata.values()) {
      const p = mergeContext(contextPosts.get(raw.id), raw);
      if (kept(p) || analysisHandledOnPage(p) || nameMatches(p) || (analysisRetries.get(`${s.id}:${p.id}`) || 0) > Date.now()) continue;
      if (busy.size >= 2) break;
      if (!p.domSeen && !(p.networkAt > 0 && p.networkAt >= s.created)) continue;
      if (hasDecision(p) || busy.has(`${s.id}:${p.id}`) || p.id === s.root.id || p.handle === account || p.handle === s.root.handle || white(p) || skipFollowing(p) || s.excluded.includes(p.handle) || isBlocked(historyFor(p, account))) continue;
      if (!p.conversationId || p.conversationId !== s.root.conversationId) continue;
      const chain = ancestors(p, s.root);
      if (!chain) { failure = "context"; continue; }
      const token = `${s.id}:${p.id}`; busy.add(token);
      const fingerprint = `${p.text}|${p.parentId}|${chain[0]?.text || ""}`;
      if (skipped.get(token) === fingerprint) { busy.delete(token); continue; }
      const analysisRevision = state.settings.analysisRevision;
      send("CLASSIFY", { sessionId: s.id, account, reply: p, parent: chain[0] || null, ancestors: chain }).then(result => {
        if (state.settings.analysisRevision !== analysisRevision) return;
        if (state.session?.id === s.id && result.action !== "skip") { state.session.results[p.id] = result; indexSnapshot(); }
        schedule();
        if (result.action === "skip" && result.why === "account-busy") {
          analysisRetries.set(token, Date.now() + 2000);
          while (analysisRetries.size > 2500) analysisRetries.delete(analysisRetries.keys().next().value);
        } else if (result.action === "skip" && result.why !== "config-changed") rememberSkipped(token, fingerprint);
      }).catch(e => {
        if (state.settings.analysisRevision !== analysisRevision) return;
        // A storage/validation failure must not resubmit the same comment and consume more credit.
        // Explicit service recovery or pause/resume clears this local latch.
        rememberSkipped(token, fingerprint);
        if (!state.modelError && state.session?.id === s.id) toast(e.message);
      }).finally(() => { busy.delete(token); clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 150); });
    }
    advanceComments(active); updateOverlay();
  }
  function rememberSkipped(token, fingerprint) {
    skipped.delete(token); skipped.set(token, fingerprint);
    // Larger than the live metadata window; old offscreen replies must not grow this forever.
    while (skipped.size > 5000) skipped.delete(skipped.keys().next().value);
  }
  pageObserver = new MutationObserver(records => {
    if (records.some(r => {
      const node = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      const owned = "#blocksb-overlay,.blocksb-comment-tools,.blocksb-observer-marker,.blocksb-comment-mask,.blocksb-flying-card,.blocksb-menu-item";
      if (node?.closest?.(owned)) return false;
      const changed = [...r.addedNodes, ...r.removedNodes];
      return !changed.length || !changed.every(n => n.nodeType === 1 && n.matches(owned));
    })) schedule();
  });
  pageObserver.observe(document.body, { childList: true, subtree: true });
  listen(document, "scroll", e => { if (e.target !== host && !host.contains(e.target)) hideProbabilityPanel(); hideReplyMenu(); schedule(); }, { passive: true, capture: true });
  listen(window, "resize", () => { hideProbabilityPanel(); schedule(); }, { passive: true });
  let previous = "";
  // Restore rows immediately on route/account changes, even while a background snapshot is pending.
  pollTimer = setInterval(() => { if (!contextAlive() || document.hidden) return; alignTrash(); const key = `${location.href}|${viewer()}`; if (key !== previous) { previous = key; schedule(); void refresh(); } else if (featureEnabled() || observerEnabled() || nameEnabled()) schedule(); }, 900);
  function onStateChanged(message) { if (contextAlive() && message?.type === "STATE_CHANGED") { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 100); } }
  chrome.runtime.onMessage.addListener(onStateChanged);
  void refresh();
})();
