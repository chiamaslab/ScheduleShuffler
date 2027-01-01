<img src="docs/icon.svg" width="88" align="right" alt="Two calendar cards with shuffle arrows">

# ScheduleShuffler

[**Open the calendar**](https://chiamaslab.github.io/ScheduleShuffler/) · [Provider request form](https://chiamaslab.github.io/ScheduleShuffler/request.html) · [Solver review and benchmarks](REVIEW.md)

I wrote the first version around 2009 to schedule GI fellows for call. Later I used it in private practice. Each shift was a card with a provider’s name on it. On a bad run, I’d start several copies on my Mac and hope one of them shuffled the deck into a working calendar.

This version keeps the cards. It counts them from your calendar, fills the hardest shifts first, and checks every assignment before you can export. [Run it on GitHub Pages](https://chiamaslab.github.io/ScheduleShuffler/) in a modern browser without an account or an install. Try **File → Mixed weeks example** to see a full week and two separately locked half weeks side by side.

[![Example calendar with split weeks, a locked full week and provider totals for cards and nights](docs/preview.png)](https://chiamaslab.github.io/ScheduleShuffler/)

## Build a schedule

1. Choose **File → New schedule**. Pick the first and last call nights, a shift pattern and the minimum rest. Enter one provider name per line. The opening calendar uses fictional names and dates.
2. Open **Shift rules** to adjust the pattern. A start day and a length define one card. For instance, a three-night card starting Friday belongs to one provider through Sunday. You can schedule a second service in parallel with a different shift type.
3. Under **Providers**, enter exact counts where necessary. A zero excludes someone from that shift type. Blank cells share the remaining cards as evenly as possible. The solver decides who gets the extra cards, subject to availability and spacing.
4. Click a shift or drag a provider onto it to lock the whole card. Click again to remove the lock. Locks count toward the provider’s quota. Select a provider in the sidebar to highlight all their shifts.
5. Add **Time off** and click **Shuffle**. The app also shuffles automatically after a change invalidates a schedule. **Undo** steps back through up to 20 changes in the current page.
6. Click the month name to jump between months. The counts cover the entire period. Check the coverage line, particularly any nights without configured shifts.
7. Use **File → Save project** to keep an editable JSON file. Open **Export** to print, download a calendar or review statistics for a completed schedule.

### Print and export

Choose **Export → One-page calendar** to preview every month on one landscape sheet. Select **Print / Save PDF** and choose your printer or the browser’s PDF option. The page is designed for landscape Letter or A4. Turn off browser headers and footers if they take up space. Use **Download SVG** for a scalable image.

Each date shows who covers that night. The key matches provider codes to names, including people with the same initials. A date without a code has no shift in the selected view. When services run in parallel, the letter before the dot identifies the shift type. For example, `B·JC` means provider JC is assigned to service B. For dense schedules, select one shift type at a time or use **Print this month** for larger labels.

| Export | Contents |
| --- | --- |
| Schedule CSV | One row per card with start, end, shift type, provider and lock status |
| Daily coverage CSV | One row per date, including days without call, and one column per shift type |
| Calendar (.ics) | One all-day event per card, including multi-night blocks |
| Statistics CSV | Provider and team totals, counts by shift type, requests met, percentage met, and the number and length of breaks |

Exports cover the whole period except **Print this month**. Highlighting a provider on the main calendar does not filter exports. The calendars and coverage files omit time-off requests. Statistics include counts by provider without request dates. Keep files with staff information private.

### Read the statistics

Choose **View statistics** under the provider list or **Export → Schedule statistics**. You can print the report or download the CSV. Each provider and the team get the following measures.

- **Shifts and nights** count each card once and each assigned night once. Two people covering parallel services on the same date contribute two provider-nights.
- **Time off requests met** counts each saved range once, even when it spans multiple nights. A request is met when the provider works none of its nights within the schedule. Ranges entirely outside the schedule are excluded. Time off is a hard rule, so every in-period request must be met before a schedule passes verification.
- **Average, minimum and maximum days off** measure the full days between one shift’s end and the same provider’s next start. A shift ending Sunday followed by a Wednesday start gives two days off. Back-to-back shifts give zero, including approved spacing exceptions. The team average gives each break equal weight. Time before the first shift and after the last shift is excluded.

A dash in the report or an empty rate or break length in the CSV means there were no requests or no breaks to measure.

### Patterns and spacing

| Pattern | Cards |
| --- | --- |
| Nightly + weekends | Individual Monday–Thursday nights and one Friday–Sunday block |
| Fellowship | Individual Sunday–Thursday nights and a Friday–Saturday pair. Weekend starts must be at least 21 days apart. |
| Split week | One Monday–Thursday block and one Friday–Sunday block |
| Alternating | A split week followed by a full week, repeating |
| Full week | One Monday–Sunday block |
| Two weeks | One 14-night assignment |
| Single nights | Seven separate cards per week |

### Mix blocks and lock exceptions

For a regular rotation, open **Shift rules** and turn on **Two-week pattern** for each alternating type. Week A begins on the Monday of the week containing the first call night. Moving the first night into a different week reanchors the cycle. Choose start days in week A, week B, or both. A weekly type still runs every week.

For a one-off change, start with **Split week**. Click the first night of a holiday week and choose **Make custom block**, or use **Add block**. Enter 1–14 nights, choose which type to count it under, and check the recurring types it replaces. A seven-night block replacing both halves counts as one card. For a parallel service, leave that service unchecked. Portions before and after the replacement remain separate cards. The preview shows the new counts. Click a block to edit it or restore the recurring pattern.

Drag a provider onto the block to lock it. If separate cards must stay separate, lock both and review any spacing conflict. An exception covers just the approved pair for that provider. Unlocking or reassigning either card clears it. Time off, overlaps and quotas always apply. Review or remove approvals under **Shift deck → Lock exceptions**. The example uses a single custom card in January and two adjacent locked cards in February.

Provider totals show both **cards and nights**. Automatic sharing balances cards within each type. If long and short duties should be distributed separately, give them different types. Check exact quotas after changing the deck.

### Rest and repeat rules

**Minimum nights off** counts whole nights after the last call night. If call ends Sunday and the minimum is two, Wednesday is the earliest next call. **Repeat after** adds a minimum distance in days between starts of cards of the same type. For two intervening weekends, enter 21 days on the weekend type.

**Maximize time between shifts** makes the shortest break as long as possible, excluding approved pairs. The calendar reports the actual shortest break and, when applicable, the shortest break outside exceptions. If the solver finds a valid schedule but runs out of time while improving it, the app reports that the spacing might still improve.

### Search time

Use **Shift rules → Search limit (seconds)** to allow 1–300 whole seconds for a shuffle. The default is 5 seconds, including for older projects. You can also set the limit when creating a schedule. The setting is saved with the project. Changing just the limit keeps a completed calendar intact.

If a search times out, try a longer limit or another shuffle. The solver stops early when it finishes. Select **Cancel** to stop the current attempt and keep your previous calendar. A **No solution** message means the solver found a conflict or exhausted the search. More time cannot resolve that result.

### Set limits before a repair search

Open **Shift deck → Repair settings** at any time between shuffles. On a draft, **Suggest changes** opens the same settings before the first search. The app always preserves the dates, duties, time off and spacing rules.

| Setting | What stays fixed |
| --- | --- |
| **No additional providers** | Every proposed assignment must go to someone already on the roster. This applies to follow-up searches too. |
| **Protect all locked shifts** | Every preassigned shift keeps its provider. To keep just a holiday or other selected shifts, expand **Choose individually**. **Protect exception pairs** selects both locks of every approved spacing exception. |
| **Protect all quotas** | Exact counts remain exact, including zeros. Automatic quotas stay automatic and share the remaining cards. Expand **Choose individually** to select particular provider and shift combinations, or use **Protect zero quotas** to keep current exclusions. |

**Save settings** keeps the choices with the project without changing existing assignments. **Find suggestions** tries them before saving. Applying a repair also saves the initial settings. **Cancel** discards unsaved choices. Use **File → Save project** to keep a copy for later.

The two **Protect all** controls also cover future locks or quota entries. Individual selections follow provider and shift IDs through renames and disappear when you remove the corresponding lock, provider or shift type. The protections govern suggested changes. You can still edit the schedule yourself. Older projects open with all three settings off.

### Review suggested changes

Try **File → Conflict example → Suggest changes**. Check **No additional providers**, choose a lock to keep and select **Find suggestions**. The app first checks whether the original rules work. If they do, you can use the schedule unchanged.

1. Compare the verified options. One change means releasing one locked card, editing one provider’s quota for one shift type, or adding one relief provider. A released card stays on the calendar. Check who would cover it and any linked spacing exceptions that would disappear.
2. Review the provider totals. Changing a zero quota can make someone eligible for a shift. Relief providers are placeholders with no time off entered. Confirm skills and availability before using the roster.
3. Uncheck edits to preview just the remaining changes. Choose **Find another solution** to keep the unchecked locks and quota settings as they were in the original draft. A protected automatic quota still shares the remaining work. Declining one of two relief providers caps additions at one. The other checked changes remain optional in the new search.
4. Repeat as needed. Each search lists the settings protected so far. **Back to choices** lets you reconsider your last decision. A conflict message explains known impossibilities, such as keeping someone locked on a vacation day. A search that runs out of time can be tried again.
5. **Apply & schedule** uses the checked edits and verified assignments. You can also **Save edits to draft** if there is no verified schedule. **Undo** restores the previous project. Rejections made during the review last only for that review. To protect an assignment or quota in future reviews, use **Repair settings**.

Dates, duties, time off and spacing rules stay fixed. A minimum applies to the stated type of repair, such as the fewest locks released with all quotas fixed. Other choices are labeled when the minimum is unknown. The search uses the project’s time limit and may miss alternatives. The preview checks feasibility. If **Maximize** is on, shuffle again after applying to optimize spacing.

## Collect time off

In the hosted app, select **Time off → Copy link**. The link contains only the period dates. Providers use it to prepare their own requests and send you the generated text or CSV. **Draft email** opens their mail application with a blank recipient. The coordinator imports the responses. There is no shared inbox or account system.

Paste one request per line, using inclusive dates. For example, these lines work in an email.

```text
Maya Patel: 2027-02-01 to 2027-02-05
James Chen: 2027-02-16
```

You can also import CSV or tab-separated rows. Quote names containing commas.

```csv
provider,start,end
Maya Patel,2027-02-01,2027-02-05
James Chen,2027-02-16,
```

With a provider selected, a date or a range such as `2027-02-01 to 2027-02-05` works by itself. The importer flags unknown names and malformed rows. One unavailable night excludes a provider from the entire overlapping block.

## Data and limits

- The app runs in the browser. Its code makes no requests to upload schedules or time off. The tab uses session storage where available. Save an editable project before closing it. Project files contain names, requests and assignments in plain text. Keep them private and leave patient information out.
- Dates represent **call nights**. A block crossing the start or end is clipped to the selected period and counts once. Review handoffs, exact hours, availability on the following morning, and rest across schedule boundaries separately. A schedule covers the shifts you defined. Custom patterns may intentionally leave some dates open.
- Limits are 40 providers, 16 shift types, 730 nights, 1,200 cards and 5,000 time-off ranges. Recurring cards can span up to the length of their cycle, either 7 or 14 nights. A custom block can span 1–14 nights.
- The browser project format is separate from the historical Python and YAML files. The original files contained personal scheduling data and remain outside this repository.

## Run locally

With Python 3 installed, run this command from the repository root.

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory docs
```

Open [localhost:8765](http://127.0.0.1:8765/). A localhost request link works only on the same machine. Use the hosted calendar to generate links for other people.

Run the tests with Node.js 22 or later.

```sh
node --test
```

There are no package dependencies or build steps. GitHub Pages serves `docs/` from `main`.
