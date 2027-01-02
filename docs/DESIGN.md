# Design

How Roxcost looks and why. It applies to every page, the ones that exist and the ones to come.

- Code: [`src/web/app.css`](../src/web/app.css) (tokens and components) and [`src/web/parts.ts`](../src/web/parts.ts) (pieces drawn from engine results).
- Every component in every state: run `npm run build` and open `dist/design-sample.html`. It is not deployed.
- What a browser can measure is checked by the `design:` flows of `npm run test:browser`.

## Principles

1. **The cost is the idea.** A station charges the run that follows. Show both together, and the net result largest.
2. **What to do now.** Each screen has one next thing, and it is obvious without reading. Everything else steps back.
3. **Made for tired hands.** One thumb, sweat, a phone at arm's length. Large targets, few words, high contrast.
4. **Never more certain than the engine.** "We do not know" has a look of its own. It never resembles success or refusal.

The references are a box whiteboard, a race bib, a competition clock, floor tape and lane marks. Use how they work, not how they look worn.

## Brand

- The name is **Roxcost**, with one capital. The tagline is exactly: *Train all eight stations with the gear you have. See what each one costs your next run.*
- The tagline goes on the home page, whole, next to what works today. It is not a heading for other screens and it is not shortened.
- The story is one line: *Built by a sledless athlete.*
- There is no logo. The name in the display type is the mark. On the home page it sits on the bib, and elsewhere in the header.
- Inside, everything is still called no-sled: repository, Worker and address. The Hevy app is called Roxcost since 2 January 2027. Workouts saved in Hevy are still titled "No Sled", because the engine uses that title to recognise them. Where somebody will meet that name, the page says so.
- Every page carries the line about Hevy and HYROX in the footer. Their logos, colours and words are not ours to use.

## Colour

| Token | Value | Use | Never |
| --- | --- | --- | --- |
| `--box` | `#0c0d0c` | Every background | |
| `--mat` | `#191b19` | Fields and raw text | To frame content as a card |
| `--bone` | `#f2eee3` | Text. Filled: done | |
| `--dim` | `#b9b8ae` | Secondary text | For what somebody needs to decide |
| `--volt` | `#c9ff1f` | The accent: what to do now, and what it cost | Success, decoration, links, large areas |
| `--amber` | `#ffb224` | We do not know yet, or something needs you | Decoration |
| `--red` | `#ff6a55` | Refused, failed, or destructive | A slower time. That is a result, not an error |
| `--edge` | `#868b85` | Edges of controls | |
| `--line` | `#3d413d` | Divisions | As the only edge of a control |

There is no green. Next to the accent it would look like a second one, so what is done is bone with a ✓, like chalk on a board. No state depends on colour alone: each one has its sign, ✓ ? ! or ✕.

**One filled accent at a time.** In a list of steps only the main action of the current step is filled. The rest have an outline.

## Type

System fonts only. The pages allow nothing from outside and there is no font file, so the display face changes with the device: Avenir Next Condensed on Apple, Bahnschrift on Windows, Roboto Condensed on Android. A layout has to hold with any of them.

| Use | Size | Face |
| --- | --- | --- |
| Bib | 23% of the width | Display 700 |
| Net result | 64 px | Text 700 |
| Race clock | 32% of the width | Text 700 |
| Page title | 44 px | Display 700 |
| Section, tagline | 28 px (25 in steps) | Display 600 to 700 |
| Buttons, values in fields | 19 px | Text 600 to 700 |
| Body | 17 px | Text 400 |
| Labels | 16 px | Text 400 |
| Smallest | 15 px | Text 400 |

Sentence case everywhere. No capitals for emphasis, no letter-spacing on labels.

**Figures.** Anything that is measured or changes uses `.num`, `.clock` or a field: all digits have the same width, so nothing moves while it counts. Times are `1:18`, or `8s` for a difference. The sign goes in words, "faster" or "slower", never only as + or −. The sum of a cost block uses them, with the words under it.

## Space, edges and shape

- Spacing: 4, 8, 12, 16, 24 and 40 px (`--s1` to `--s6`). Page margin 16. Widest content 640.
- Radius 4 px for what can be touched. Everything else is square, like tape.
- Edges of controls 2 px. Divisions 1 px. No shadows.
- Sections are separated by a line, not boxed.

## Controls

- Main action at least 60 px high, fields 56, anything else 48.
- The main action of a long screen goes in `.actionbar`, under the thumb. If it needs a confirmation, the tick goes in the bar too, so that the bar never covers it.
- **Disabled, or working:** dashed edge, no fill. The text next to it says what is happening.
- **Focus:** 3 px accent outline, 3 px away. Never removed, and never behind a bar.
- **Danger:** red outline, never filled, and never next to the main action without a gap.

