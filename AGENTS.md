# AGENTS.md

## What this is

Roxcost is an entry for Hevy Labs: hybrid race simulations (HYROX format) adapted to
the gear a gym really has, saved to the athlete's own Hevy account, so they can see what
each station costs the next run. Mobile first, everything user-facing in English.
Independent project, not affiliated with Hevy or HYROX.

Roxcost is the public name. Inside it is still no-sled: repository, Worker, address, Hevy app and the
titles of saved workouts, which the engine recognises. Do not rename those.

## Every session

- Start by reading `STATUS.md`: current phase, gate and what is really verified.
- Update it each time a phase closes.

## Commands

- `npm ci` installs the pinned versions
- `npm test` runs the engine and server tests (simulated Hevy)
- `npm run typecheck`
- `npm run build` writes `dist/`
- `npm run test:browser` runs Chrome or Edge at 320, 390 and 430 px. `CHANNEL=msedge` forces Edge
- `npm run test:worker` runs the built Worker in workerd with a real Durable Object
- `npm run test:mutants` checks that the tests catch deliberate bugs (`-- --browser` for all)
- `npm run dev:mock` serves the app against a simulated Hevy
- `npx tsx scripts/shots.ts FOLDER` takes pictures of the pages, after a build. `CHANNEL=chrome` for Chrome
- Deploy: push to `main`. Cloudflare Workers Builds deploys it. Do not deploy by hand.

## Layout

- `src/core/`: engine (rules, planner, timer, net blocks, Hevy payloads, history marker)
- `src/worker/`: Cloudflare Worker (OAuth, encrypted cookie, calls to Hevy, register of writes)
- `src/web/`: `/` with the demo, `/race` (planner, race clock, result, saves and history: `race.ts`, `session.ts`, `views.ts`), `/check` and `/privacy`, and the visual system (`app.css`, `parts.ts`)
- `src/design/`: sample of every component, built to `dist/design-sample.html` and never deployed
- `test/`: node tests and the simulated Hevy; `scripts/`: build, mock server, browser and runtime checks
- `docs/`: AUDIT, DESIGN, ENGINE, MARKER, SECURITY

## Rules that do not bend

1. Secrets never go in files, commits, logs or chat. `HEVY_CLIENT_ID`,
   `HEVY_CLIENT_SECRET` and `SESSION_KEY` live only in the Cloudflare dashboard.
   Request logging stays off: the callback URL carries the OAuth code.
2. No product interface before gate B has passed.
3. Never invent exercise IDs, Hevy API behaviour or sporting equivalences.
4. Every screen follows `docs/DESIGN.md` and uses its tokens and components. No styles in a page.
5. Say what kind of test it was: simulated Hevy, automated browser, real Hevy account
   or physical phone. Never report one that was not run.
6. `main` deploys by itself. While GitHub does not protect it, nobody pushes to it without the whole
   battery green on their own machine: `npm test`, `npm run typecheck`, `npm run build`,
   `npm run test:browser`, `npm run test:worker` and `npm run test:mutants -- --browser`.
