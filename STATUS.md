# Status

Updated 2 January 2027, with the corrections of the first audit of the product.

**Gate B passed on 2 January 2027**, run by the owner with a real Hevy account on a physical phone. Two things of its list were not reported. They are below.

The public name is **Roxcost**. Repository, Worker, address, Hevy app and the titles of saved workouts are still no-sled.

| Phase | State |
| --- | --- |
| A. Audit and data model | Done |
| B. Real integration | **Passed** on 2 January 2027, with a real account |
| Visual system | Done and approved |
| C. Product interface | Layer 1 merged in `f43ab3d`, and the build of Cloudflare for that commit passed. The core is in production at `a42e215`. The owner used it on a phone with a real account: session, save and history went well, and the routine came out incomplete. The first audit found seven blocking faults. **All of it is corrected in a pull request, not deployed, and not tried yet with a real account** |
| D. Validation and freeze | Not started |
| E. Planner and AI | The planner by rules is in phase C. AI not started |
| F. Entry | Not started |

## Gate B, as reported by the owner

Real account, physical phone, `/check` in production at `ef828c2`.

| Step | Result |
| --- | --- |
| s1 to s6 | PASS |
| Exercise list | 451 exercises in 5 pages |
| History | 8 sets read. Starting load by the rule `same_load` |
| Block saved with its marker | Marker `5qpmja` |
| Read back | Identical. Description of 391 characters |
| Recover, after disconnecting and connecting again | 1 recovered, identical to what was saved |

**Not in the report, so still open:** whether the count of workouts equals the list (`workout_count`), and whether the same save sent twice gives one workout with the register in production.

## First use with a real account, as reported by the owner

2 January 2027, `/race` in production, physical phone.

| What | Result |
| --- | --- |
| A session, its save and the history | Went well |
| Routine of a Full | Created without an error, **without the sled push**. The other seven stations were there, hard to tell from the runs |

Seen in pictures of the whole routine sent by the owner. Hevy kept the 15 exercises that were sent. Causes in `docs/AUDIT.md`.

## First audit of the product, commit `a42e215`

Seven blocking findings, corrected in this change. Each one has tests that follow the steps of the report, in `scripts/core-flows.ts` (browser) and `test/core.test.ts` (engine). On the source of `a42e215` the browser ones of A1 to A7 fail, except one guard. Closed only when the auditor repeats them.

| Finding | What changed |
| --- | --- |
| A1 a new session kept the account of the deleted one | It has no account until somebody connects, and everything put aside has its own entry |
| A2 data in sight after Disconnect | Both pages and every tab drop it when they are told, also if the server does not answer. A routine without an answer waits for its account |
| A3 work by time | The record, the description and the exercise have the real seconds. Different amounts are not compared |
| A4 double tap | It counts after any tap, undo included. Nothing is completed in zero seconds |
| A5 a session that ends early | It keeps the elapsed time and the real moment of the end |
| A6 a load that was cleared | It stays empty, and every load is in sight before creating the routine |
| A7 the history arrives while the page is in use | The page is not drawn under a finger, ticks and fields stay, and an old list does not hide a save. No timeout was changed. The one failure on Linux fits this, and that is not proven |

With them, from the owner and the judge: a routine is never incomplete without saying so, it is read back, and its title has no code. The comparison shows Run 1, so that it adds up. History after deleting a session could not be made to fail: it has tests, and it no longer depends on the browser announcing the new address.

M1 and M2 of the report are not in this change.

## Product, layer 1

| What | Where |
| --- | --- |
| Demo in four steps, with two made-up sessions calculated by the engine during the build. It sends and stores nothing | `/` |
| Planner, race clock with 31 segments, result with corrections, saves of a workout and of a new routine, history | `/race` |

