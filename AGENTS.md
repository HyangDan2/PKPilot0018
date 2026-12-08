# AGENTS.md — Statelia upstream

Also follow [the upstream source and provenance contract](docs/UPSTREAM-SOURCE.md).

## Paired upstream and downstream releases

- The public Statelia source repository is the single upstream for shared behavior: statistics/DOE (including **manual error pooling**), worksheets, charting, model lifecycle, and tutorials. Make and qualify common fixes upstream first. Do not fork or override common engine/UI files downstream to patch one edition.
- Before declaring a release, choose one immutable full upstream commit SHA. Build both destinations from that exact source, use only edition-specific branding/configuration and packaging downstream, and record the same full upstream SHA and the applicable QA evidence for both destinations.
- **Statelia:** deploy the web build to the production site. Do not publish a consumer-facing binary, portable HTML, or ZIP release for Statelia. Test-only artifacts do not count as distribution. Keep the work `beta` branch and separately isolated Beta Pages preview unless the owner explicitly directs otherwise; never overwrite user work while resynchronizing.
- **Private downstream:** this is the only edition with a distribution package. Build and publish the approved portable HTML/ZIP privately, with its manifest, artifact SHA-256, upstream and downstream revisions, and QA tied to the exact file. Do not send private assets, data, or packages to the public repository.
- Prepare both destinations before promotion. Verify applicable independent statistical and browser regression tests (including DOE pooling), web smoke tests, and downstream offline checks on the packaged artifact; record Windows/Edge verification honestly. A blocked side means the paired release is incomplete. Do not mark an older package, draft, smoke check, or only one destination as a successful paired release.
- Squash qualified feature work as directed. Audit branch-only changes and deployment/release refs before archival or deletion; never delete `main`, the work `beta` branch, or unmerged work as routine cleanup.

## Change direction and edition boundary

- Start every common feature or bug fix here. Qualify the common source and record its full commit before assembling any downstream package.
- Give each edition only its own names, documentation and assets. Use neutral references when describing the downstream here; never copy its identity, internal repo name, data, or package into this repository.
- The downstream may supply its own edition metadata, skin, artwork, and packaging or edition QA only. If an issue needs a shared behavior change, return it here instead of patching a copied engine or UI.
