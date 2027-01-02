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
| no row | Never sent, or Hevy refused it | Yes, if the workout is less than 30 days old |
| `sending` | On its way. After 30 s without an end, it becomes `unknown` | No |
| `unknown` | Sent, and nobody knows how it ended | No |
| `absent` | A complete search did not find it. Lasts 10 minutes | Yes, if the athlete asks |
| `saved` | In Hevy | No. The same request gets the first result |

- The row is written before the request goes out. Without the register, nothing is sent.
- Every attempt has its own random code, and Hevy is read between two commands to the register. So what a check learns, good or bad, is filed under the attempt it began with, and the page is told what the register says afterwards. An old check that ends during a retry cannot free it. Nor can it say that it found the workout: what it found may have been deleted since, and its id would hide the one that the retry created. The page is then asked to check again.
- If two checks of the same attempt disagree, one that found it and one that proved that it is not there, neither is believed. The row goes back to `unknown` with a new code, and a new search decides.
- If the register fails after Hevy answered, the row stays as `sending`, which blocks a copy.
- Only 400, 401, 403, 404, 405, 413, 415, 422 and 429 count as a refusal. Any other failure is `unknown`, and so is a 2xx without a usable id.
- The same workout under two ids, as from two tabs, is one operation: the register compares a fingerprint of the content. Routines have no start time, so the same plan can be saved twice on purpose, and only the id counts.
- A workout that started more than 30 days ago is not written. Rows last 40 days, so none disappears while its workout could still be sent. The limit is for new writes only: a save on record can be checked, and is answered with what is known, at any age.
- Routines have no start time, so they have no age limit. The same request sent more than 40 days later would create a second routine.
- If the athlete deletes the workout in Hevy and confirms a new save, it is written again.

### Looking in Hevy

`POST /api/workouts/check` and `/api/routines/check` read the whole list, ten pages per request, and never write in Hevy.

- **Found:** the id is in the description, even in a cut marker. Without the id, the start and every set have to be the same, and also every time in the marker of the other id, or the length if there is no marker. For a routine, only the whole id, in the note of its last exercise or, in older ones, in the title, with or without other codes around it. Inside a longer code it does not count.
- **Possible:** for a workout, the same start without a whole marker of another session, or a No Sled title or the same work within a day and without a marker. For a routine created since the save, a No Sled title, any shared exercise or no exercises at all. For a routine of any date, the beginning of the id, as in a cut title, or the id inside something longer. Nothing can be sent. The athlete can say "It is this one". If there are several, the one with the closest code is offered.
- **Something else:** only if what could be read says so: the marker of another session, a routine with the whole id of another one in its notes, a routine that was there before the save, a No Sled title with another whole id, or another title with other exercises. A short code, such as `#1` or `#2027`, says nothing: the athlete may have typed it.
- **Cannot be told:** a row without the title, the date or the exercises that would tell it apart. It proves nothing, so the check stays pending as unreadable, and the next one starts again. A possible match that comes without its title or date cannot be accepted either.
- **Not found:** only if the search was complete, every item was something else, and it began at least 2 minutes after the request. Those 2 minutes are our margin, not a figure from Hevy.
- **Anything else:** it stays pending.

A search is complete only if all of this is true:

- The first page was read, whatever the count says. A count of zero proves nothing on its own.
- Every answer had its list, the page that was asked for, and an id and a list of exercises in every item. An answer without its list is unreadable, not empty. What else is missing in an item is noted down, and counts as "cannot be told" if it matters.
- No id was seen twice, and the number of pages did not change.
- For workouts, `/v1/workouts/count` gave the same number before and after, and it is the number of workouts read. A count that cannot be read is unknown, not zero. Hevy has no count for routines, so there the pages have to agree with each other.

If the count and the list do not agree in a real account, no search will ever be complete and a lost save will stay pending. That never allows a copy. Step 6 of `/check` compares the two and reports it, without changing the result of the step.

A search that was left half done by another version of this code starts again, because its pages were judged with other rules.

Two blocks can have the same start, exercises, distance, weight and effort, and differ only in times that Hevy has no field for, such as the push. Each one is recognised by its own code. If the first one lost its marker, and both last the same to the second, the second one is still taken for it. That never makes a copy, but the second one would be missing.

What is left. The athlete confirms every retry, and in these cases a copy is still possible:

