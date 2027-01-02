# Source audit

Read on 1 January 2027. The developer portal is rendered by JavaScript, so it was read in a real browser.

## Confirmed

| Topic | Finding | Source |
| --- | --- | --- |
| Deadline | 16 January 2027, 23:59 PST (17 January, 08:59 in Spain). Winners on 20 January | labs/rules |
| Entry | Live link or install, repository, three screenshots, test instructions. One main category per project | labs, developers/labs |
| Judges | They connect their own accounts | labs/rules |
| Accounts | 10 connected accounts before review. One app per developer account | labs/rules, developers |
| Sign-in | `hevy.com/oauth/authorize` with `client_id`, `redirect_uri`, `state`. Scopes are fixed in the app settings, not in the URL | authentication |
| Token | `POST hevy.com/api/token`. Valid 3,600 s. The code works once, for 10 minutes | authentication |
| Identity | The token response includes `user_id` and `username` whatever the scopes, so `read-profile` is not needed | authentication |
| Scopes | `modify-workout` includes reading workouts and history. `modify-routine` includes reading routines. `modify-exercise` includes reading exercises, and it is the one that creates them. Its real answer is reported to be the id alone, as plain text, and not the JSON with a number of the reference ([one client](https://github.com/tomtorggler/hevy-mcp-server/pull/12), [another](https://github.com/khglynn/hevy-mcp/pull/37)). The scopes of an app cannot be changed in the portal, so the owner created it again with this one on 2 January 2027 | authentication |
| Page size | Workouts and routines 10, exercise templates 100 | docs |
| Limits | 1,000 requests per 5 min per IP, 1,000 workouts per 24 h and 40 routines per 5 min per account. 429 has no body and no `Retry-After` | rate-limits |
| Number types | `reps`, `distance_meters` and `duration_seconds` are integers. `weight_kg` is a number | docs |
| RPE | Only 6, 7, 7.5, 8, 8.5, 9, 9.5, 10. 6.5 is not accepted | docs |
| Privacy | `is_private` defaults to **false** | docs |
| Notes | Exercise `notes` is deprecated in favour of `pinned_notes`. A routine is sent with `pinned_notes`, and `GET /v1/routines` is documented to return them. The notes of the routine itself are not in that answer. Read on 2 January 2027. **Not seen yet with a real account** | docs |
| Routines | Free accounts: 4, not counting routines inside programs. Error `routine-limit-exceeded`, 403 | docs |
| Race standards | Season 26/27 Singles, sections 4.1 and 8 | HYROX rulebook PDF |
| Branding | The Hevy name may describe compatibility. No Hevy logo, no suggestion of endorsement | terms, 11 |
| AI | Only in an approved feature. Name the provider and retention. No reuse by the provider | terms, 5 and 6 |
| Cross-user data | Combining users' data is forbidden, even anonymised | terms, 6(d) |
| Hosting | Workers Free: 100,000 requests a day, 10 ms CPU and 50 outgoing requests per call | Cloudflare limits |

## Contradictions and gaps

1. **Hevy Pro.** Terms, clause 4, say Pro is required to create an integration. The Labs rules say it is not required during the competition. Only creating the app will settle it.
2. **Created workout.** The reference shows an array in the response for workouts and an object for routines. The client accepts both.
3. **No idempotency key.** The server keeps its own register of writes and looks in Hevy before any retry (see SECURITY.md).
4. **Privacy cannot be read back.** `is_private` is not in the workout response, so a person has to check it in Hevy.
5. **Description length.** No limit is documented. A full session uses about 1,000 characters.
6. **Error body.** Only 400 and the routine 403 are documented for writes. 401, 429 and 5xx handling follows HTTP convention.
7. **Order of `GET /v1/workouts`.** Not documented. A search reads every page and compares with `GET /v1/workouts/count`. That the count matches the list is documented by name only, and has to be seen with a real account: if it does not, a negative search will never be conclusive, and a lost save will stay pending. Step 6 of `/check` compares them and adds `workout_count` to the report. That is information for us: a difference never fails the step nor allows a second save.
8. **Exercise names.** The catalogue is only visible after connecting. Titles in `stations.ts` are search hints. Read on 2 January 2027, see the end.
9. **Shared IP.** Hevy counts requests per IP. Workers may share outgoing addresses with other customers, so a 429 that is not ours is possible.
10. **Freeing a slot.** It is not stated whether a disconnected account still counts towards the 10.
11. **Roxzone.** The Singles rulebook does not define how to time it. Our convention is our own and is labelled that way.
12. **Which limit was reached.** A 429 does not say whether it is the 5 minute window or the 24 hour one, so the page names both.
13. **Values that come back changed.** If Hevy moves a weight by more than 5 g, a time or the length by more than a second, or changes sets on its own, every saved session would read as edited. Gate B shows it in step 5, field by field, with weights to the gram: 4 g are reported there, although the history accepts it.
14. **Empty lists.** Not documented: which `page_count` an account without workouts has. 0 and 1 are both accepted. Any other answer without its list is unreadable.
15. **Missing fields.** Not documented: whether a workout or a routine can come without its title, date or sets. Nothing is assumed: such a row is let in, and it cannot prove that a save is not there. If a real account has one, a lost save could stay pending, and never be repeated.

## Added on 1 January 2027, after the external audit

| Topic | Finding | Source |
| --- | --- | --- |
| Workout count | `GET /v1/workouts/count` returns `workout_count`. Covered by `modify-workout` | docs |
| Changes since a date | `GET /v1/workouts/events` lists updates and deletions since a date. It could shorten a search. Not used: it does not say that new workouts are included | docs |
| Limits | Fixed windows that start with the first request | rate-limits |
| Durable Objects on Workers Free | SQLite only. 100,000 requests, 5 million rows read and 100,000 rows written a day, 5 GB | Cloudflare pricing |
| Outgoing requests | 50 external per request. Cloudflare services have a separate limit of 1,000 | Cloudflare limits |
| Declaring the class | `exports` in `wrangler.jsonc`, applied by `wrangler deploy`. A version from before cannot be restored afterwards | Cloudflare docs |

## Added on 2 January 2027, from the real exercise list

Read by `/check` in gate B with a real account: 451 exercises in 5 pages. Names and types only. `test/real-catalogue.ts` has them with made-up ids.

| Result | Exercises of ours |
| --- | --- |
| Found by name, and chosen | Runs, both SkiErg, both RowErg, both air bikes, straight-arm cable pulldown, sled push, sled pull, leg press, goblet, dumbbell and bodyweight squats, cable row, dumbbell row, burpees, kettlebell swing, both farmers carries, sandbag, dumbbell walking and both on-the-spot lunges, wall balls, kettlebell thruster |
| Hevy has it with another spelling | Burpee broad jumps: "Burpee Broad Jumps", in the plural. Added to its titles |
| Not in Hevy, with near names | Treadmill sled push, banded pulldown, kettlebell row, banded row, both farmers holds, sandbag reverse lunges, kettlebell and bodyweight walking lunges, dumbbell thruster |
| Nothing near | Mountain climbers, squat thrusts |

For the last two rows nothing is chosen. The athlete can pick any exercise that can store the same unit, and then the description of the workout, or the note of the routine, says what was really done and under which name it is logged. Otherwise the station is only in the description.

Since 2 January 2027 a **routine** is stricter: see the next two sections.

## Added on 2 January 2027, from the first real routine

The owner created a Full routine with a real account and a phone, and it looked as if four stations were missing. Pictures of the whole routine and of its notes settled it: Hevy kept the 15 exercises we sent, in order, and **only the sled push was missing**.

| What was seen | Cause |
| --- | --- |
| No push, and runs 2 and 3 in a row | Hevy has no exercise called Treadmill Sled Push, so nothing is chosen. The page created the routine without it, and said so only in a closed list and in the notes, which Hevy folds after two lines |
| SkiErg, burpees and RowErg passed unnoticed | They are there. Hevy shows them in kilometres and time, as a run: 1,000 m of SkiErg is "1", and 80 m of burpees is "0.08". The columns belong to the exercise, and the API has no field for them |
| The cable row had no load | It was sent without one, and nothing said so |

Now what will not be sent is named before saving, in the title and in the first line of the notes. Each exercise has a note with its station and its target in its own unit, a missing load is said, and the routine is read back to name anything that Hevy did not keep.

## Added on 2 January 2027: the target inside each exercise

What Hevy shows depends on the **type** of the exercise, and a type cannot be changed. Read in the public API reference on that day, and **not tried with a real account**:

- `POST /v1/exercise_templates` creates an exercise of the athlete's own, with title, type, equipment and muscles. It needs the scope `modify-exercise`, which our app has since that day. If Hevy refuses, the athlete can create it by hand: the [help pages](https://help.hevyapp.com/hc/en-us/articles/35700328894103-How-to-Create-Custom-Exercises-in-Hevy) have "Weight & Distance" among the types, and the type cannot be changed later. That this type is `short_distance_weight` in the API is deduced, not seen.
- It answers 200 with `id` as a number, while the ids of the list are texts. So the id is never taken from that answer: the list is read again.
- Free accounts can have 7. Error `exceeds-custom-exercise-limit`, 403.
- It does not say that titles are unique, so not repeating one is up to us.

With the 451 exercises of the real list, this is what a Full without a sled uses:

| Block | Exercise in Hevy | Type | Columns in Hevy |
| --- | --- | --- | --- |
| Eight runs | Running | `distance_duration` | km 1, time 5:30 (the pace of the plan) |
| 1. SkiErg | Ski Erg | `distance_duration` | km 1, time 5:00 |
| 2. Treadmill sled push | **Treadmill Sled Push**, added | `short_distance_weight` | kg -, metres 50 |
| 3. Seated cable row | Seated Cable Row - V Grip (Cable) | `weight_reps` | kg of the athlete, reps 60 |
| 4. Burpee broad jumps | **Burpee Broad Jumps (metres)**, added | `short_distance_weight` | kg -, metres 80 |
| 5. RowErg | Rowing Machine | `distance_duration` | km 1, time 5:00 |
| 6. Farmers carry | Farmers Walk | `short_distance_weight` | kg 24 (one hand), metres 200 |
| 7. Sandbag lunges | Walking Lunge (Sandbag) | `short_distance_weight` | kg 20, metres 100 |
| 8. Wall balls | Wall Ball | `weight_reps` | kg 6, reps 100 |

Loads are those of Men Open. The columns are deduced from the type and from the pictures of the first routine. Hevy's own "Burpee Broad Jumps" is of distance and time, so 80 m reads "0.08 km": a routine does not use it. No type has metres without a weight, so the kg column stays empty. Metres and time together exist only in kilometres, so a short station has no time in its exercise.

Thirteen exercises can be added, `src/core/own.ts`. Every other one of the 31 has its own in Hevy, with a type that can be read.
