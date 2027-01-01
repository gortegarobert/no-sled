# Status

Updated 1 January 2027, after correcting the second external audit, of commit `5d07e2f`.

**These corrections are on the branch `claude/project-thread-xgk7ut`. They are not merged and not deployed.** A directed re-audit of them is pending, and it decides which findings are closed.

| Phase | State |
| --- | --- |
| A. Audit and data model | Done |
| B. Real integration | **Gate not passed.** Closed by the second audit until its findings are corrected and audited again. Nobody has connected a real account |
| C. Product interface | Not started. Waits for gate B |
| D. Validation and freeze | Not started |
| E. Planner and AI | Not started |
| F. Entry | Not started |

## Tests of the current code

Run on commit `88b8805`. Later commits only change documents, unless they say otherwise. Hevy is **simulated** in every row: it was written from the public reference and proves our side only.

On the owner's computer (Windows 11 ARM64, Node 26.15.1, npm 11.21.3):

| What | Kind of test | Result |
| --- | --- | --- |
| `npm test`: 170 tests, including 6,144 planner cases and 20,000 random races | Simulated Hevy, Node | 170 of 170 |
| `npm run typecheck`, `npm run build` | | Pass |
| `npm run test:worker`: built Worker and Durable Object | Simulated Hevy, local workerd | 7 of 7 |
| `npm run test:browser`: 42 flows at 320, 390 and 430 px, and the network guard | Simulated Hevy, automated Edge 159.0.4402.78 | 127 of 127 |
| `npm run test:mutants -- --browser`: deliberate bugs in the engine, the server and the page | Simulated Hevy, Node and automated Edge | 52 of 52 caught |
| Real Hevy account | | **Not done** |
| Physical phone | | **Not done** |

The same commit also passed on GitHub Actions, on Linux x64 with Chrome and on Windows x64 with Edge: every step of the workflow, whose deliberate bugs are the 39 that need no browser. [Run 53194998147](https://github.com/gortegarobert/no-sled/actions/runs/53194998147).

### Before and after

The findings were written as tests before any correction, in commit `5c323e2`. The final tests were also run against the source of `5d07e2f`:

| | On the source of `5d07e2f` | Now |
| --- | --- | --- |
| `test/reaudit.test.ts` | 16 of 20 fail. The other 4 are guards | All pass |
| `scripts/worker-check.mjs`, the 4 new steps | 4 of 4 fail, with two creations in Hevy | All pass |
| `scripts/reaudit-flows.ts`, at 390 px | 17 of 17 fail | All pass |

## Findings of the second audit

Corrected on the branch and tested with a simulated Hevy. **Open until the re-audit.**

| Finding | What changed |
| --- | --- |
| A1.1 old checks | Every attempt has its own code. What a check learns only changes the attempt it began with |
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

- Commit `66b7ee7`, after the first audit: 144 tests, 3 steps in workerd, 76 browser checks and 23 deliberate bugs on GitHub Actions (Linux with Chrome, Windows with Edge), and 28 deliberate bugs with the browser ones in a Linux container. [Run 53187025529](https://github.com/gortegarobert/no-sled/actions/runs/53187025529). All of it passed, and the second audit still found the failures above.
- Before the first audit: 69 tests (54 of logic, 15 of the server) and 10 browser flows. The flows ran at 390 px only; 320 and 430 px were checked only for size. On Chrome that check opened connections to hevy.com, and on Edge it reached Hevy's sign-in page.
- "11 deliberate bugs, 11 caught" is withdrawn: there is no record of which ones they were. `npm run test:mutants` takes its place and can be repeated.
- `npm test` and `npm run build` passed on the owner's Surface (Windows, ARM64) before the first audit.

## Hevy app

The OAuth app "No Sled" exists, created with a free Hevy account.

- Redirect URI: `https://no-sled.iap-enlace.workers.dev/oauth/callback`
- Scopes: `modify-workout`, `modify-routine`, `read-exercise`

## Deployment

What is in production is `main`, **without** the corrections of the second audit.

Cloudflare Workers Builds deploys every push to `main`: build `npm run build`, deploy `npx wrangler deploy`, preview builds off.

- Worker `no-sled`: https://no-sled.iap-enlace.workers.dev
- Last deployment verified: commit `08e8db5`, Cloudflare version `66682eb5`, 1 January 2027. `/check` and `/privacy` load with the corrected code, and `/check` says "Not connected". Nobody has signed in or saved anything there since
- That deploy included the Durable Object class `WriteLedger`. Cloudflare accepted it, but the register has not been used in production yet: it starts with the first save
- Cloudflare cannot go back to a version from before that deploy. A mistake is corrected with a new commit
- Secrets present by name: `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET`, `SESSION_KEY`
- Workers logs, traces and issues: off

### Protecting `main`

On 1 January 2027 GitHub reports `main` as not protected, so a push deploys even if the checks fail. Only the owner can change it: repository, Settings, Rules, Rulesets, New branch ruleset.

1. Name `main`, Enforcement status **Active**, empty Bypass list, Target branches: Include default branch.
2. Tick **Restrict deletions** and **Block force pushes**.
3. Tick **Require a pull request before merging**, with 0 approvals: nobody else can approve.
4. Tick **Require status checks to pass** and **Require branches to be up to date before merging**. Add `checks (ubuntu-latest, chrome)` and `checks (windows-latest, msedge)`.
5. Create. Cloudflare keeps deploying `main`, now only after a merge with both jobs green.

Until then, the whole battery has to be green on the own machine before any push to `main`.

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
