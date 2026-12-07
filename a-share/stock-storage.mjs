const stockStorageProtocol = "tarobird.plugin.v1";
let stockStorageRequestId = 0;

function requestStockStorage(method, fields = {}) {
  return new Promise((resolve, reject) => {
    const id = "stock-storage-" + (++stockStorageRequestId);
    const finish = () => {
      clearTimeout(timeout);
      window.removeEventListener("message", receive);
    };
    const receive = event => {
      const data = event.data;
      if (event.source !== window.parent || data?.protocol !== stockStorageProtocol || data.id !== id) return;
      finish();
      if (data.ok === true) resolve(data.result);
      else reject(new Error("stock_storage_unavailable"));
    };
    const timeout = setTimeout(() => {
      finish();
      reject(new Error("stock_storage_timeout"));
    }, 4000);
    window.addEventListener("message", receive);
    window.parent.postMessage({ protocol: stockStorageProtocol, id, method, ...fields }, "*");
  });
}

export async function openStockStorage() {
  if (window.parent === window) {
    const storage = window.localStorage;
    return {
      read: async key => storage.getItem(key),
      write: async (key, value) => storage.setItem(key, value),
    };
  }

  const host = await requestStockStorage("host.hello");
  if (host?.pluginId !== "cloveric.a-share" || !Array.isArray(host.grantedCapabilities)
    || !host.grantedCapabilities.includes("storage.device")) {
    throw new Error("stock_storage_unavailable");
  }
  return {
    async read(key) {
      const result = await requestStockStorage("storage.get", { key });
      if (result !== null && typeof result !== "string") throw new Error("stock_storage_unavailable");
      return result;
    },
    async write(key, value) {
      if (await requestStockStorage("storage.set", { key, value }) !== true) throw new Error("stock_storage_unavailable");
    },
  };
}
