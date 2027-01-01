# Status

Updated 1 January 2027.

| Phase | State |
| --- | --- |
| A. Audit and data model | Done |
| B. Real integration | Code ready. **Gate not passed:** needs a real Hevy app and account |
| C. Product interface | Not started. Waits for gate B |
| D. Validation and freeze | Not started |
| E. Planner and AI | Not started |
| F. Entry | Not started |

## Deployment

Deployed 1 January 2027 at 19:15 (Europe/Madrid) by Cloudflare Workers Builds from `main`: build `npm run build`, deploy `npx wrangler deploy`, preview builds off. Every push to `main` deploys.

- Worker: `no-sled`
- URL: https://no-sled.iap-enlace.workers.dev
- Deployed commit: `b1ab1f1` (application code as in `e5dff5b`)
- Cloudflare version: `2d716496-5266-412c-bab8-509d42869741`
- Secrets present by name: `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET`, `SESSION_KEY`
- Workers logs, traces and issues: off
- `/`, `/privacy` and `/check` load. "Connect with Hevy" reaches Hevy's sign-in page. The consent screen behind it has not been seen
- No `package-lock.json` yet, so the build resolves versions itself (it used Bun)
- Pending: contact address in `site.json` (the privacy page says "address pending")

## Test ledger

| Kind | What | Result |
| --- | --- | --- |
| Automated, pure logic | 54 tests, including 6,144 planner cases | Pass |
| Automated, simulated Hevy | 15 server tests | Pass |
| Automated Chrome, simulated Hevy | 10 flows at 320, 390 and 430 px | Pass |
| Deliberate bugs | 11 introduced, 11 caught | Pass |
| Real Hevy account | None | **Not done** |
| Cloudflare deployment | Build and deploy from `main`; three pages load in production | Pass |
| Physical phone | None | **Not done** |

The simulated Hevy was written from the public reference. It proves our side only.

## Gate B checklist

- [ ] Hevy accepts the app without Pro
- [ ] Real sign-in
- [ ] Exercise list read, and station names matched
- [ ] History read
- [ ] One real workout saved, and seen as private in Hevy
- [ ] Read back unchanged
- [ ] Marker recovered after reconnecting

Stop date: 8 January 2027.
