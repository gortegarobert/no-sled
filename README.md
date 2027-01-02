# Roxcost

Train all eight stations with the gear you have. See what each one costs your next run.

Built by a sledless athlete.

Roxcost is an independent companion for [Hevy](https://www.hevyapp.com/). It builds a hybrid race simulation from the equipment in your gym, saves the finished session to your Hevy account, and compares whole blocks: station, transitions and the run that follows.

**Status:** development. The engine and the Hevy integration are written and tested against a simulated Hevy. The connection check passed with a real account on a phone on 2 January 2027. The planner, the race clock and the result have only run against a simulated Hevy. See [STATUS.md](STATUS.md). The repository, the Worker and the Hevy app keep the working name, no-sled.

## How it is built

| Part | Where |
| --- | --- |
| Rules, stations, planner, race clock, net blocks, marker | `src/core` (pure TypeScript, no network) |
| Sign-in, encrypted session, Hevy requests | `src/worker` (Cloudflare Worker) |
| Demo, planner, race clock, result, history, connection check and visual system | `src/web` |

Training data stays in Hevy. The server only keeps a short register of writes, without training data, so that nothing is saved twice ([how](docs/SECURITY.md)). No runtime dependencies.

## Run it locally

Requires Node 22.

```sh
npm install
npm run typecheck
npm test
npm run test:browser   # Chrome or Edge, simulated Hevy, three widths. CHANNEL=msedge forces Edge
npm run test:worker    # the built Worker in Cloudflare's runtime, simulated Hevy
npm run test:mutants   # deliberate bugs that the tests have to catch. -- --browser for all of them
npm run dev:mock       # http://localhost:8787, with a simulated Hevy and sign-in
```

## Deploy

1. Create an OAuth app in the [Hevy developer portal](https://developers.hevy.com/apps) with the scopes `modify-workout`, `modify-routine` and `modify-exercise`. Hevy does not let you change the scopes of an app later. With `read-exercise` in place of the last one everything works, except that the athlete has to add by hand, once, the exercises that Hevy does not have. With `modify-exercise`, set the variable `HEVY_ADDS_EXERCISES` to `yes` in `wrangler.jsonc`.
2. Set its redirect URI to `https://YOUR-HOST/oauth/callback`.
3. Add three secrets to the Worker: `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET` and `SESSION_KEY` (any random text of 32 characters or more).
4. Put a contact address in `site.json`. The privacy page shows it.
5. Run `npm run deploy`, or connect the repository to Cloudflare Workers Builds. The first deploy creates the Durable Object class `WriteLedger`. Nothing has to be created by hand.

Then open `/check` and follow the six steps. The product is at `/race`.

## Documents

- [docs/AUDIT.md](docs/AUDIT.md): what the official sources say, and what they leave open
- [docs/DESIGN.md](docs/DESIGN.md): brand, visual system and rules for new screens
- [docs/ENGINE.md](docs/ENGINE.md): sport rules and design choices
- [docs/MARKER.md](docs/MARKER.md): how a session is stored in a workout description
- [docs/SECURITY.md](docs/SECURITY.md): sign-in, cookies, writes

Not affiliated with, endorsed by or sponsored by Hevy or HYROX.