## Components

| Component | Class | Notes |
| --- | --- | --- |
| Buttons | `button`, `.button`, `.quiet`, `.danger` | The plain one is the main action |
| Fields | `label` around `input` or `select`, `.two`, `.four` | The label is always visible |
| Tick, one of several | `.check`, `.choice` | |
| Steps | `.steps` > `.step`, `.n`, `.now`, `.state` | The code only sets `.pass` or `.fail`. The current one is worked out in the CSS |
| All the steps in sight | `.strip` | Jumps to each step |
| Save | `.save` | Hazard tape while it is on its way or has no answer |
| Notices | `.notice`, `.warn`, `.error` | The plain one is a success |
| Report to copy | `.report` | |
| Action bar | `.actionbar` | Last in its form or page |
| Stations | `lane()`, `lanes()` | `todo`, `now`, `done` |
| Cost | `costBlock()` | From engine results only |
| One session on its own | `.parts` inside `.stop` | Station, Roxzone and next run. From `baseline()` |
| Example | `.example` | Made-up times among real ones |
| Race clock | `.clock` | The largest thing on its screen |
| Station of a plan | `.stop` inside `.lanes` | A lane, what it is next to the race, and its controls folded |
| Race | `.race`, `.seg`, `.pads`, `.next` | One button fills the thumb area. As a picture, `p.next` is only an outline, so it does not look like a button |
| Lane that opens | `summary.lane` | Its name is underlined |
| Pages of the product | `.head nav` | The current one is underlined |
| Demo | `.demo` | Four steps in one place. Its buttons are above the step, so they never move |
| Bib, header, footer | `.bib`, `.head`, `.foot` | |

**Numbers.** Stations have two digits, 01 to 08. Steps have one. They are never mixed.

**Cost.** The sum is written first: "−8s station + 15s next run = +7s net". Under it, one piece of tape is one second and the line is the earlier session. Every tape starts at the line and none crosses it: what is faster is hollow, to the left, and what is slower is filled in bone, to the right. Only a net loss has the accent. Transitions that changed have their own term and their own row. If they did not, the block says so, because its total includes them. Station 8 has no next run.

**One session on its own.** It shows how long each block took and never what it cost: the word is for comparisons. No account is needed to see it.

**An example inside a screen of the athlete** goes in `.example`, with an edge all the way down and a title that says whose times they are not.

**A save** has four looks: on its way, no clear answer, saved and refused. Without a clear answer there is hazard tape, amber and a "?", and it wins over whatever the step said before.

## Icons and movement

- No icon set. Signs are text: ✓ ? ! ✕. If an action needs a picture to be understood, its words are wrong.
- Nothing moves on its own. A button drops 2 px when pressed, and jumps inside a page scroll smoothly unless the device asks for less movement.

## Accessibility

- Text 4.5:1 or more, edges of controls 3:1 or more, measured against what is behind.
- Works at 320 px without sideways scrolling, and nothing is cut.
- Results that change by themselves are in a `role="status"` region.
- Drawings are hidden from screen readers, and the same facts are in the text beside them.

The home page demo uses the same functions as the product (`src/web/views.ts`), so it cannot look better than it.

## For the next screens

1. Start from the components. If one is missing, add it to `app.css` and to `src/design/sample.html`, with all its states. No styles in a page.
2. Decide what "now" is before drawing anything. That gets the accent.
3. **Planner:** lanes 01 to 08, `.choice` for gear, one action bar.
4. **Race player:** the clock, the current lane and one button that fills the thumb area. Nothing else is accented.
5. **Results:** cost blocks in race order. The one that cost most goes first only if the order is explained. `/race` does it with two titles: "Your biggest loss" and "The other blocks, in race order".
6. Figures come from `src/core`. An example is calculated from sample sessions and says that it is an example.

## Not allowed

| What | Why |
| --- | --- |
| Cards, shadows, blurred or coloured gradients | They decorate without saying what to do |
| A second accent, or glowing neon | The accent would stop meaning "now" |
| Icon sets, stock pictures, illustrations | Anybody could have them, and they take the place of the clock |
| Green or red for faster and slower | Red means refused. Many people cannot tell them apart |
| Figures written by hand as if they were calculated | One false figure is enough to lose the athlete |
| Saying that a substitute equals the race station | The engine says it does not |
| Announcing what is not built | |
| Logos, colours or text of Hevy, HYROX or other apps | They are not ours |
