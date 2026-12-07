# Statelia / SigmaWorks: one common upstream

`HyangDan2/PKPilot0018` is the canonical source for the statistics engine,
workspace, model lifecycle, charts/export, and tutorial behavior. The shared
baseline includes the already deployed Statelia UAT hotfixes. Common changes
are implemented and tested here, not copied from downstream editions.

## Promotion contract

1. Qualify the proposed upstream commit using **Qualify common Statelia
   upstream**. Require a successful run on the exact SHA; verify the tutorial
   reaches the optimizer without a manual save or the Model Manager.
2. Pin the full commit (not a branch, latest download, or short SHA) in each
   downstream build. If taking the CI source archive, also pin the SHA-256
   from `upstream-source.json`, obtain it from the qualified run in the
   canonical repository, and verify `sha256sum -c SHA256SUMS`. The approved
   commit and digest must come from the downstream pin, not solely from the
   archive being verified.
3. Build from that clean checkout or verified archive in a fresh staging
   directory. Apply only edition configuration, branding assets, delivery
   scripts and packaging. Do not overlay the engine or tutorial source.
   The private edition may build the portable HTML and ZIP without any
   network dependency at run time. Its manifest records the exact upstream
   SHA, downstream packaging revision and final binary SHA-256.
4. Run the downstream checks against the exact staged artifact, then promote
   its pin. Roll back by reverting the pin, not by carrying inverse patches.
   Statelia production and beta have separate rollout pins and storage
   namespaces. SigmaWorks has its own internal distribution approval.

The qualification workflow publishes a source archive, digest, and JSON
provenance after its gates pass. The artifact is retained for 90 days;
the immutable full Git commit remains the long-term source pin. This is
a GitHub CI provenance check, not a claim of a detached signature.

Private assets, internal data and internal build outputs remain downstream.
Statistical changes from separate experimental lines require independent
numerical qualification before promotion into this baseline.
