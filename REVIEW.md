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
