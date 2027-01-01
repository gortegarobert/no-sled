# Status

Updated 1 January 2027, after correcting the re-audit of commit `f64eaa5`.

**These corrections are on the branch `claude/project-thread-xgk7ut`. They are not merged and not deployed.** Another independent re-audit of them is pending, and it decides which findings are closed.

| Phase | State |
| --- | --- |
| A. Audit and data model | Done |
| B. Real integration | **Gate not passed.** The re-audit of `f64eaa5` kept it closed, with five findings. It stays closed until they are reproduced as corrected by someone else. Nobody has connected a real account |
| C. Product interface | Not started. Waits for gate B |
| D. Validation and freeze | Not started |
| E. Planner and AI | Not started |
| F. Entry | Not started |

## Tests of the current code

Run on commit `a51e587`. Later commits only change this file. Hevy is **simulated** in every row: it was written from the public reference and proves our side only.

On the owner's computer (Windows 11 ARM64, Node 26.15.1, npm 11.21.3):

| What | Kind of test | Result |
| --- | --- | --- |
| `npm test`: 220 tests, including 6,144 planner cases and 20,000 random races | Simulated Hevy, Node | 220 of 220 |
| `npm run typecheck`, `npm run build` | | Pass |
| `npm run test:worker`: built Worker and Durable Object, and the update of the deployed version on the same storage | Simulated Hevy, local workerd, clock moved 2 minutes | 14 of 14 |
| The same with `REAL_CLOCK=1`, which waits those 2 minutes each time | Simulated Hevy, local workerd | 14 of 14 |
| `npm run test:browser`: 68 flows at 320, 390 and 430 px, and the network guard | Simulated Hevy, automated Edge 159.0.4402.78 | 205 of 205 |
| `npm run test:mutants -- --browser`: deliberate bugs in the engine, the server and the page, each one caught by an assertion | Simulated Hevy, Node and automated Edge | 81 of 81 caught |
| Real Hevy account | | **Not done** |
| Physical phone | | **Not done** |

The same commit also passed on GitHub Actions, on Linux x64 with Chrome and on Windows x64 with Edge: every step of the workflow, whose deliberate bugs are the 56 that need no browser. [Run 53202992675](https://github.com/gortegarobert/no-sled/actions/runs/53202992675).

### Before and after

The findings were written as tests before any correction, in commit `abf35b5`, which changes nothing under `src/`:

| | On the source of `f64eaa5` | Now |
| --- | --- | --- |
| `test/reaudit2.test.ts` | 30 of 45 fail. The other 15 are guards | All pass |
| `scripts/worker-check.mjs`, the 7 new steps, with the clock moved and with the real one | 7 of 7 fail | All pass |
| `scripts/reaudit2-flows.ts`, at 320, 390 and 430 px | 17 of 22 fail. The other 5 are guards | All pass |

Four more flows were added with the corrections, for the same mistakes in other places. They fail on the source of `f64eaa5` too: 21 of 26 in all, at the three widths.

## Findings of the re-audit of `f64eaa5`

Corrected on the branch and tested with a simulated Hevy. **Open until the next independent verdict.**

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

Of commit `5d07e2f`. Corrected on the branch. The re-audit reported the five above, and its verdict is what counts for the rest.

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

- Commit `88b8805`, after the second audit: 170 tests, 7 steps in workerd, 127 browser checks and 52 deliberate bugs on the owner's computer, and [run 53194998147](https://github.com/gortegarobert/no-sled/actions/runs/53194998147) on GitHub Actions. All of it passed, and the re-audit still found the five failures above.
- Commit `66b7ee7`, after the first audit: 144 tests, 3 steps in workerd, 76 browser checks and 23 deliberate bugs on GitHub Actions (Linux with Chrome, Windows with Edge), and 28 deliberate bugs with the browser ones in a Linux container. [Run 53187025529](https://github.com/gortegarobert/no-sled/actions/runs/53187025529). All of it passed, and the second audit still found the failures above.
- Before the first audit: 69 tests (54 of logic, 15 of the server) and 10 browser flows. The flows ran at 390 px only; 320 and 430 px were checked only for size. On Chrome that check opened connections to hevy.com, and on Edge it reached Hevy's sign-in page.
- "11 deliberate bugs, 11 caught" is withdrawn: there is no record of which ones they were. `npm run test:mutants` takes its place and can be repeated.
- `npm test` and `npm run build` passed on the owner's Surface (Windows, ARM64) before the first audit.

## Hevy app

The OAuth app "No Sled" exists, created with a free Hevy account.

- Redirect URI: `https://no-sled.iap-enlace.workers.dev/oauth/callback`
- Scopes: `modify-workout`, `modify-routine`, `read-exercise`

## Deployment

What is in production is `main`, commit `5d07e2f`, **without** the corrections of the second audit nor those of the re-audit.

Cloudflare Workers Builds deploys every push to `main`: build `npm run build`, deploy `npx wrangler deploy`, preview builds off.

- Worker `no-sled`: https://no-sled.iap-enlace.workers.dev
- Last deployment verified: commit `08e8db5`, Cloudflare version `66682eb5`, 1 January 2027. `/check` and `/privacy` load with the corrected code, and `/check` says "Not connected". Nobody has signed in or saved anything there since
- That deploy included the Durable Object class `WriteLedger`. Cloudflare accepted it, but the register has not been used in production yet: it starts with the first save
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

Nothing here starts before the re-audit opens the gate.

Stop date: 8 January 2027.

- [x] Hevy app created on a free account, without Pro
- [ ] Real sign-in and authorization
- [ ] Exercise list read, and station names matched
- [ ] History read
- [ ] One real workout saved, and seen as private in Hevy
- [ ] Read back unchanged. If Hevy rounds or reorders anything, step 5 names the field
- [ ] `/v1/workouts/count` equals the number of workouts in the list. A negative search depends on it. Step 6 reports it as `workout_count`
- [ ] Workout recovered after disconnecting and connecting again
- [ ] The register of writes works in production: the same save sent twice gives one workout

## Open

- Contact address in `site.json`. The privacy page says "address pending". Required before anyone else connects.
- `npm ci` reports 3 high severity advisories in development tools. The second audit reviewed them: nothing of theirs is shipped.
- In Hevy, the title of a saved routine now ends in a code of 10 characters instead of 4. `/check` saves no routines.
- Limits that remain by design are in `docs/SECURITY.md` ("What is left") and `docs/AUDIT.md`.
