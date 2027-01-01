# What made the old scheduler stall?

The most expensive failure happened before the first shuffle. A configuration that used to count one Monday–Thursday assignment per week had been changed to generate four separate shifts. The quotas still counted weeks.

In a period with 52 full sets of weeknights, that creates **208 shifts and only 52 cards**. No ordering can fill the missing 156. The new scheduler counts the actual cards first and reports this mismatch without trying a single assignment.

## Findings from the historical code

The references below identify the local source files that were reviewed. They are excluded from the public repository because several contain real rosters or requests.

| Priority | Evidence | Effect and correction |
| --- | --- | --- |
| Critical | `InterleavedPaddingScheduler.py` lines 42–65, 208–241 and 259–272 | The order includes only shifts near a mandatory assignment. A 52-week test with one initial lock reported success after filling five weeks. The new verifier checks every generated card ID, coverage, quotas, locks, leave and spacing before accepting or exporting a result. |
| Critical | `ConfigurableScheduler.py` lines 180–203, 264–281 and 324–325. `schedule_config_timebased_example.yaml` lines 6–71 | Empty decks could signal success with unfilled dates. Excess or incompatible cards could keep the outer loop running indefinitely. The new model generates cards before allocating workloads and checks exact totals and automatic shares by type. |
| High | `OptimizeSchedule.py` lines 139–159, 212–221 and 263–284 | Each retry rebuilt and repeatedly shuffled whole decks. The optimizer returned turnaround scores without the corresponding calendar. The new solver reverses individual decisions, retains complete candidates and places a time limit on search. |
| High | `ConfigurableScheduler.py` lines 209–249 and `TimeBasedConstraintSolver.py` lines 126–131 and 279–283 | Preassigned shifts could bypass checks. Matching both endpoint dates could lock two overnight shifts for one date. Locks now reference a unique card. Only explicitly approved pairs may bypass spacing. |
| High | `TimeBasedScheduler.py` lines 68–98 | A same-day 7 am to 7 pm shift became 180 hours. A partial last week could also lose shifts. The replacement models inclusive nights explicitly and tests both calendar boundaries. Hour-level handoffs are outside its scope. |
| High | `web_dashboard.py` lines 49–130, 218–224, 265–275 and 1145 | The dashboard expected older quota fields, accepted file destinations from requests and ran the unbounded scheduler under a debug server. The published app uses a static page, a browser worker and explicit file import and download. |

## How the search works

1. [Generate the calendar](docs/model.js) from weekly or fortnightly starts, clipping blocks at the two boundaries. Apply custom ranges to selected shift types and keep the remaining portions as separate cards. Retain locks only on unchanged cards unless the coordinator confirms a transfer.
2. Subtract exact quotas. For each remaining provider, the permitted count is the floor or ceiling of an equal share. Remove providers who are off, excluded by a lock, or have no quota.
3. [Build the conflicts](docs/solver.js) from overlap, end-to-start rest and same-type spacing. For an approved exception, check the locked pairs separately and subtract their quota charges. Every free card must still respect every lock. Detect incompatible shifts with too few available providers. Full groups can force a repeating rotation. Partition each provider’s available cards into groups of mutually incompatible shifts. Their quota must fit at most one card per group.
4. Check how many of the remaining cards each provider can still fit. A chronological pass considers skipping a card or taking it and advancing past the immediately following conflicts. A backward pass counts the best remaining capacity. Together they rule out choices that leave too few cards to fill a quota. Conflicts beyond the first compatible shift are ignored only for this upper bound. The full graph enforces them during assignment.
5. Try restricted cards first. Each choice removes incompatible options from neighboring cards and consumes a quota. A failed branch restores the changed entries from a log. Recheck capacity as the search backtracks. A bounded series of alternative search orders helps on tight cases before exhaustive backtracking.
6. If requested, tighten the minimum rest and search again. A larger minimum always restricts the set of possible schedules. Keep the best complete result and claim optimality only when a higher minimum has been ruled out.
7. Recheck the returned assignments separately from the search. A worker runs the solver with the project's 1–300 second budget, defaulting to five seconds. The page allows three additional seconds for worker startup and delivery. Expiration without a schedule means the answer is still unknown. It never establishes infeasibility.

## How reports are checked

All schedule exports run the independent assignment audit first. The [statistics calculator](docs/stats.js) orders each provider’s shifts, computes actual end-to-start gaps in UTC calendar days, and pools those gaps for the team. It checks request ranges against assigned nights separately from the audit. [Statistics tests](tests/stats.test.js) exercise missed requests, partial ranges, approved exceptions, unequal workloads, and the distinction between zero rest and no observed breaks.

The [summary calendar](docs/summary.js) places every date in a single landscape SVG. The preview, image download and printout use the same layout. [Calendar tests](tests/summary.test.js) cover leap day, parallel calls, duplicate initials, escaped names, unconfigured dates and the 730-night limit. [Export tests](tests/exchange.test.js) check daily coverage and statistics CSVs, including missing values and spreadsheet formula protection.

