const UPDATE_LIMIT = `INSERT INTO nth_cms_login_limit (site, bucket, expires_at, attempts)
  VALUES (?, ?, ?, 1)
  ON CONFLICT (site, bucket) DO UPDATE SET
    expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END,
    attempts = CASE WHEN expires_at <= ? THEN 1 ELSE min(attempts + 1, ?) END
  RETURNING attempts`;

export function sqliteAccountBackend(query, site) {
  return {
    async read() {
      const state = await query("SELECT revision, accounts, audit FROM nth_cms_account_state WHERE site = ?", [site]);
      return state ? { ...state, accounts: JSON.parse(state.accounts), audit: JSON.parse(state.audit) } : null;
    },
    async init(state) {
      await query(`INSERT INTO nth_cms_account_state (site, revision, accounts, audit)
        VALUES (?, ?, ?, ?) ON CONFLICT (site) DO NOTHING RETURNING revision`,
      [site, state.revision, JSON.stringify(state.accounts), JSON.stringify(state.audit)]);
    },
    async save(revision, state) {
      const saved = await query(`UPDATE nth_cms_account_state SET revision = ?, accounts = ?, audit = ?
        WHERE site = ? AND revision = ? RETURNING revision`,
      [state.revision, JSON.stringify(state.accounts), JSON.stringify(state.audit), site, revision]);
      return saved !== null && saved !== undefined;
    },
    async allowLogin(key) {
      const now = Date.now();
      const check = async (bucket, window, limit) => {
        const row = await query(UPDATE_LIMIT, [site, bucket, now + window, now, now, limit + 1]);
        return row.attempts <= limit;
      };
      if (!await check("site", 60_000, 120)) return false;
      await query("DELETE FROM nth_cms_login_limit WHERE site = ? AND expires_at <= ?", [site, now]);
      return check(key, 600_000, 12);
    },
  };
}
