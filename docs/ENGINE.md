# Engine rules

## From the rulebook

Order, distances, repetitions, weights and target heights: HYROX Singles Rulebook, season 26/27. Sled weights include the sled. Farmers carry weights are per hand.

## Our design choices

These are product decisions, not sports science.

- **Half and Quarter** are practice formats. Work scales to 50% and 25%. Weight does not.
- **Substitutes** have their own targets, marked `independent`, unless the implement and unit match the race. They are editable starting points.
- **Treadmill sled mode** replaces the push only. Its level is stored as a level, never as a weight.
- **Alternatives** are offered only when they make the whole plan ready. Less volume or more time does not fix a station that has no option.
- **No safe option** is a valid answer. With no equipment at all, the pull and the carry stay open.
- **Time estimate:** 5:30/km, 20 s per transition and a fixed figure per station. The athlete can give another pace, from 2:00 to 15:00 per km. It changes the estimate, whether it fits and the ways out, and nothing else of the plan. In a routine it is the time that each run asks for. It never changes the athlete's goal.
- **Double tap:** two taps within 0.8 s count as one, whatever the first one did: start, next, resume or undo.
- **Nothing takes zero seconds.** A segment of less than a second cannot be completed, and a time cannot be corrected to zero.
- **Work by time** is the time that the station took, not its target. If part of it was a rest, the athlete can type fewer seconds, never more.
- **A load that was cleared** stays empty. The one of the plan does not come back.
- **A routine** alternates a run and its station. Each exercise has its target in its own columns: distance and time for runs, SkiErg and RowErg (the pace and the estimate of the plan), metres for short distances, and repetitions. A note says the same and what it replaces. An exercise that Hevy does not have, or that it would show in kilometres, is an exercise of the athlete's own, created once (`src/core/own.ts`). A station without an exercise is named before saving, and then the title and the notes say that the routine is incomplete.
- **Practice rounds:** three.
- **A station without an option** is not work. In the race it has one tap to go on, its time is added to the pauses, and the session is partial.
- **A time corrected by hand** says so in the result, in Hevy and in every comparison that uses it.
- **Exercise names.** Only the same exercise by name is chosen for the athlete. Without one, the station goes in the description, or under the exercise the athlete picks, and the description says what was really done.

## Timing

Run, Roxzone In, station, Roxzone Out, repeated, ending at station 8. 31 segments.

The clock stores timestamps only and recomputes everything from them. Cumulative times are rounded to whole seconds, so splits always add up to the total. The pause is what is left between the rounded total and the rounded active time. It is never rounded on its own, because that could add a second.

A session that ends early keeps the real moment of its end. The segment that was left is not work: it is not in the active time, and it is in the elapsed time.

## Net block

Stations 1 to 7: Roxzone In + station + Roxzone Out + next run. Station 8: Roxzone In + wall balls. Run 1 stands alone. Together they equal active time.

Delta is current minus previous. Negative is faster.

Two blocks are comparable only with the same division, format, run surface, exercise, work, load, level and machine, and only when what makes the work hard is known. Two blanks are not two equal values. Work by time is the real seconds, so 60 s and 90 s of rowing are different work and are not compared. Sessions saved before this rule can say more seconds of work than the station took: they are not compared either.

| The exercise depends on | It needs |
| --- | --- |
| A resistance level | Level and machine |
| A weight | Weight |
| A leg press, a cable stack, a sled on a floor | Weight, and a name for the machine or floor |
| A band | A name for the band. Its tension cannot be measured |
| Bodyweight, SkiErg, RowErg, air bike | Nothing else |

A session without that data is saved as usual. Its block is marked `missing_data` from the first day, says what is missing, and stays out of medians, advice and totals.

If an earlier station changed, the result says so. If neither session did that station, nothing changed. If its data is missing, the result says that it is unknown.

Each session counts once, by its id. The median needs three different ones. Workouts edited in Hevy are not history (see MARKER.md).

A session with nothing to compare it with is a baseline. It shows the times of each block and no cause.

The biggest loss names the component that added the most seconds. That is arithmetic, not a cause.

## Starting load

From the last eight weeks of the same Hevy exercise, normal sets only. The latest set of 12 or more reps is used as it is. Otherwise, the latest set of 6 to 11 reps at 60%, rounded down to 2.5 kg. Otherwise, "Start light". Within one workout, the lighter set is used.
