# Status

Updated 1 January 2027, after correcting the external audit of commit `9cdf8e9`.

| Phase | State |
| --- | --- |
| A. Audit and data model | Done |
| B. Real integration | **Gate not passed.** Audit findings corrected. Authorization and a real save are pending |
| C. Product interface | Not started. Waits for gate B |
| D. Validation and freeze | Not started |
| E. Planner and AI | Not started |
| F. Entry | Not started |

## Tests of the current code

Run on commit `66b7ee7`. Later commits only change this file, unless they say otherwise. Hevy is **simulated** in every row: it was written from the public reference and proves our side only.

| What | Where it ran | Result |
| --- | --- | --- |
| `npm ci`, typecheck, build | GitHub Actions, Linux x64 and Windows x64, Node 22.24.0 | Pass |
| `npm test`: 144 tests, including 6,144 planner cases and 20,000 random races | GitHub Actions, both | 144 of 144 |
| `npm run test:worker`: built Worker and Durable Object in workerd | GitHub Actions, both | 3 of 3 |
| `npm run test:browser`: 25 flows at 320, 390 and 430 px, and the network guard | GitHub Actions, Linux, Chrome 159.0.8154.112 | 76 of 76 |
| The same | GitHub Actions, Windows, Edge 159.0.4402.55 | 76 of 76 |
| `npm run test:mutants`: deliberate bugs in the engine and the server | GitHub Actions, both | 23 of 23 caught |
| The same with `-- --browser`, five more in the page | Claude's Linux arm64 container | 28 of 28 caught |
| `wrangler deploy --dry-run`, wrangler 4.177.0: the configuration is accepted | Claude's container, without the workerd binary | Pass |
| Real Hevy account | Nowhere | **Not done** |
| Physical phone | Nowhere | **Not done** |
| The owner's Surface | Nowhere since these changes | **Not done** |

[Run 53187025529](https://github.com/gortegarobert/no-sled/actions/runs/53187025529). The workflow is `.github/workflows/checks.yml`. Cloudflare does not wait for it.

### Before and after

The findings were written as tests before any correction, in commit `b5f254b`.

| | At `b5f254b` | Now |
| --- | --- | --- |
| `test/audit.test.ts` | 38 of 42 fail. The other 4 are guards | All pass |
| `scripts/audit-flows.ts` | 12 of 14 fail at each width. The other 2 are guards | All pass |

One more guard was added later (browser storage blocked). It also passes on the audited code.

## Findings of the audit

| Finding | State |
| --- | --- |
| A1 duplicates, A2 edited workouts, A3 blocks that are not equivalent | Corrected, tested with a simulated Hevy |
| M1 data after disconnecting, M2 unknown outcomes, M3 decimals, M4 lost form, M5 false reconnection | Corrected, tested with a simulated Hevy |
| B1 pauses, B2 alternatives, B3 body size, B4 limit message, B5 repeated sessions, B6 shared absence | Corrected |
| Browser check reached the real hevy.com | Corrected. The sign-in page is local, and any attempt to reach Hevy fails the run |

A second independent audit is pending.

## Historical results

Not repeated on the current code, or replaced.

- Before the audit: 69 tests (54 of logic, 15 of the server) and 10 browser flows. The flows ran at 390 px only; 320 and 430 px were checked only for size. On Chrome that check opened connections to hevy.com, and on Edge it reached Hevy's sign-in page.
- "11 deliberate bugs, 11 caught" is withdrawn: there is no record of which ones they were. `npm run test:mutants` takes its place and can be repeated.
- `npm test` and `npm run build` passed on the owner's Surface (Windows, ARM64) before the audit.

## Hevy app

The OAuth app "No Sled" exists, created with a free Hevy account.

- Redirect URI: `https://no-sled.iap-enlace.workers.dev/oauth/callback`
- Scopes: `modify-workout`, `modify-routine`, `read-exercise`

## Deployment

Cloudflare Workers Builds deploys every push to `main`: build `npm run build`, deploy `npx wrangler deploy`, preview builds off.

- Worker `no-sled`: https://no-sled.iap-enlace.workers.dev
- Last deployment verified: commit `08e8db5`, Cloudflare version `66682eb5`, 1 January 2027. `/check` and `/privacy` load with the corrected code, and `/check` says "Not connected". Nobody has signed in or saved anything there since
- That deploy included the Durable Object class `WriteLedger`. Cloudflare accepted it, but the register has not been used in production yet: it starts with the first save
- Cloudflare cannot go back to a version from before that deploy. A mistake is corrected with a new commit
- Secrets present by name: `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET`, `SESSION_KEY`
- Workers logs, traces and issues: off

## Gate B checklist

Stop date: 8 January 2027.

- [x] Hevy app created on a free account, without Pro
- [ ] Real sign-in and authorization
- [ ] Exercise list read, and station names matched
- [ ] History read
- [ ] One real workout saved, and seen as private in Hevy
- [ ] Read back unchanged. If Hevy rounds or reorders anything, step 5 names the field
- [ ] `/v1/workouts/count` equals the number of workouts in the list. A negative search depends on it
- [ ] Workout recovered after disconnecting and connecting again
- [ ] The register of writes works in production: the same save sent twice gives one workout

## Open

- Contact address in `site.json`. The privacy page says "address pending". Required before anyone else connects.
- `npm ci` reports 3 high severity advisories in development tools. The dependencies did not change, and nothing of theirs is shipped. Not reviewed.
- Limits that remain by design are in `docs/SECURITY.md` ("What is left") and `docs/AUDIT.md`.
