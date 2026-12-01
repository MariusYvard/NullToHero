---
name: cms-operate
version: 1.0.0
description: >
  Running an entrusted site: accounts, checks, the handover sheet, the write
  quota, going back a version, and what to do when a client says it stopped
  working. Backs /cms accounts, /cms check and /cms handover.
---

# Operating an entrusted site

## Accounts

For `accounts: managed`, prepare the selected storage backend as described in
the generated `CMS.md` and create the first account with `admin` plus an editing
role if needed.

    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/cms-account.mjs" add owner@example.com --roles admin,editor

On migration use the existing account JSON and give one existing account `admin`
before the import. Signing in at `/admin/accounts/` with that account imports the
initial registry. Once verified, remove the seed variable. The console provisions
accounts, changes their roles, resets passwords, suspends or reactivates accounts,
deletes accounts, and revokes their sessions. It keeps the last 100 changes with
the administrator, account and time. Keep another administrator for recovery.

Roles in `CONTENT.md` govern editing and individual paths. The reserved `admin`
role governs account administration. The last active administrator cannot be
disabled, deleted or demoted. Login attempts are limited per address and site.

For `accounts: env`, mint or update the account JSON with `cms-account.mjs` and
redeploy its environment value. Use standard input for a chosen password. To invalidate these legacy cookies immediately, rotate
the session secret as well.

When moving an existing managed site to a different backend, pause account
changes, provision the new schema, and transfer that site's private registry row
(`site`, `revision`, `accounts`, `audit`). The registry contains password hashes.
Keep it in a private backup or server-side database transfer. PostgreSQL uses
JSONB and D1/SQLite use JSON text for `accounts` and `audit`. The login counters
are temporary. Clear any old bootstrap variable, rotate the session secret and
verify an administrator can sign in before directing traffic to the new backend.

With GitHub storage, the repository holds encrypted registry versions, including
in its history. Protect access to the repository and keep the encryption key in
the server's secret manager and a private recovery backup. An agency console and
its client sites use distinct session secrets. Use a dedicated registry repository
with tightly scoped write access and leave force pushes disabled. Restoration of
an older Git revision is a registry restore. Review accounts and rotate session
secrets before resuming traffic. Changing the encryption key requires re-encrypting
the registry before changing the deployed key. GitHub API quotas apply to registry
reads and updates. Choose a database backend for sites with high traffic.

## Checks

    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/cms-lint.mjs" .
    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/cms-scaffold.mjs" --check .

The first runs 29 checks that Decap's own schema cannot: a collection folder
outside the allow-list, a public folder that makes every image URL point at the
repository path, a declared locale the editor does not ship, a workflow that
watches the wrong branch, a build that never calls `nth-content.mjs`. The second
reports any compiled file that has been edited by hand.

Neither can see the four things listed at the end of `CMS.md`, because neither
leaves the repository. Three of the four are visible from inside the deployed
bridge, and only from there:

    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/cms-diagnose.mjs" https://the-site.example owner@example.com

It signs in as an existing account, asks the bridge for its own state, and prints
booleans: which of the four variables are set on the context being served, how
many accounts the bridge can read, whether the token reads the repository,
whether it may write contents, whether it is wider than it should be, whether the
two branches exist, whether the publish workflow is readable and when it last
ran. It exits 1 when something that must hold does not.

The answer is booleans and dates, never values. A diagnostic that returned the
value of a variable would be a way to read the variables through the editor, and
every account that can sign in could use it.

The password is read from the keyboard without echo, or from standard input when
it is piped. It is never a command-line argument, because an argument is in the
shell history and in the process table.

The fourth thing, the domain's DNS, stays out of reach: the bridge does not know
by what name it was reached. Whether the host serves the production branch stays
a matter of looking, though a workflow that ran and a production branch that
exists narrow it to the host's own setting.

## Replacing the token

A fine-grained token expires, and it does not announce it: it stops writing on a
Tuesday and the client calls to say the editor is broken. GitHub returns the
expiry date on every REST response made with the token, so the bridge already
knows it. Under three weeks it writes `{"cms":"token-expiry","days":n}` into the
host's function log on every action, and `cms-diagnose.mjs` prints it as a date.

The order matters, and it is the opposite of the intuitive one:

1. Mint the new token in GitHub, same repository, `Contents` in write, nothing
   else, and above all not `Workflows`.
2. Set `NTH_CMS_GITHUB_TOKEN` to the new value on the host, on the deploy context
   that is actually served.
3. Deploy the new server configuration in the intended hosting environment.
4. Run `cms-diagnose.mjs` and read the new expiry date. Until it moves, the
   change has not landed.
5. Revoke the old token in GitHub, once, and not before step 4.

Revoking first turns a five-minute operation into an outage: between the
revocation and the redeploy, every save fails. The bridge holds no state and no
cache of its own, so nothing else has to be flushed.

A token without a declared expiry is not the good news it looks like. It never
warns because there is nothing to warn about, and it outlives the client
relationship it was minted for.

## The write quota

Declared in `CONTENT.md`, counted from the branch's commit history, and returned
to the browser with every save so the editor can show what is left. It exists
because an editor is a write endpoint on somebody else's repository, and a loop in
a client's browser should cost them a message rather than ten thousand commits.

## Going back

Every entry has a previous version, and the editor offers it as a button that
arms on the first click and acts on the second. Underneath it is the file's
history on the content branch, so a restore is a commit rather than a deletion.

## When a client says it stopped working

| Symptom | First thing to look at |
|---|---|
| Anything at all, before guessing | `cms-diagnose.mjs`, which answers from inside the deployment rather than from the repository |
| The sign-in refuses a password that used to work | Account state in `/admin/accounts/`, or `NTH_CMS_ACCOUNTS` in legacy mode |
| Saving reports a refusal | The allow-list: the path is outside `cms-policy.json`, whatever the interface offered |
| Saving reported nothing for months and now refuses everything | The token's expiry date, which the log has been naming for three weeks |
| Saving works, the site does not change | The workflow, and whether the host deploys the production branch |
| The preview shows braces | The build does not call `nth-content.mjs` |
| The preview is empty | `admin/preview/` is written at build time and gitignored; a deploy that did not run the build has none |
| The editor loads then goes blank | A vendored chunk is missing; re-run `vendor-decap.mjs` |

## The handover sheet

`CMS.md` is compiled, so regenerating it is `cms-scaffold` and editing it by hand
is pointless. It carries this site's real values and it ends by naming what no
check can establish from the repository: the rights the token actually holds,
whether the variables are set on the right context, which branch the host
deploys, the domain's DNS. Read it with the person who will do those steps, then
run `cms-diagnose.mjs` once the steps are done: the first three stop being a
matter of trust the moment the bridge is up.