- Hevy stored the workout, and then its description, title and start were all changed before the search.
- The code in the title of a No Sled routine was replaced by another word of exactly ten lowercase letters and digits after a `#`, such as `#2027summer`. It has the form of a whole id, so it reads as another routine. Any other length is a doubt.

And in this one nothing can be sent until Hevy changes what it answers: if it always sent a routine created after the save without its title, that save would stay pending.

### The fingerprint does not depend on the titles

The register compares content, and a title is how the content looks. So the fingerprint is made from a text of its own (`contentText` in `src/core/hevy.ts`) with the titles that commit `5d07e2f` wrote, whatever they look like today. Commit `f64eaa5` changed the title of routines from 4 to 10 characters of the id, and with it every fingerprint: a routine on record from before was answered with `conflict`.

- Saves from `5d07e2f`, the version in production, keep their fingerprint. Two tests hold real ones, and `npm run test:worker` runs the change on real storage: it builds that version from its commit, saves with it, and starts the current one on the same files.
- Since the audit of `a42e215` the title has no code, so that it can be read. The id is in the note of the last exercise ("Roxcost code #…"). If Hevy did not give the notes back, a routine whose answer was lost would be a doubt, and the athlete would have to say "It is this one". It never allows a copy.
- A routine from that version has 4 characters in its title. That is not proof, so if its answer was lost the athlete has to say "It is this one".
- Other content is still a conflict.
- Commits between `5d07e2f` and this correction, `f64eaa5` included, were never deployed. A local register with routines saved by them gives `conflict`.
- The notes of a routine and the description of a workout are in the fingerprint. Changing those texts needs the same care.

### What the browser keeps of each account

`ns_race` holds the session on screen, with its account if it has one. What has to wait for another account is in `ns_race.<account>.<id>`, one entry for each session or routine, so that none takes the place of another. `<account>` is the pseudonym of the register, not the Hevy user.

- A new session has no account until somebody connects. It belongs to the first one that does.
- Disconnect, in `/race` or in `/check`, removes from every tab what Hevy sent and the session that is already saved. The tabs do it when they are told, without waiting for an answer of the server.
- A session that is not in Hevy stays on screen after Disconnect, as the privacy page says. If another account connects, it is put aside for its owner. The gear, exercises, loads and pace of its plan are put aside too, out of sight, and come back with the same account.
- A routine without an answer is put aside, out of sight, and only its account can check it.
- After a sign-in, a session with an owner is not drawn until the server says who has connected.

### Exercises of the athlete's own

Only with the variable `HEVY_ADDS_EXERCISES`, which says that our Hevy app has the permission. `POST /api/exercises` adds one of the exercises of `src/core/own.ts`. The browser sends only its code, never a name or a type. It asks for the same as any other write: our page, the token of the session, the confirmation and the same account.

1. The whole list of Hevy is read. If one of the athlete's own has the same name and type, that one is used. A list that is not whole adds nothing.
2. The register lets one request through. Its row has the code as its id, so there is one for each account and exercise, whatever the tab.
3. The list is read again to take the id from there.

Any answer of success means that the exercise was created, whatever its body. If it brings an id, that exercise is used by its id, without waiting for the list. What Hevy answered (status, kind and shape of the body, and the text of its error without addresses, links, numbers or anything long) goes to the athlete's own page, and it is neither stored nor logged.

If the answer is lost or brings no id, the same save looks in the list four times more, in 14 seconds. If it is still not there, the next try begins with the list. After two failures in a row the page stops trying for that plan. If it is not there, two minutes have to pass since the first request. **What is left:** if Hevy took longer than that to show in its list an exercise that it had created, a second one could be added. Nothing suggests that it does, and it has not been measured.

### What the register stores

One Durable Object per Hevy account. Its name is an HMAC-SHA-256 of the Hevy user id. It has one row per save:

| Column | Content |
| --- | --- |
| `kind` | Workout, routine or exercise |
| `id` | The 10 random characters of the save. They are also in Hevy: in the marker of a workout, and in a note of a routine. For an exercise, the three letters of its code |
| `print` | Fingerprint of the content: HMAC-SHA-256 with a key derived from `SESSION_KEY` |
| `state` | One of the states above |
| `hevy_id` | The whole id that Hevy gave to the workout or routine. For an exercise, what it answered when it was created |
| `at`, `touched` | When it was sent, and when the row last changed |
| `gen` | Random code of the attempt |
| `scan` | Only during a search: when it began, page, number of pages, count, the first 13 characters of every Hevy id read, and the **whole** id of up to two possible matches. Also whether something could not be read, and the version of the rules |

