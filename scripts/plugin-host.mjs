// Installed tools run in an opaque frame. The parent mediates device access
// and asks the user to confirm sensitive actions. Never bypass a denial.
function pluginRequest(method, fields = {}, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const protocol = "tarobird.plugin.v1";
    // Include randomness so a reply from a previous document cannot match.
    const id = "tool-" + crypto.getRandomValues(new Uint32Array(3)).join("-");
    const parent = window.parent;
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
    };
    const receive = event => {
      const data = event.data;
      if (event.source !== parent || data?.protocol !== protocol || data.id !== id) return;
      finish();
      if (data.ok === true) resolve(data.result);
      else reject(new Error("plugin_request_denied"));
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error("plugin_request_timeout"));
    }, timeoutMs);
    window.addEventListener("message", receive);
    try {
      parent.postMessage({ protocol, id, method, ...fields }, "*");
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

async function requirePluginGrant(pluginId, capability) {
  const host = await pluginRequest("host.hello");
  if (host?.pluginId !== pluginId || !Array.isArray(host.grantedCapabilities)
    || !host.grantedCapabilities.includes(capability)) throw new Error("plugin_capability_unavailable");
}

export async function openPluginStorage(pluginId) {
  if (window.parent === window) {
    const storage = window.localStorage;
    return {
      read: async key => storage.getItem(key),
      write: async (key, value) => storage.setItem(key, value),
    };
  }
  await requirePluginGrant(pluginId, "storage.device");
  return {
    async read(key) {
      const result = await pluginRequest("storage.get", { key });
      if (result !== null && typeof result !== "string") throw new Error("plugin_storage_unavailable");
      return result;
    },
    async write(key, value) {
      if (await pluginRequest("storage.set", { key, value }) !== true) throw new Error("plugin_storage_unavailable");
    },
  };
}

export async function copyPluginText(pluginId, text) {
  if (window.parent === window) {
    await navigator.clipboard.writeText(text);
  } else {
    await requirePluginGrant(pluginId, "clipboard.write");
    if (await pluginRequest("clipboard.write", { text }, 120_000) !== true) throw new Error("plugin_copy_failed");
  }
  return true;
}

export const pluginExportLimit = 32 * 1024 * 1024;

export async function exportPluginFile(pluginId, filename, blob) {
  if (window.parent === window || !blob?.size || blob.size > pluginExportLimit) throw new Error("plugin_export_invalid");
  await requirePluginGrant(pluginId, "files.export");
  const content = new Uint8Array(await blob.arrayBuffer());
  const result = await pluginRequest("workspace.export", { filename, mime: blob.type, content }, 120_000);
  if (typeof result?.saved !== "boolean") throw new Error("plugin_export_failed");
  return result.saved;
}