## How suggestions are checked

The [repair search](docs/repair.js) runs in its own browser worker. It tests the original project first. A timeout leaves feasibility undecided. Only an infeasible original triggers a search for edits. Every option must pass the independent calendar audit after [applying exactly the listed changes](docs/repair-plan.js). Selecting a subset starts from the original draft and checks it again.

The [initial settings](docs/repair-settings.js) are optional in version 1 project files. The `repairSettings` object stores a `noRelief` flag, protected lock IDs and protected provider/shift quota keys. Either list can instead hold `"all"`, which expands against the current project at each search. Project validation checks references. The search merges these settings with later rejections and enforces them again when applying edits. **No additional providers** sets the maximum number of additions to zero, including in mixed repairs.

The solver checks protected counts against available cards. When a quota stays automatic, the largest possible share is bounded by the cards left after protected exact counts and the number of protected automatic entries. Adding relief staff can lower this ceiling. Excess locks may require a release alongside other changes. A protected zero removes that provider from consideration for that shift type even when other quotas can change.

- [Lock releases](docs/repair-locks.js) are searched in increasing numbers. Leave, conflicting locks and unavailable cards force particular releases or a choice of releases. A capacity check discards combinations that cannot fill the remaining quotas. A timeout on a smaller combination precludes a minimum claim.
- [Quota changes](docs/repair-quotas.js) count edited provider and shift type pairs. Capacity bounds rule out some smaller changes. When every count is exact and the totals add up, a transfer must change at least two cells. The search checks two-cell transfers before splitting a transfer across three cells. A three-cell minimum requires ruling out every two-cell transfer.
- Staffing estimates use groups of mutually incompatible cards and the number of available providers. An endpoint of each approved exception is excluded from that bound. A window that needs extra providers can also require changes to existing zero quotas. A staffing minimum applies with locks fixed, with any quota minimum conditional on that staffing level.

**Find another solution** restarts from the original project. Declined releases stay locked, declined quotas retain their original settings and declined relief slots cap the added headcount. These restrictions accumulate as the coordinator searches again. The search excludes protected choices while generating candidates and checks them again before presenting any schedule. It can redistribute a second shift type to free capacity for the first. Alternatives are ordered by the number of proposed edits.

For a protected lock, a short search also checks whether the existing team can cover up to 12 cards on either side. This check ignores all quotas and other unprotected locks. It permits any already authorized pair exception when the original owner covers both cards. Only complete failure under those more permissive conditions proves a local staffing shortage. A timeout is inconclusive.

For schedules with a fixed roster and up to 14 cards, a fallback tries assigning owners directly when the targeted repair searches find nothing. It derives lock releases and quota edits together, keeping as many automatic entries as possible within one card of each other. The fallback stops at 30,000 visits or the remaining deadline. Only a completed search can rule out an assignment.

The time limit and candidate limits bound this search. It can miss feasible combinations. A minimum label applies only within the stated category and protected settings and counts edits. The number of cards moved, the effect of a released holiday and the cost of an extra provider are different considerations. The coordinator chooses which edits to accept.

The [review tests](tests/repair.test.js) cover partial acceptance, timeouts, staffing, automatic counts and mixed conflicts. [Settings tests](tests/repair-settings.test.js) cover saved protections, follow-up searches and project edits. [Constrained repair tests](tests/repair-constrained.test.js) exercise protected zeros, excess locks and changed automatic shares. [Lock tests](tests/repair-locks.test.js) and [quota tests](tests/repair-quotas.test.js) compare small calendars with exhaustive enumeration.

## Regression results

These are deterministic, seeded tests. A search node is one attempted assignment. It is a different unit from an old whole-deck shuffle, so these counts should not be read as a speedup ratio.

| Case | Cards | Search nodes | Best minimum nights off |
| --- | ---: | ---: | ---: |
| Weeknight count mismatch | 208 nights plus 53 weekends | 0 | Infeasible |
| Eight-provider fellowship year, unequal quotas | 261 nights plus 52 weekends | 939 | 4 |
| Six-provider private-practice year, unequal quotas | 52 weeknight blocks plus 52 weekends | 104 | 14 |
| Six-provider split year, six locked cards and two weeks off each | 105 | 327 | 14 |
| Six-provider nightly year, two locks and two weeks off each | 365 | 730 | 4 |

The first two successful cases reproduce the old workload distributions and spacing, without real vacation dates, holiday assignments or the fellowship Sunday cap. The last two use fictional requests. These tests establish results for the specified inputs. More constrained calendars can still reach the deadline.

Run `node --test` to reproduce the [calendar and quota cases](tests/model.test.js), [mixed blocks](tests/blocks.test.js), [spacing exceptions](tests/exception-solver.test.js), [annual benchmarks](tests/solver.test.js), [request and export checks](tests/exchange.test.js), [100 searches of a tight rotation](tests/spacing.test.js), [worker time limits](tests/time-budget.test.js) and [1,000 seeded comparisons against exhaustive enumeration](tests/oracle.test.js).
