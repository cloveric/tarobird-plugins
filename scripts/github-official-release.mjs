import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { catalogTag, downloadUrl, repository } from "./publish-official-release.mjs";

const releases = `repos/${repository}/releases`;
const lockRef = "tags/official-catalog-publish-lock";
const redirects = new Set(["https://release-assets.githubusercontent.com", "https://objects.githubusercontent.com"]);
const assetDigest = bytes => createHash("sha256").update(bytes).digest("hex");

function gh(args, { input, maximum = 4 * 1024 * 1024 } = {}) {
  return execFileSync("gh", args, { stdio: ["pipe", "pipe", "pipe"], input, maxBuffer: maximum, timeout: 90_000 });
}

function api(endpoint, method = "GET", body) {
  const args = ["api", endpoint, "--method", method];
  if (body !== undefined) args.push("--input", "-");
  const bytes = gh(args, { input: body === undefined ? undefined : JSON.stringify(body) });
  return bytes.length ? JSON.parse(bytes) : undefined;
}

async function publicBytes(tag, name, limit) {
  let url = new URL(downloadUrl(encodeURIComponent(tag), encodeURIComponent(name)));
  const options = { redirect: "manual", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(30_000) };
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetch(url, options);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      url = new URL(response.headers.get("location"), url);
      if (!redirects.has(url.origin) || url.username || url.password || url.hash) throw new Error("Untrusted GitHub download redirect.");
      continue;
    }
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
      await response.body?.cancel();
      throw new Error(`Cannot verify public download ${tag}/${name} (HTTP ${response.status}).`);
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > limit) throw new Error(`Public download ${name} exceeds its size limit.`);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, length);
  }
  throw new Error("Too many GitHub release download redirects.");
}

const list = () => JSON.parse(gh(["api", "--paginate", "--slurp", releases + "?per_page=100"])).flat();

function get(tag) {
  try {
    return api(releases + "/tags/" + encodeURIComponent(tag));
  } catch (error) {
    if (!String(error.stderr).includes("HTTP 404")) throw error;
    return list().find(release => release.tag_name === tag);
  }
}

function assertOwnDraft(release, marker) {
  if (!release.draft || release.prerelease || release.body !== marker) {
    throw new Error(`Release ${release.tag_name} is not a matching draft created by the official publisher. Leave it in place and review it separately.`);
  }
}

function draftMarker(files) {
  return "TaroBird official publisher v1\n\n" +
    [...files].map(([name, bytes]) => `${assetDigest(bytes)}  ${name}`).join("\n");
}

export function githubPublisher() {
  return {
    get,
    hasArchive: () => list().some(release => release.tag_name.startsWith(catalogTag + "-archive-")),
    resolveCommit(tag) {
      if (tag !== "main") api(`repos/${repository}/git/ref/tags/${encodeURIComponent(tag)}`);
      const commit = api(`repos/${repository}/commits/${encodeURIComponent(tag)}`);
      return { sha: commit.sha, date: commit.commit.committer.date };
    },
    readPublic: publicBytes,
    assertDraft: (release, files) => assertOwnDraft(release, draftMarker(files)),
    async retryRead(read) {
      for (let attempt = 0; ; attempt++) {
        try { return await read(); }
        catch (error) {
          if (attempt === 3) throw error;
          await setTimeout(500 * 2 ** attempt);
        }
      }
    },
    async stage(tag, target, files) {
      const marker = draftMarker(files);
      let release = get(tag);
      if (!release) {
        release = api(releases, "POST", {
          tag_name: tag, target_commitish: target, name: tag, body: marker, draft: true, prerelease: false, make_latest: "false",
        });
      }
      assertOwnDraft(release, marker);
      const directory = await mkdtemp(join(tmpdir(), "tarobird-official-assets-"));
      try {
        for (const [name, bytes] of files) {
          const existing = release.assets.find(asset => asset.name === name);
          // GitHub can leave a zero-byte starter asset after a failed upload.
          if (existing?.state === "starter" && existing.size === 0) api(releases + "/assets/" + existing.id, "DELETE");
          else if (existing) continue;
          const file = join(directory, name);
          await writeFile(file, bytes, { mode: 0o600 });
          gh(["release", "upload", tag, file, "--repo", repository]);
        }
        release = api(releases + "/" + release.id);
        assertOwnDraft(release, marker);
        if (release.assets.length !== files.size) throw new Error(`Unexpected assets on drafted release ${tag}.`);
        for (const [name, bytes] of files) {
          const asset = release.assets.find(item => item.name === name);
          if (!asset || asset.state !== "uploaded" || asset.size !== bytes.length) throw new Error(`Draft upload failed for ${tag}/${name}.`);
          const uploaded = gh(["api", releases + "/assets/" + asset.id, "-H", "Accept: application/octet-stream"], { maximum: bytes.length + 4096 });
          if (!uploaded.equals(bytes)) throw new Error(`Draft readback differs for ${tag}/${name}.`);
        }
        return release;
      } catch (cause) {
        throw new Error(`Staging or verifying draft ${tag} failed. Existing catalog assets were preserved.`, { cause });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    move(id, tag, draft) {
      const updated = api(releases + "/" + id, "PATCH", { tag_name: tag, draft, prerelease: false, make_latest: "false" });
      if (updated.tag_name !== tag || updated.draft !== draft || updated.prerelease) throw new Error(`GitHub did not confirm the release transition to ${tag}.`);
      return updated;
    },
  };
}

/** Serialize all production mutations using an atomic GitHub ref creation. */
export async function withPublishLock(run) {
  const sha = api(`repos/${repository}/git/ref/heads/main`).object.sha;
  try {
    api(`repos/${repository}/git/refs`, "POST", { ref: "refs/" + lockRef, sha });
  } catch (cause) {
    throw new Error("Could not acquire official-catalog-publish-lock. Another publication may be running or require recovery.", { cause });
  }
  let recoveryRequired = false;
  try {
    return await run();
  } catch (error) {
    recoveryRequired = error.recoveryRequired;
    throw error;
  } finally {
    if (!recoveryRequired) api(`repos/${repository}/git/refs/${lockRef}`, "DELETE");
  }
}
