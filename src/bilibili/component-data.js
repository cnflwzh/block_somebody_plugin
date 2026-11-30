/* Bilibili stores comment data on page-world component instances. Answer synchronous reads
 * on rendered nodes with public fields only. Extension settings and decisions stay isolated. */
(() => {
  document.addEventListener("blocksb-bili-read", event => {
    const el = event.composedPath()[0];
    let value;
    if (el === document) {
      const video = window.__INITIAL_STATE__?.videoData;
      if (video) value = { bvid: video.bvid, aid: video.aid };
    } else if (el instanceof Element) {
      const props = el.__vueParentComponent?.props || el._vnode?.props;
      const data = el.__data || props?.reply || props?.subReply;
      if (data?.member && typeof data.content?.message === "string") {
        value = {
          rpid_str: data.rpid_str, rpid: data.rpid, oid_str: data.oid_str, oid: data.oid,
          parent_str: data.parent_str, parent: data.parent, root_str: data.root_str, root: data.root,
          ctime: data.ctime, member: { mid: data.member.mid, uname: String(data.member.uname || "").slice(0, 100),
            level_info: { current_level: data.member.level_info?.current_level } },
          // Keep one extra character so the collector can still detect truncation.
          content: { message: data.content.message.slice(0, 12001) }
        };
      }
    }
    if (value) el.dispatchEvent(new CustomEvent("blocksb-bili-data", { detail: JSON.stringify(value) }));
  }, true);

  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (...args) {
    const root = Reflect.apply(attach, this, args);
    if (root.mode === "open" && this.localName.startsWith("bili-comment")) {
      window.dispatchEvent(new Event("blocksb-bili-root"));
    }
    return root;
  };
})();
