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
