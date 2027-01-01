# Security

- **State:** 256 random bits in an encrypted cookie that lasts 10 minutes. It is checked before the code is exchanged, and removed afterwards.
- **Session:** the access token lives in an AES-256-GCM cookie: `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`, one hour at most. The refresh token is discarded.
- **Writes:** same origin, JSON only, 32,768 bytes at most (counted while reading), CSRF token, closed schema, two confirmations and the same account that started the session. The server builds the request and always sets `is_private: true`.
- **Errors:** Hevy error bodies are never forwarded.
- **Logs:** Worker request logs are off, because the callback URL contains the sign-in code.
- **Build:** fails if a server-only name appears in a public file.

Known limit: a stolen state cookie could be replayed within 10 minutes. The sign-in code itself works only once.

## Saving once

Hevy documents no idempotency key, so a request that gets no answer may or may not have been stored. The server keeps its own register of writes: a Durable Object per Hevy account, with SQLite. It is one object per account because that gives one queue per account: two requests cannot both find that nothing was sent.

| State | Meaning | Can it be sent? |
| --- | --- | --- |
| no row | Never sent, or Hevy refused it | Yes |
| `sending` | On its way. After 30 s without an end, it becomes `unknown` | No |
| `unknown` | Sent, and nobody knows how it ended | No |
| `absent` | A complete search did not find it. Lasts 10 minutes | Yes, if the athlete asks |
| `saved` | In Hevy | No. The same request gets the first result |

- The row is written before the request goes out. Without the register, nothing is sent.
- If the register fails after Hevy answered, the row stays as `sending`, which blocks a copy.
- Only 400, 401, 403, 404, 405, 413, 415, 422 and 429 count as a refusal. Any other failure is `unknown`, and so is a 2xx without a usable id.
- The same workout under two ids, as from two tabs, is one operation: the register compares a fingerprint of the content. Routines have no start time, so the same plan can be saved twice on purpose, and only the id counts.
- A workout that started more than 30 days ago is refused. Rows last 40 days, so none disappears while its workout could still be sent.
- If the athlete deletes the workout in Hevy and confirms a new save, it is written again.

### Looking in Hevy

`POST /api/workouts/check` and `/api/routines/check` read the whole list, ten pages per request, and never write in Hevy.

- **Found:** the id is in the description, even in a cut marker, or the start and every set are the same.
- **Possible:** same start, a date that cannot be read, or a No Sled title within a day without a code. Nothing can be sent. The athlete can say "It is this one".
- **Not found:** only if every workout was seen once, the count from `/v1/workouts/count` was the same before and after, and the search began at least 2 minutes after the request. Those 2 minutes are our margin, not a figure from Hevy.
- **Anything else:** it stays pending.

What is left: if Hevy stored the workout, and then its description, title and start were all changed before the search, it would not be recognised. The athlete confirms every retry.

### What the register stores

Operation id (random), fingerprint (HMAC-SHA-256 with a key derived from `SESSION_KEY`), state, the id Hevy gave, two times, and during a search the first 13 characters of the Hevy ids already seen. The object's name is another HMAC of the Hevy user id. No training data, no user id, no name, no token. Rows are deleted 40 days after they last changed, and the whole object when it is empty.

Changing `SESSION_KEY` changes every name and fingerprint, so the old register is no longer found. A save that was pending is then searched for in Hevy before it can be sent again.

### Cost on the free plan

| | Per save | Per check | Free limit |
| --- | --- | --- | --- |
| Worker requests | 1 | 1 per 100 workouts | 100,000 a day |
| Durable Object requests | 2 | 2 or 3 per request | 100,000 a day |
| Requests to Hevy | 1 | 13 at most | 50 per Worker request |
| Rows written | about 4, plus an index | 1 or 2 | 100,000 a day |
| CPU | not measured in Cloudflare | about 2.5 ms of parsing for 10 full pages, measured in Node | 10 ms |