- OAuth, marker and register did not change. Sign-in returns to `/`, which passes it on to `/race`.
- Two changes in the engine, both needed for the exercise names of the real list: "Burpee Broad Jumps" in the plural, and the note of a routine says under which exercise a substitute is logged. The fingerprint of older saves stays the same, with a test.
- What the real list has and lacks for our 31 exercises is in `docs/AUDIT.md`.
- Two blocks with the same start and the same work are now told apart when one is searched for after a lost answer. It has its own pull request, [no-sled#3](https://github.com/gortegarobert/no-sled/pull/3), and this branch includes it.

### After a judge tried production without an account

| What was missing | Now |
| --- | --- |
| The result gave no analysis without Hevy | Station, Roxzone, next run and whole block of each station, as a baseline and without causes. "See it compared" opens two made-up sessions, compared by the engine in the page. The same blocks stay after connecting, if Hevy has nothing equal |
| The tape of the next run crossed the line | The sum is written, and every tape starts at the line. Transitions have their own term and row if they changed, and if not, the block says so |
| The estimate was one figure | Runs, stations and transitions, with the pace. An optional pace changes the estimate, whether it fits and the ways out. It is kept apart from the plan. Since the corrected routine, it is the time of its runs |

Equivalences, saves, history and the race clock did not change. The cost block is the same piece everywhere, so history shows the new drawing too.

## Visual system

Rules in [docs/DESIGN.md](docs/DESIGN.md). Applied to `/`, `/check` and `/privacy`.

- Tokens and components in `src/web/app.css`. Lanes and cost block in `src/web/parts.ts`. All of them, in every state, in `dist/design-sample.html` after a build. It is not deployed.
- The home page shows the reference case (8 s faster, 15 s slower, 7 s slower overall). The engine compares the two sample sessions during the build.
- `/check` keeps its order and texts. In `words.ts` and in two messages of `check.ts` only the name of the product changed. Its logic changed only as said below. The page gained the strip of steps, a "Now" mark, a link to an open preview, and a line that says that Hevy still shows the name No Sled.
- Approved by the owner on 1 January 2027, on pictures at 390 px.

### Step 4 and the report after a second save

Found while designing, and corrected at the request of the owner. After one save that went well and a second one without an answer, the report still had the result of the first, and a reload wrote "Saved in Hevy" in step 4. Now every save takes back the earlier result of steps 4 and 5 from the page, the report and what the browser stores. While a save waits, step 4 and the report say that it is pending, also if an earlier version left something stored. The three flows that reproduce it are in commit `516bb98`, where they fail, and the three deliberate bugs are marked `S4`.

## The exercises that Hevy lacks, first use with a real account

On `715b275` the owner saw twice that we could not tell if the exercise had been added, and no routine was created. **Treadmill Sled Push was in the account, once, with our type and muscles, and the owner had not created it.** So the permission arrives and Hevy creates it.

| | |
| --- | --- |
| Cause | The reference of Hevy says that the answer is JSON with a number. Two other public clients of the API report that it is the id alone, as plain text. Our code took that for a lost answer. Each try got one exercise further: after the second one, the page found both in the list of Hevy. **The status and the body have not been seen in our own account yet** |
| Why the tests passed | The simulated Hevy copied the reference |
| Later the same day | With `Kettlebell Walking Lunges`, as the owner reported: the first save created the exercise and not the routine, without "What Hevy answered", and the second one saved 16 exercises, read back in order. The notice of that first try belongs to the version before pull request 8, which Cloudflare was still replacing |
| Now | If Hevy gives no id, or its answer is lost, the same save looks in the list four times more, in 14 seconds. An answer of success counts as created, and the exercise is used by its id. The page shows its version, because the first try after the deploy still got the version before. The page says what Hevy answered, as a status and a shape. The same notice does not come twice: after two failures, it says how to go on by hand |

## What the athlete chose, and what was assumed

The owner found a real routine that was not the one expected: Goblet Squat and Dumbbell Walking Lunges, and the cable row without its load. It was read on its public page, where Hevy has the metres, seconds, repetitions and kilos of the 16 sets in their own fields.

| | |
| --- | --- |
| Cause | The plan lives in one browser, and Disconnect deleted it. A new session starts from a usual gym, without a sled treadmill or a sandbag, and nothing said so. Those three stations are exactly what that gym gives |
| Found on the way | A load or a pace typed with the routine already prepared was saved without being in sight |
| Now | The gear, the exercises, the loads and the pace come back with the same account in the same browser. A plan whose gear nobody confirmed says so. Every exercise in place of another and every blank load is named before saving. The preview follows what is typed |
| Not solved | Another browser does not have the plan. It says so, and the athlete fills it in |

## The target inside each exercise

Asked by the owner on 2 January 2027, after seeing the first real routine: a note is not enough. Runs, SkiErg and RowErg carry distance and time. Burpee broad jumps are read in metres. What Hevy does not have is an exercise of the athlete's own, one for each account: created by Roxcost after the athlete confirms it, or by hand if Hevy refuses. The table of blocks and types is in `docs/AUDIT.md`. **Only tried with a simulated Hevy.**

## Tests of the current code

Run on commit `3654ecb`. After it, only this file, three checks of `test/core.test.ts`, `scripts/mutants.ts` (each bug runs only the files with the test that has to notice it) and the workflow of GitHub changed. Hevy is **simulated** in every row: it was written from the public reference and proves our side only.

On the owner's computer (Windows 11 ARM64, Node 26.15.1), 2 January 2027:

| What | Kind of test | Result |
| --- | --- | --- |
| `npm test` | Simulated Hevy, Node | 287 of 287 |
| `npm run typecheck`, `npm run build` | | Pass |
| `npm run test:worker`: built Worker and Durable Object | Simulated Hevy, local workerd | 15 of 15 |
| `npm run test:browser`: 134 flows at 320, 390 and 430 px, and the network guard. One build, and the three widths at the same time | Simulated Hevy, automated Edge 159.0.4402.78 | 403 of 403 |
| `npm run test:mutants -- --browser` | Simulated Hevy, Node and automated Edge | 178 of 178 caught. In the whole run, 175: three tests broke before their own check. They were corrected, and the 30 of this part ran again |
| This change with a real Hevy account: the corrected routine above all, whether Hevy gives back the notes of its exercises, and whether it creates the two exercises with the type that is asked for | | **Not done** |
| On a physical phone: a whole race in real time, locked screen, screen kept on, fonts of iPhone and Android | | **Not reported** |

In those flows the clock of the page is moved by the test. A race of 40 minutes in real time has not been run.

On Linux with Chrome, the first version failed: without a condensed face the name on the home page did not fit. It was corrected, and now it is checked with such a face on every system. The product failed there too, at 320 px: a rule for short figures cut long names in the exercise list of `/check`. Corrected in `0716fb1`, and now it is also checked with a wide face.

Five flows measure the design: contrast, size of targets, text that fits, focus that is never covered, which step is next, the looks of a save, and digits of one width. A sixth one measures every screen of the product, also with a wide face.

## Corrections of the re-audit, before and after

The findings were written as tests before any correction, in commit `abf35b5`, which changes nothing under `src/`:

| | On the source of `f64eaa5` | Now |
| --- | --- | --- |
| `test/reaudit2.test.ts` | 30 of 45 fail. The other 15 are guards | All pass |
| `scripts/worker-check.mjs`, the 7 new steps, with the clock moved and with the real one | 7 of 7 fail | All pass |
| `scripts/reaudit2-flows.ts`, at 320, 390 and 430 px | 17 of 22 fail. The other 5 are guards | All pass |

Four more flows were added with the corrections, for the same mistakes in other places. They fail on the source of `f64eaa5` too: 21 of 26 in all, at the three widths.

## Findings of the re-audit of `f64eaa5`

Corrected, tested with a simulated Hevy and merged. The owner says that the independent verdict accepted them.

| Finding | What changed |
| --- | --- |
| A1.1 an old check that had found the workout | A positive result also belongs to its attempt. If that attempt is over, the page is told what the register says |
| A1.2 a row that comes incomplete | It is not something else unless what could be read says so. The check stays pending and the retry blocked |
| A1.3 routines: another code before the id | Every code in the title is read, each one whole. Only a whole id proves anything |
| A1.3 routines saved by the version in production | The fingerprint no longer depends on the title. Checked on real workerd storage, from `5d07e2f` to this code |
| M1 a connection that ends somewhere else | The page is cleared as soon as it is known, without waiting for its own question. The form and unverified saves come back with the same account |
| M5 an old recovery | It belongs to one account, one save and one Disconnect. Every save and every recovery first take back the last result, the count included |

Two assertions of earlier rounds asked for the wrong thing and were changed, with a note next to each one in `test/saving.test.ts`: that a positive result counted from any attempt, and that a short code of another routine ruled it out.

## Findings of the second audit

Of commit `5d07e2f`. Corrected and merged. The re-audit reported the five above.

| Finding | What changed |
| --- | --- |
| A1.1 old checks that found nothing | Every attempt has its own code. What a check learns only changes the attempt it began with |
| A1.2 zero count, lists that cannot be read | The first page is always read, lists are checked strictly, and the count, the items and the pages have to agree. The page says that it looked through everything only if it did |
| A3 machine name | The form no longer cuts it. A name that is too long is refused whole |
| M1 late answers | Disconnecting or changing account cancels what was being read, in every tab, and the server refuses a read meant for another account |
| M2 failed checks | A check that fails says that the workout may already be in Hevy. "Nothing was saved" is only for a refused save |
| M5 step 6 | It needs a save, then Disconnect confirmed by the server, then a new sign-in |
| Duration and 4 g | The length has its own check. The 4 g margin is documented and tested |
| Privacy tick | It is asked again for every save |
| Routines with the same short code | The title carries the whole id. Anything less is a doubt: neither a success nor a retry |
| 30 days | Limits new saves only |
| Count against list | Step 6 compares them and reports it. It changes nothing else |
| Register | What it stores, for how long, its limits and what happens when `SESSION_KEY` changes are in `docs/SECURITY.md` and the privacy page |

The other findings of the first audit (A2, M3, M4, B1 to B6) keep their tests, and they pass.

## Historical results

Not repeated on the current code, or replaced.

- Commit `a51e587`, after the re-audit: 220 tests, 14 steps in workerd (also with the real clock), 205 browser checks and 81 deliberate bugs on the owner's computer, and [run 53202992675](https://github.com/gortegarobert/no-sled/actions/runs/53202992675) on GitHub Actions.
- Commit `88b8805`, after the second audit: 170 tests, 7 steps in workerd, 127 browser checks and 52 deliberate bugs on the owner's computer, and [run 53194998147](https://github.com/gortegarobert/no-sled/actions/runs/53194998147) on GitHub Actions. All of it passed, and the re-audit still found the five failures above.
- Commit `66b7ee7`, after the first audit: 144 tests, 3 steps in workerd, 76 browser checks and 23 deliberate bugs on GitHub Actions (Linux with Chrome, Windows with Edge), and 28 deliberate bugs with the browser ones in a Linux container. [Run 53187025529](https://github.com/gortegarobert/no-sled/actions/runs/53187025529). All of it passed, and the second audit still found the failures above.
- Before the first audit: 69 tests (54 of logic, 15 of the server) and 10 browser flows. The flows ran at 390 px only; 320 and 430 px were checked only for size. On Chrome that check opened connections to hevy.com, and on Edge it reached Hevy's sign-in page.
- "11 deliberate bugs, 11 caught" is withdrawn: there is no record of which ones they were. `npm run test:mutants` takes its place and can be repeated.
- `npm test` and `npm run build` passed on the owner's Surface (Windows, ARM64) before the first audit.

## Hevy app

The OAuth app "Roxcost" exists. The owner created it on 2 January 2027 in place of "No Sled", because the scopes of an app cannot be changed, and reports that its secrets are in Cloudflare and that signing in works in production.

- Redirect URI: `https://no-sled.iap-enlace.workers.dev/oauth/callback`
- Scopes: `modify-workout`, `modify-routine`, `read-exercise` and `modify-exercise`. The last one is for the exercises that Hevy does not have, and `HEVY_ADDS_EXERCISES` in `wrangler.jsonc` says that the app has it. If Hevy refuses one, the page says what to create by hand

## Deployment

What is in production is `main`, commit `a42e215`. Checked on 2 January 2027: `race.js`, `check.js`, `home.js` and `app.css` of the public site are the ones built from that commit. The code of the Worker itself cannot be compared from outside.

Cloudflare Workers Builds deploys every push to `main`: build `npm run build`, deploy `npx wrangler deploy`, preview builds off.

- Worker `no-sled`: https://no-sled.iap-enlace.workers.dev
- Before that, commit `08e8db5`, Cloudflare version `66682eb5`, 1 January 2027. `/check` and `/privacy` loaded, and `/check` said "Not connected"
- That deploy included the Durable Object class `WriteLedger`. Cloudflare accepted it. Its first save in production was the block of gate B
- Cloudflare cannot go back to a version from before that deploy. A mistake is corrected with a new commit
- Secrets present by name: `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET`, `SESSION_KEY`
- Workers logs, traces and issues: off

### Protecting `main`

The owner protected it on 1 January 2027. Read on GitHub the same day, [ruleset `main`](https://github.com/gortegarobert/no-sled/rules/31055574), active:

- Changes only through a pull request, with 0 approvals required.
- `checks (ubuntu-latest, chrome)` and `checks (windows-latest, msedge)` have to pass, on a branch that is up to date.
- It cannot be deleted, and force pushes are blocked.

Not checked: the bypass list, which GitHub shows only to the owner. It should be empty. Cloudflare still deploys every change that reaches `main`.

## Gate B checklist

Passed on 2 January 2027. The two open lines need a real account.

Stop date: 8 January 2027.

- [x] Hevy app created on a free account, without Pro
- [x] Real sign-in and authorization
- [x] Exercise list read, and station names matched
- [x] History read
- [x] One real workout saved. That it is private is seen by eye in Hevy
- [x] Read back unchanged. If Hevy rounds or reorders anything, step 5 names the field
- [ ] `/v1/workouts/count` equals the number of workouts in the list. A negative search depends on it. Step 6 reports it as `workout_count`
- [x] Workout recovered after disconnecting and connecting again
- [ ] The register of writes works in production: the same save sent twice gives one workout

## Open

- Contact address: chosen by the owner on 2 January 2027, in `site.json`. `/privacy` shows it in the build, and "address pending" is gone. Merged in [no-sled#4](https://github.com/gortegarobert/no-sled/pull/4).
- `npm ci` reports 3 high severity advisories in development tools. The second audit reviewed them: nothing of theirs is shipped.
- The title of a saved routine has no code any more. It is in the note of its last exercise. `/check` saves no routines.
- Limits that remain by design are in `docs/SECURITY.md` ("What is left") and `docs/AUDIT.md`.
