// Bilibili evidence must not consume X's shared chrome.storage.local quota.
// Only the extension origin's worker opens this database; page scripts have no access.
let opening;
function database() {
  if (!opening) opening = new Promise((resolve, reject) => {
    const request = indexedDB.open("blocksb-bilibili", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state");
    request.onsuccess = () => { const db = request.result; db.onversionchange = () => { db.close(); opening = null; }; resolve(db); };
    request.onerror = () => { opening = null; reject(new Error("无法打开 B 站记录存储")); };
  });
  return opening;
}
/** Read the latest committed state, or undefined on first use. No writes or side effects beyond opening IDB. */
export async function loadState() {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state", "readonly"), request = tx.objectStore("state").get("current");
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () => reject(new Error("读取 B 站记录失败"));
  });
}
/** Commit atomically before publishing the new in-memory state or submitting an external operation. */
export async function saveState(value) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("state", "readwrite"); tx.objectStore("state").put(value, "current");
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(new Error("保存 B 站记录失败；未发送的新操作已停止"));
  });
}
