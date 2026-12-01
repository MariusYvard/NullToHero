import { Buffer } from "node:buffer";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function githubAccountBackend(env, fetchImpl, site) {
  const repo = env.NTH_CMS_ACCOUNTS_GITHUB_REPO?.toLowerCase();
  const branch = env.NTH_CMS_ACCOUNTS_GITHUB_BRANCH || "main";
  const token = env.NTH_CMS_ACCOUNTS_GITHUB_TOKEN;
  const encoded = env.NTH_CMS_ACCOUNTS_GITHUB_KEY || "";
  if (!repo || !/^[a-z0-9-]+\/[a-z0-9_.-]+$/.test(repo) || repo === env.NTH_CMS_REPO?.toLowerCase()
      || !/^[a-zA-Z0-9._/-]+$/.test(branch) || !token || !/^[A-Za-z0-9_-]{43}$/.test(encoded)) return null;
  const key = Buffer.from(encoded, "base64url");
  const aad = Buffer.from(JSON.stringify([repo, branch, site]));
  const base = `https://api.github.com/repos/${repo}`;
  const path = `/contents/registries/${site}.json`;

  const request = (suffix, method = "GET", body) => fetchImpl(`${base}${suffix}`, {
    method, redirect: "manual", signal: AbortSignal.timeout(7000), body: JSON.stringify(body),
    headers: {
      authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json",
      "cache-control": "no-cache, no-store", "user-agent": "NullToHero-CMS",
    },
  });

  async function checkPrivate() {
    const response = await request("");
    const repository = response.ok ? await response.json() : null;
    if (repository?.private !== true || repository.visibility !== "private") throw new Error("private account repository required");
  }

  function encrypt(state) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(aad);
    const data = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
    return JSON.stringify({ v: 1, iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), data: data.toString("base64url") });
  }

  function decrypt(content) {
    const envelope = JSON.parse(Buffer.from(content, "base64").toString("utf8"));
    if (envelope.v !== 1) throw new Error("invalid account envelope");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64url"), { authTagLength: 16 })
      .setAAD(aad).setAuthTag(Buffer.from(envelope.tag, "base64url"));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64url")), decipher.final()]).toString("utf8"));
  }

  async function read() {
    const response = await request(`${path}?ref=${encodeURIComponent(branch)}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("account registry read failed");
    const file = await response.json();
    if (file.type !== "file" || file.encoding !== "base64" || !/^[0-9a-f]{40,64}$/.test(file.sha)) throw new Error("invalid account file");
    return { sha: file.sha, state: decrypt(file.content) };
  }

  const write = (state, sha) => request(path, "PUT", {
    message: "Update CMS account registry", branch, content: Buffer.from(encrypt(state)).toString("base64"), ...(sha ? { sha } : {}),
  });

  return {
    async read() { await checkPrivate(); return (await read())?.state ?? null; },
    async init(state) {
      await checkPrivate();
      const response = await write(state);
      if (response.ok || ([409, 422].includes(response.status) && await read())) return;
      throw new Error("account registry initialization failed");
    },
    async save(revision, state) {
      await checkPrivate();
      const current = await read();
      if (!current || current.state.revision !== revision) return false;
      const response = await write(state, current.sha);
      if (response.status === 409) return false;
      if (!response.ok) throw new Error("account registry write failed");
      return true;
    },
  };
}
