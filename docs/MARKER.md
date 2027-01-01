# Session marker, version NS1

One line at the end of `workout.description`, after a readable summary.

`[NS1|id|head|start|paused|splits|stations|edited|checksum]`

| Field | Content |
| --- | --- |
| id | 10 random characters, `a-z0-9` |
| head | Division (`WO MO WP MP`), format (`F H Q`), run surface (`T O K`) |
| start | Epoch seconds, base 36 |
| paused | Seconds, base 36 |
| splits | 31 values in base 36, separated by `.`. `-` means not completed |
| stations | Eight entries separated by `;`. `-` means not performed |
| edited | Indexes of corrected splits |
| checksum | CRC-32 of everything before it, base 36 |

A station is `code,work[,wload][,llevel][,mmachine][,rRPE]`. Work starts with `d` (metres), `n` (repetitions) or `t` (seconds). Numbers are tenths in base 36, so 12.5 m is exact even though Hevy stores whole metres.

## Reading

The marker is refused if it is missing, duplicated, damaged or from an unknown version. It is also refused if the workout disagrees with it: a different start, a different length, or a native time that matches no split. In those cases only Hevy's own data is shown.

The checksum detects accidents, not forgery. The data belongs to the athlete, who can already edit it.
