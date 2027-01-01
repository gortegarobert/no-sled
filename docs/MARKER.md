# Session marker, version NS2

One line at the end of `workout.description`, after a readable summary.

`[NS2|id|head|start|paused|splits|stations|edited|native|checksum]`

| Field | Content |
| --- | --- |
| id | 10 random characters, `a-z0-9`. The same through every retry |
| head | Division (`WO MO WP MP`), format (`F H Q`), run surface (`T O K`) |
| start | Epoch seconds, base 36 |
| paused | Seconds, base 36 |
| splits | 31 values in base 36, separated by `.`. `-` means not completed |
| stations | Eight entries separated by `;`. `-` means not performed |
| edited | Indexes of corrected splits |
| native | CRC-32 of the exercises saved with it, base 36. New in NS2 |
| checksum | CRC-32 of everything before it, base 36 |

A station is `code,work[,wload][,llevel][,mmachine][,rRPE]`. Work starts with `d` (metres), `n` (repetitions) or `t` (seconds). Numbers are tenths in base 36, so 12.5 m is exact even though Hevy stores whole metres. Repetitions and seconds are always whole.

A machine name has up to 24 capitals, digits and hyphens. Accents are dropped and punctuation becomes a hyphen, and the preview shows the result. A longer name, or one in another alphabet, is refused. It is never cut, because cutting made different machines equal.

## The exercise check

`native` covers the exercise ids, their order, and every set: type, weight, repetitions, distance, time and effort. Weights are rounded to 10 g. Our loads are tenths of a kilo, so a difference under 5 g is a unit conversion or a float, not an edit: 4 g more or less still reads as the same workout, and 6 g does not. Only the history has this margin. Right after saving, step 5 of `/check` compares to the gram, and reports those 4 g. Titles, notes and supersets are left out, because they do not change the work. `custom_metric` is left out because none of our exercises use it.

## Reading

The marker is refused if it is missing, damaged, from an unknown version, or if a second one starts in the same text, even a cut one. It is also refused if the workout no longer says the same: a start, an end or a length that differs by more than a second, an invalid date, or any change in the exercises. The length has its own check, because a start one second earlier and an end one second later are two seconds more. Then only Hevy's own data is shown, and the session is left out of every comparison.

A new title, a note in the description or a renamed exercise changes nothing.

## NS1

The first version had no `native` field. Its check was only that every native time appeared somewhere among the splits, so a changed distance, weight or effort went unnoticed. An NS1 marker can still be read, as `unproven`: it can be shown, and it is never used as a reference. No real workout was saved with it.

The checks detect edits and accidents, not forgery. The data belongs to the athlete, who can already change it.
