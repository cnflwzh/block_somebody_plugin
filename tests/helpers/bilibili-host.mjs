/** Extend older X-only host fixtures with the APIs used by the Bilibili worker.
 * Multiple modules subscribe to Chrome events; a fixture must not replace the first listener. */
export function installBilibiliHost(host = globalThis.chrome) {
  host.storage.onChanged ??= { addListener() {} };
  host.alarms.get ??= async () => ({});
  for (const event of [host.alarms.onAlarm, host.tabs.onRemoved, host.cookies.onChanged]) {
    const register = event.addListener.bind(event), listeners = [];
    event.addListener = listener => {
      listeners.push(listener);
      register((...args) => { for (const callback of listeners) callback(...args); });
    };
  }
  const getCookie = host.cookies.get?.bind(host.cookies);
  host.cookies.get = options => options.url?.includes("bilibili.com") ? Promise.resolve(null) : getCookie?.(options);
}