It holds no exercises, loads, times of the workout, name, token or Hevy user id in clear. It is still personal data. The names and fingerprints are pseudonyms, not anonymous: whoever has `SESSION_KEY` and a Hevy user id can find that person's register, and can test whether a given workout is in it. The rows show when somebody saved something and which items in Hevy are theirs.

**How long.** A row is deleted 40 days after it last changed, and the whole object when it is empty. A search that was left half way stays in its row until someone finishes it or the row is deleted. That deletion is ours and is not the end: Cloudflare can restore a SQLite Durable Object to [any point in the last 30 days](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), so a deleted row can be recovered for up to 30 days more. About 70 days in all.

**How much.** 500 rows per account, about 12 saves a day for 40 days. After that new saves are refused with `register_full`, because removing a row early would allow a copy. Saves on record can still be checked. One search notes down 5,000 ids at most, about 80 kB. In a longer history a match is still found, but "not found" is never concluded. A row without a search is under 1 kB, so a full register is under 1 MB, and the worst case, 500 searches left half way, is about 40 MB. Cloudflare allows [8 MB per row, and 1 GB per object and 5 GB per account on the free plan](https://developers.cloudflare.com/durable-objects/platform/limits/).

### Changing `SESSION_KEY`

**A pending save is not recovered after this change.** It changes the name of every object, every fingerprint and the code under which the browser keeps its data. So the old register is no longer found, the page no longer offers the pending save, and nothing is searched for before the same workout is sent again: a copy is possible. A test fixes this behaviour (`limit: with another SESSION_KEY`). Before changing it, check that no save is pending. If it has to be changed at once, look in Hevy by eye before repeating a save. Recovering on its own would need the old key to stay in service next to the new one, which is not built.

The old registers stay until their own 40 days are over.

## Who an answer belongs to, in the browser

- **The account.** A visit ends with Disconnect, with a connection that ended and with another account, in this tab or in another one. Any of the three is enough on its own: the page does not wait for its own question about who is connected, because that one can fail. Reads are cancelled, and an answer that comes later is dropped. A save on its way is not cancelled: it stays on record as sent, and is checked when its account comes back.
- **What is kept when the connection ends.** The form and a save that is not verified, in this browser, under a code of the account. If the browser does not let the page store anything, they stay in the memory of that tab, are never shown to another account, and the page says so. After Disconnect only a save that is not verified is kept, with what step 6 needs.
- **The save.** An answer about a save counts only while it is the one on record. Reading a workout back late does not touch the next one.
- **Step 6.** A recovery belongs to one account, one save and one Disconnect after it. If any of them changes before its answer comes, here or in another tab, the answer is dropped. Every save and every new recovery first take back the last result, the comparison of the count included, so nothing old can be read as today's.

### The product page, `/race`

- It saves with the same routes, the same register and the same lock as `/check`. A workout and a routine are two actions, each with its own tick and its own record. The tick belongs to one exact content: any change takes it back.
- The session is stored after every tap, before anything is drawn. What is kept is listed on the privacy page. It works without an account.
- A session that nobody owns belongs to the first account that connects. From then on it is put aside when another account connects, and comes back with its own. If the browser cannot put it aside, the other account is not let in on this page.
- Once it is sent, a session cannot be corrected or undone: it is what was sent. After Disconnect it goes if Hevy has it, and stays if not.
- Sign-in returns only to `/` and `/check`. The home page passes its answer on to `/race`.
- The demo of the home page is calculated by the build. Its script has no way to ask Hevy for anything nor to store anything, and a test checks it.

### Cost on the free plan

| | Per save | Per check | Free limit |
| --- | --- | --- | --- |
| Worker requests | 1 | 1 per 100 workouts | 100,000 a day |
| Durable Object requests | 2, or 4 to replace a deleted copy | 2 or 3 per request | 100,000 a day |
| Requests to Hevy | 1, or 2 | 12 at most | 50 per Worker request |
| Rows written | about 4, plus an index | 1 or 2 | 100,000 a day |
| CPU | not measured in Cloudflare | about 2.5 ms of parsing for 10 full pages, measured in Node | 10 ms |
