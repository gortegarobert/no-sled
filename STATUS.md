# Status

Updated 1 January 2027.

| Phase | State |
| --- | --- |
| A. Audit and data model | Done |
| B. Real integration | Deployed. **Gate not passed:** authorization and a real save are pending |
| C. Product interface | Not started. Waits for gate B |
| D. Validation and freeze | Not started |
| E. Planner and AI | Not started |
| F. Entry | Not started |

## Hevy app

The OAuth app "No Sled" exists, created with a free Hevy account.

- Redirect URI: `https://no-sled.iap-enlace.workers.dev/oauth/callback`
- Scopes: `modify-workout`, `modify-routine`, `read-exercise`

## Deployment

Cloudflare Workers Builds deploys every push to `main`: build `npm run build`, deploy `npx wrangler deploy`, preview builds off.

- Worker `no-sled`: https://no-sled.iap-enlace.workers.dev
- Application source: unchanged since commit `e5dff5b`
- Last deployment verified when this was written: commit `844343c`, Cloudflare version `0c37b4a8`
- Dependencies pinned in `package-lock.json`
- Secrets present by name: `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET`, `SESSION_KEY`
- Workers logs, traces and issues: off
- `/`, `/privacy` and `/check` load. "Connect with Hevy" reaches Hevy's sign-in page. The consent screen behind it has not been seen
- Pending: contact address in `site.json` (the privacy page says "address pending")

## Test ledger

| Kind | What | Result |
| --- | --- | --- |
| Automated, pure logic | 54 tests, including 6,144 planner cases | Pass |
| Automated, simulated Hevy | 15 server tests | Pass |
| Automated Chrome, simulated Hevy | 10 flows at 320, 390 and 430 px | Pass |
| Deliberate bugs | 11 introduced, 11 caught | Pass |
| Cloudflare deployment | Build and deploy from `main`; three pages load in production | Pass |
| Real Hevy account | None | **Not done** |
| Physical phone | None | **Not done** |

The simulated Hevy was written from the public reference. It proves our side only.

## Gate B checklist

- [x] Hevy app created on a free account, without Pro
- [ ] Real sign-in and authorization
- [ ] Exercise list read, and station names matched
- [ ] History read
- [ ] One real workout saved, and seen as private in Hevy
- [ ] Read back unchanged
- [ ] Marker recovered after reconnecting

Stop date: 8 January 2027.

## Surface run

`npm test` and `npm run build` passed on the owner's Surface (Windows, ARM64) before the commit that added this section.
