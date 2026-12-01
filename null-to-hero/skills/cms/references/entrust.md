---
name: cms-entrust
version: 1.0.0
description: >
  The full chain that turns a finished site into one its owner can edit: read the
  site, propose the fields, review them, declare them, compile the editor and the
  bridge, mint the accounts, and hand over the sheet of manual steps. Backs
  /cms entrust and /cms scaffold.
---

# Entrusting a site

Six steps, in this order. Each one is reversible until step 4, and step 4 is the
one that rewrites the pages.

## 1. Read the site

    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/content-map.mjs" . --json

It answers what could safely be entrusted and, just as usefully, what could not.
A file that carries a GENERATED marker, a file git does not track, anything under
a build directory: all refused, because a client who edits a file the next build
overwrites loses their words and nothing fails.

Two shapes come back. A site whose content already lives in front matter or JSON
needs no extraction: go to step 3. A site that holds its prose in HTML reports it
under `hardcoded`, and that is step 2.

## 2. Propose the fields

    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/content-carve.mjs" . 

Without `--write` it changes nothing and prints what it would do. Read the
proposal before writing it. The naming is mechanical and the grouping is blunt on
purpose, which is covered in [carve.md](carve.md) along with what to look for.

## 3. Declare, by hand

`CONTENT.md` is the only file written by hand. It names the branch, the roles, the
media folder, the theme, the language, the production branch and the repository.
`cms-scaffold.mjs init` writes a first draft from what the site already has, and
that draft is a starting point rather than an answer.

Choose these settings according to the site:

- `branch` is where the bridge writes, and it must not be the branch the host
  deploys. The workflow copies from one to the other.
- `publish` decides whether saving puts the change online. `on_save` is the
  default and the right one for a small site. `manual` adds a review step and a
  button, and it needs the token to carry Actions write, which is a different
  permission from Workflows and must not be confused with it.
- `host` selects `netlify`, `vercel`, `cloudflare-pages` or `node`. Existing
  declarations without this key still compile to Netlify.
- `accounts: managed` adds `/admin/accounts/` and the schema for the selected backend.
  Existing declarations without this key continue to read `NTH_CMS_ACCOUNTS`,
  as do sites that explicitly select `accounts: env`.
- `deploy_hook: true` calls the hosting deployment hook after publication. Set the
  GitHub Actions secret `NTH_CMS_DEPLOY_HOOK` to the hook for the production branch.

| `account_backend` | Compatible `host` values | Storage |
|---|---|---|
| `supabase` (default for existing managed configurations) | All four | PostgreSQL via the Supabase Data API |
| `postgrest` | All four | Your PostgreSQL database exposed by PostgREST over HTTPS |
| `d1` | `cloudflare-pages` | Cloudflare D1 binding on the Pages project |
| `sqlite` | `node` | SQLite file on a private persistent volume, Node.js 22.18+ |
| `github` | All four | Encrypted registries in a dedicated private GitHub repository |

Set `account_backend` explicitly for a new handover. The generated `CMS.md` gives
the migration file, environment variables or binding for that selection.

For `github`, `account_rate_backend` selects where temporary login counters live.
It defaults to SQLite on Node.js, D1 on Cloudflare Pages and PostgREST on Vercel
and Netlify. Counters stay out of Git history. Use the same repository, branch and
encryption key in the agency and client installations that share registries.

## Agency console

In a separate project, create `CONTENT.md` with a YAML block like this:

```yaml
agency: true
host: node
accounts: managed
account_backend: github
account_rate_backend: sqlite
locale: fr
agency_sites:
  - site: atelier-production
    label: Atelier
    roles: [editor, manager]
  - site: studio-production
    label: Studio
    roles: [editor]
```

From the agency project, run only the `cms-scaffold.mjs` command in step 4, then
follow the generated `CMS.md`. The agency server exposes `/admin/accounts/` on
its own HTTPS origin. Give it a dedicated
account namespace and session secret. Initialize each client's managed registry
first and use its exact `NTH_CMS_ACCOUNTS_SITE` identifier in `agency_sites`.
The role list must match the client's content and path roles. An agency admin
can manage every listed site. Clients can manage only their own site. The
console and its client sites must read from the same authoritative registry.
For SQLite, this means the same local database file. For dispersed hosts, use
shared PostgreSQL or the encrypted GitHub backend.

