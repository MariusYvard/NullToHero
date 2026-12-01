import { createHmac, randomUUID, randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { sqliteAccountBackend } from "./accounts-sql-backend.mjs";
import { githubAccountBackend } from "./accounts-github.mjs";

const derive = promisify(scrypt);
const ADMIN = "admin";
const MAX_ACCOUNTS = 200;
const accountView = ({ email, roles, active }) => ({ email, roles, active });

export class AccountError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const unavailable = () => new AccountError(503, "account storage unavailable");
const isAdmin = account => account.active && account.roles.includes(ADMIN);

function restBackend(env, fetchImpl, provider, site) {
  const { NTH_CMS_ACCOUNTS_URL: url, NTH_CMS_ACCOUNTS_TOKEN: token } = env;
  let base;
  try { base = new URL(url); } catch { throw unavailable(); }
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash
      || !token) throw unavailable();
  const root = base.href.replace(/\/$/, "");
  const select = `nth_cms_account_state?site=eq.${site}`;

  async function request(path, method = "GET", body, prefer) {
    try {
      const headers = { "content-type": "application/json", "cache-control": "no-store" };
      if (provider === "supabase") headers.apikey = token;
      if (provider === "postgrest" || !token.startsWith("sb_secret_")) headers.authorization = `Bearer ${token}`;
      if (prefer) headers.prefer = prefer;
      const res = await fetchImpl(`${root}/${path}`, {
        method, headers, body: JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw unavailable();
      return await res.json();
    } catch { throw unavailable(); }
  }

  return {
    async read() {
      const rows = await request(`${select}&select=revision,accounts,audit`);
      if (!Array.isArray(rows)) throw unavailable();
      if (!rows.length) return null;
      return rows[0];
    },
    async init(state) {
      await request("nth_cms_account_state?on_conflict=site", "POST", { site, ...state },
        "resolution=ignore-duplicates,return=representation");
    },
    async save(revision, state) {
      const rows = await request(`${select}&revision=eq.${encodeURIComponent(revision)}`, "PATCH", state, "return=representation");
      if (!Array.isArray(rows)) throw unavailable();
      return rows.length === 1;
    },
    async allowLogin(key) {
      const allowed = await request("rpc/nth_cms_allow_login", "POST", { p_site: site, p_key: key });
      if (typeof allowed !== "boolean") throw unavailable();
      return allowed;
    },
  };
}

function databaseBackend(env, fetchImpl, provider, site) {
  if (provider === "d1" || provider === "sqlite") {
    const binding = env.NTH_CMS_ACCOUNTS_DB;
    if (provider === "d1" && typeof binding?.withSession === "function") {
      // Use the primary for each request so account revocation cannot read a lagging replica.
      const session = binding.withSession("first-primary");
      return sqliteAccountBackend((query, params) => session.prepare(query).bind(...params).first(), site);
    } else if (provider === "sqlite" && typeof binding?.prepare === "function") {
      return sqliteAccountBackend((query, params) => binding.prepare(query).get(...params), site);
    }
  } else if (provider === "supabase" || provider === "postgrest") {
    return restBackend(env, fetchImpl, provider, site);
  }
}

export function accountStore(env, fetchImpl, provider = "supabase", rateProvider) {
  const site = env.NTH_CMS_ACCOUNTS_SITE;
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(site || "")) throw unavailable();
  const database = databaseBackend(env, fetchImpl, provider === "github" ? rateProvider || "none" : provider, site);
  const backend = provider === "github" ? githubAccountBackend(env, fetchImpl, site) : database;
  if (!backend || !database) throw unavailable();

  async function run(method, ...args) {
    try { return await (method === "allowLogin" ? database : backend)[method](...args); }
    catch { throw unavailable(); }
  }
  return {
    async read() {
      const state = await run("read");
      if (state === null) return null;
      if (typeof state?.revision !== "string" || !Array.isArray(state.accounts) || !Array.isArray(state.audit)) throw unavailable();
      return state;
    },
    async init(accounts) {
      const seed = [...new Map(accounts.map(account => [account.email, account])).values()];
      const records = seed.map(account => ({ ...account, active: true, version: randomUUID() }));
      if (records.length > MAX_ACCOUNTS || !records.some(isAdmin)) throw unavailable();
      await run("init", { revision: randomUUID(), accounts: records, audit: [] });
    },
    async save(state, accounts, audit) {
      if (!await run("save", state.revision, { revision: randomUUID(), accounts, audit })) {
        throw new AccountError(409, "accounts changed; reload and retry");
      }
    },
    async allowLogin(email) {
      const key = createHmac("sha256", env.NTH_CMS_SESSION_SECRET).update(email).digest("hex");
      if (!await run("allowLogin", key)) throw new AccountError(429, "too many sign-in attempts");
    },
  };
}

async function newPassword(password) {
  if (typeof password !== "string" || password.length < 12 || Buffer.byteLength(password) > 256) {
    throw new AccountError(422, "password must have at least 12 characters and at most 256 bytes");
  }
  const salt = randomBytes(16);
  const key = await derive(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function manageAccounts(store, state, actor, input, policy, now) {
  if (!isAdmin(actor)) throw new AccountError(403, "account administration requires the admin role");
  const roles = [...new Set([ADMIN, ...policy.requiredRoles, ...policy.rules.flatMap(rule => rule.roles)])];
  const view = (accounts, audit) => ({ actor: actor.email, roles, accounts: accounts.map(accountView), audit });
  if (input?.operation === "list") return view(state.accounts, state.audit);

  const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || /[\x00-\x1f\x7f]/.test(email)) {
    throw new AccountError(422, "invalid email address");
  }
  const operation = input.operation;
  const target = state.accounts.find(account => account.email === email);
  if (operation === "create" ? target : !target) {
    throw new AccountError(operation === "create" ? 409 : 404,
      operation === "create" ? "account already exists" : "account not found");
  }

  let next = { ...target, email, version: randomUUID() };
  if (operation === "create" || operation === "roles") {
    if (!Array.isArray(input.roles) || !input.roles.length || input.roles.length > roles.length
        || input.roles.some(role => !roles.includes(role))) throw new AccountError(422, "invalid roles");
    next.roles = [...new Set(input.roles)];
  }
  switch (operation) {
    case "create":
      if (state.accounts.length >= MAX_ACCOUNTS) throw new AccountError(422, "account limit reached");
      next.active = true;
      next.password = await newPassword(input.password);
      break;
    case "roles":
    case "revoke":
      break;
    case "reset":
      next.password = await newPassword(input.password);
      break;
    case "disable":
    case "enable":
      next.active = operation === "enable";
      break;
    case "remove":
      next = null;
      break;
    default:
      throw new AccountError(422, "unknown account operation");
  }

  const accounts = state.accounts.filter(account => account.email !== email);
  if (next) accounts.push(next);
  accounts.sort((a, b) => a.email.localeCompare(b.email));
  if (!accounts.some(isAdmin)) throw new AccountError(409, "at least one active administrator is required");
  const audit = [{ at: new Date(now).toISOString(), actor: actor.email, operation, email,
    ...(operation === "roles" || operation === "create" ? { roles: next.roles } : {}),
  }, ...state.audit].slice(0, 100);
  await store.save(state, accounts, audit);
  return view(accounts, audit);
}
