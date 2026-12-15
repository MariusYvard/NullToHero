# Modern Web Guidance catalog

Use `node null-to-hero/tools/web-guide.mjs search "container queries"` to get candidate IDs, links and a local verification prompt for each category. The search ranks identifiers, titles, feature names and a small set of common English and French synonyms. An empty result means no keyword matched. Try the HTML or CSS term. The `verify` field is a proposed test. Record actual observations separately.

Run `node null-to-hero/tools/web-guide.mjs read size-aware-styling` for the upstream article. Append `--from ../modern-web-guidance` to read a local checkout instead. Both paths verify the Git object before displaying it. The CLI never runs examples from a guide.

The generated catalog indexes the web guides from [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) (Apache-2.0). Each entry records its original title, category, identifier, feature names where available and Git blob ID. The revision is pinned in the catalog. Browser support can change after that revision. Consult the project's support policy and verify on its target browsers.

To refresh, review a checkout of the upstream release and run `node tests/build-web-catalog.mjs ../modern-web-guidance` from the repository root. Repeat with `--check` to compare against the committed index. Review renamed and removed guides, run the web guidance tests, then rebuild the distributions. Only the web guides are indexed. The separate Chrome extension skill, executable tools and installation policies are outside this catalog.