A shared database credential or GitHub token grants access at the storage
provider level. Share credentials only among agency-controlled servers. For
separate client stores, add `env_prefix: ATELIER` to a client entry. On the agency
server use `NTH_CMS_AGENCY_ATELIER_URL` and `NTH_CMS_AGENCY_ATELIER_TOKEN` for a
separate PostgreSQL endpoint or `NTH_CMS_AGENCY_ATELIER_GITHUB_REPO`,
`NTH_CMS_AGENCY_ATELIER_GITHUB_BRANCH`, `NTH_CMS_AGENCY_ATELIER_GITHUB_TOKEN`, and
`NTH_CMS_AGENCY_ATELIER_GITHUB_KEY` for a separate GitHub registry. With per-client
credentials, each client server holds only the credentials for its own store.

## 4. Write

    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/content-carve.mjs" . --write
    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/cms-scaffold.mjs" .

A site whose footer or navigation carries content of its own needs one more
pass, because nothing outside `<main>` is extracted from a page:

    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/content-carve.mjs" . --shared boutique --write

That puts the shared fragments into one entry, named by you rather than guessed.
See [carve.md](carve.md).

The first rewrites the pages, replacing each extracted value with its token, and
writes `content/*.json`. It checks itself: every page is refilled from its own
values and compared with the original, and any page that does not come back
identical is named. A doubled space that HTML collapses anyway is the usual
cause; anything else deserves a look before continuing.

The second compiles CONTENT.md into the site's CMS artefacts and refuses to overwrite one
that already exists and differs. That refusal is the feature: a generator that
overwrites is a generator that eats the fix somebody made at two in the morning.
Use `--check` to compare only, `--force` to rewrite what has drifted.

Then the editor itself:

    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/vendor-decap.mjs" .

It vendors the whole bundle, entry plus chunks. Vendoring the entry alone gives a
login screen that loads and an editor that never opens, and the failure shows up
as a network error in a console the client will not have open.

## 5. Wire the build

The site's own build calls `nth-content.mjs` once its pages are otherwise final.
That is what resolves the tokens and writes the copies the preview displays.
Without the call the site publishes its braces, and `cms-lint` says so (CMS-29).

On a site with its own build script, the call goes at the end of it. On a site
with none, it becomes the build command.

## 6. Hand over

    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/cms-account.mjs" add someone@example.com --roles admin,editor
    node "${CLAUDE_PLUGIN_ROOT}/tools/cms/cms-lint.mjs" .

Use `admin,editor` for the initial managed account if `editor` is an editing
role in the site. For environment accounts, use the editing roles declared by
the site. `CMS.md` gives the setup and verification steps for the chosen host.

To migrate a site, keep the repository, branches, account database and session
secret consistent for the same site. Generate into a clean checkout, review the
diff, then retire the old host's adapter before switching traffic. Keep the API
and `/admin/` on the same origin. Publish a public build directory that includes
`admin/` and excludes server files. Test login, image upload, save and publication
from the host's production branch configuration before switching the domain.

For Cloudflare Pages, use a compatibility date with `node:crypto` support and
check the Functions CPU budget for scrypt login and password changes. For test
deployments, use a separate account namespace and a separate content repository
or scoped test token. Keep production server secrets out of preview builds.

## What to tell the owner

Three sentences, no more. Their words live under `content/`, the editor is at
`/admin/`, and the site rebuilds itself when they save. Everything else they will
discover by using it, which is what the field hints, the counters and the preview
are for.

## Verification, in the order that catches the most

| Command | What it proves |
|---|---|
| `cms-scaffold --check` | No compiled file has been edited by hand |
| `cms-lint` | 29 checks Decap's own schema cannot run |
| `node nth-content.mjs --check` | Every token resolves to a value |
| Open `/admin/`, sign in, change a word, publish | The four things no check can see |
