# Engine rules

## From the rulebook

Order, distances, repetitions, weights and target heights: HYROX Singles Rulebook, season 26/27. Sled weights include the sled. Farmers carry weights are per hand.

## Our design choices

These are product decisions, not sports science.

- **Half and Quarter** are practice formats. Work scales to 50% and 25%. Weight does not.
- **Substitutes** have their own targets, marked `independent`, unless the implement and unit match the race. They are editable starting points.
- **Treadmill sled mode** replaces the push only. Its level is stored as a level, never as a weight.
- **No safe option** is a valid answer. With no equipment at all, the pull and the carry stay open.
- **Time estimate:** 5:30/km, 20 s per transition and a fixed figure per station. It never changes the athlete's goal.
- **Double tap:** two taps within 0.8 s count as one.
- **Practice rounds:** three.

## Timing

Run, Roxzone In, station, Roxzone Out, repeated, ending at station 8. 31 segments.

The clock stores timestamps only and recomputes everything from them. Cumulative times are rounded to whole seconds, so splits always add up to the total.

## Net block

Stations 1 to 7: Roxzone In + station + Roxzone Out + next run. Station 8: Roxzone In + wall balls. Run 1 stands alone. Together they equal active time.

Delta is current minus previous. Negative is faster.

Two blocks are comparable only with the same division, format, run surface, exercise, work, load, level and machine. A level without a named machine is not comparable. If an earlier station changed, the result says so.

The biggest loss names the component that added the most seconds. That is arithmetic, not a cause.

## Starting load

From the last eight weeks of the same Hevy exercise, normal sets only. The latest set of 12 or more reps is used as it is. Otherwise, the latest set of 6 to 11 reps at 60%, rounded down to 2.5 kg. Otherwise, "Start light". Within one workout, the lighter set is used.
