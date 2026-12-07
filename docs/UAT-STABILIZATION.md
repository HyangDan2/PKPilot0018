# Statelia v1.0 real-data UAT: first stabilization checkpoint

Baseline: `0ce67d974ec5`. Scope: beta only, no production deployment.

## Verified corrections

- Alpha (%) is interpreted as a percentage across all six planning calculators. 0.5 means 0.005, not 0.5. Invalid alpha is rejected instead of being clamped into a different test.
- One-way ANOVA with only a maximum difference does not imply a unique power. For balanced sample sizes the maximum power occurs with the means split across the two endpoints as evenly as possible. The prior k/4 shortcut can overstate even that maximum for odd k. New result is explicitly a lower bound on required sample size under this range-only report, not a sample-size recommendation for unknown means.
- Independent example: three means, range 40, SD 30, alpha 5%, target 80%. The old shortcut gave 9 per group; SciPy gives 10 for the maximum-variance endpoint split, and 12 for planned means [1000, 1020, 1040]. Only the endpoint case is implemented in the current range-only UI.
- Planning menus no longer show worksheet variable pickers. The displayed fields change for Sample Size, Power, and Difference goals. Blank worksheets start with three numeric columns; explicitly typed imports and existing sheets keep their types.
- Grouped formatting is consistent for integers and decimals without changing calculation or rounding rules. User-facing competitor naming removed from the localized messages and README; historical audits were retained.

## Evidence

- Typecheck, production build, 1,254 unit tests, and 225 independent reference cases passed.
- Browser on clean beta build: Stat > Power and Sample Size > One-Way ANOVA, selected Power, entered group size, range and SD, and confirmed 0.5% in the rendered result. Run `node tools/e2e_uat_power.cjs` with preview running and installed Chromium.
- Baseline RSM tutorial suite passed 17/17 in Chromium, but it proactively clicks Save model on behalf of the user before the manager, charts and optimizer. This does not reproduce the user's failing route; no failing step or error message should be inferred from the pass.

## Next UI decisions

1. Model manager: one explicit multi-selection as the actual optimization input. Selection count, response names and eligibility should always be visible. No silent fallback from empty multi-selection to the detail row.
2. Tutorial: present a four-response checklist with fitted/saved status and a direct jump back to the missing model. Separate current step from the completion of its prerequisites. Test back/forward and a missing save through the browser, then verify successful recovery, with no test-side pre-saving.
3. Graph export: use one Export button with a common dialog for single graphs and layouts. Show format and quality, hide physical size and background under advanced settings, retain PNG/SVG/download/copy and offline compatibility.

## Held

Adj. SS, F and R² differences from the user's original comparison remain unverified. Do not change the DOE engine before controlling for fit rows, model terms and coding on matched inputs. No company data was used or uploaded. CCD design generation unchanged. The full work scenario is not a release pass yet.

## Second checkpoint: model management, tutorial and graph export

### UI and contracts

- The Model Manager starts as one compact list. Row details are collapsed, ancillary edits live under an action disclosure, and viewing a row never selects it. Compare/overlaid view are secondary tools, not separate optimizer selections. Closing and reopening the manager does not silently substitute a viewed model.
- The workspace and tutorial both call `openOptimizer(ids, initial?)` in `App.tsx`. That resolves the exact stored IDs through `resolveOptimizerSelection`; both go through the same ResponseOptimizer and solver. Tutorial goals are edit-able initial values, not a second executor. There is no fallback candidate for an empty selection.
- The tutorial identifies the four models by sample sheet and response column IDs, shows missing ones, and opens the existing result card to save. Re-saving an identical tracked fit does not create a second model; manual duplication remains available. New RSM training fingerprints include the response as well as the factors, so a response edit invalidates a newly fitted model. No project file schema change or rewrite of legacy fingerprints.
- Going back to a completed step no longer snaps the user to a later step. A pending, guided step can still advance once its evidence qualifies. Missing prerequisites block the actual optimizer action even if the user browses to that step through navigation.
- Single charts and graph layouts both use GraphExportDialog. PNG/SVG, PNG DPI, copy, and size/background settings are in one place. Layout export settings apply only to the exported copy. Worksheet selection CSV and whole output/report export are separate actions and remain available.

### Synthetic DOE check (no company data)

Independent NumPy complete-case OLS matched the app for an intentionally unbalanced coded two-factor design with five center points and one missing response. The matched model `Y ~ 1 + A + B + A:B` used 12 rows: Total SS 2084.916666667, Error SS 136.740331492, A Adj. SS 1243.759668508, A F 72.766222222, R² 0.934414486. In the independent reference, adding a center-point indicator on the same rows changed Error SS to 34.8, A Adj. SS to 1270.588235294, A F to 255.578093306 and R² to 0.983308685. That is a demonstration of model-specification sensitivity, not an explanation of the user's original discrepancy. CCD and factorial engine unchanged. The original work dataset still requires PO-side comparison with identical included rows, coded factors, terms and curvature treatment.

### Rerun locally

- `npm run typecheck && npm test && npm run build`
- `npm run qa:stats` with the pinned Python reference stack.
- `ONLY=tutorial-rsm-001 npm run qa:tutorials`: use the missing-model buttons and actual Save Model cards, check previous/next and duplicate prevention, then proceed through optimization, profiler and layout export.
- `npm run build:portable && npm run qa:portable`: verifies workspace model/optimizer and graph layout offline.
- `node tools/e2e_uat_graph_export.cjs`: after portable build, verifies PNG/SVG, DPI and clipboard-denied PNG fallback in Korean desktop/mobile Chromium with network blocked.

Beta only. No release or change to production main.

## Beta feedback: toolbar, tutorial navigation and model CRUD

- Toolbar allows wrapping instead of hiding the rightmost actions behind horizontal scrolling. Worksheet names shrink with ellipsis. Desktop layout controls reflect the effective layout, and an unavailable 3-panel preset displays the minimum-width reason.
- In response-surface fitting, four named responses are tracked independently from the same sample worksheet. The fixed bottom control opens one next preset; duplicate runs do not count as different responses. Previous can review a completed step without deleting later results or being auto-advanced out of the review.
- Stored models can be viewed through the row, or managed from the row's own overflow button. Rename, refit, duplicate and confirm-delete still call the existing registry actions; create remains Save Model on the result card.
- Browser repros: `node tools/e2e_uat_toolbar.cjs` against Vite preview, `ONLY=tutorial-rsm-001 npm run qa:tutorials`, and `node tools/e2e_phase3_3a.cjs` for create/read/update/delete.

### Tutorial force exit backport

The deployed Statelia ancestry did not include Phase 3F's tutorial recovery work.
Only the tutorial changes from `081304d`, `13beeee`, `b0394e1`, and
`e5acfb1` are backported here; no related statistics or chart behavior is
implicitly imported. The app confirms the exit, invalidates in-flight practice
work, and removes the guarded backup and this session's kept copy only after
the original workspace has been restored and verified. The original hotfix's
unit and Chromium force-exit coverage is included as `npm run qa:force-exit`.
