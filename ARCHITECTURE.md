# Architecture & operational learnings

Design principles, system layout, and the things that were expensive to learn. If you're
about to change something here, the "Hard-won learnings" section is the part worth reading
first — several of those bugs took days to diagnose and are not obvious from the code.

---

## 1. Design posture

These principles override convenience wherever they conflict with it.

1. **Claude is the coach, not a rules engine.** Plan generation, adaptation, strategy and
   fueling live in the model reasoning over structured state. Deterministic logic
   (rollups, load calculations, red-flag thresholds) exists as *tools the model consults*,
   never as the brain. There is no periodization engine that "really" decides the plan.

2. **The store is truth; the model reasons over clean state.** A structured context store
   and plan schema keep the model grounded. It reasons over persisted, normalized data and
   rolled-up summaries — never raw dumps re-fetched each turn. Full multi-year history is
   stored, but the coach sees weekly/monthly rollups plus recent detail. This is what keeps
   even the expensive model calls affordable.

3. **Nothing side-effectful happens without approval.** *(Hard rule.)* Every Google
   Calendar write, every Garmin workout push, and every revision to an already-rendered
   plan session is **proposed** and executed **only on explicit approval**. Enforced by the
   `proposal` table: `approve()` is idempotent (409 on double-apply) and atomic (CAS
   claim), and writes the store *and* the calendar/watch together.

4. **Degrade loudly, never silently.** When a data source is stale or broken, the coach
   says so and adjusts its posture — it never makes confident decisions on stale data
   without flagging it. A generation step that produces an empty plan raises rather than
   shipping an empty proposal.

5. **Single user, hard gate.** *(Hard rule.)* Exactly one person gets in; everyone else
   bounces. Web is Google OAuth against a one-email allowlist (`ALLOWED_GOOGLE_EMAIL`);
   Telegram is locked to one chat and silently ignores every other sender. That chat comes
   from `TELEGRAM_CHAT_ID` if set — which always wins — or from a pairing code issued by
   the (already authenticated) web app. **Unbound means nobody, never everybody:** with
   neither, the gate rejects every sender. See `telegram_link.py`, which documents the
   design and the residual risk. There is no accounts system, no multi-tenancy, no sharing. **This is why
   self-hosting works so well: one deployment per person, complete data isolation by
   construction.**

6. **The coach is medically conservative.** *(Hard rule.)* It flags marker trends and says
   "worth discussing with a doctor". It never diagnoses and never prescribes dosages.

7. **Store UTC, render local.** The scheduler fires on the athlete's *local* clock. The
   timezone is set conversationally ("I'm in London") and follows them when they travel —
   never hardcode an offset. Any clock time shown to the athlete or handed to a prompt goes
   through `fmt_local`.

---

## 2. Layout

### Backend (`backend/app/`)

| Path | Role |
|---|---|
| `main.py` | App, routers, SPA serving, production boot guard |
| `config.py` | `Settings`, `DEFAULT_MODELS`, `model_for(task)` |
| `models.py` | Every SQLAlchemy model |
| `auth.py` | Google OAuth allowlist, `current_user`, dev bypass |
| `telegram.py` | Webhook, inline cards, Markdown→HTML rendering |
| `llm.py` | `call_tool` (forced tool use + streaming + salvage), `call_text` |
| `monitor.py` | Cooldown-throttled alerting; silence means healthy |
| `garmin/` | `client`, `sync`, `oauth2` (diauth refresh), `workouts`, `streams`, `weather`, diagnostics |
| `context/` | `store`, `extract` (conversational capture), `pdf`, `bloods` |
| `plan/` | `generate` (macro + sessions), `store` (apply/link/read), `proposals` (create/approve/reject), `summary` |
| `coach/` | `doctrine` ← **the coaching brain**, `signals`, `completion`, `postrun`, `redflag`, `weekly`, `brief`, `debrief`, `schedule`, `chat`, `adapt` |
| `calendar/` | `oauth`, `client`, `sync` (reconcile), `routes` |

**To tune the coach, edit `coach/doctrine.py` (shared) or `coach/formats/` (per race
type).** Every LLM system prompt composes from `full_doctrine(db)` (heavy surfaces) or
`compact_doctrine(db)` (frequent, cheap surfaces), so the coaching knowledge lives in one
place instead of drifting across prompts.

The coaching brain is split deliberately. `doctrine.py` holds the **shared endurance
core** — the aerobic engine, the ~10%/week ramp, decoupling as the durability KPI, gut
training, the medical line. That is the same for a first marathon and a 24-hour backyard,
and it is the part that has been tuned against real data. `coach/formats/` holds the ~30%
that genuinely differs: what the race demands, how it is executed, and the handful of
training sessions the format requires. `Goal.format` selects one.

The goal row also carries an optional `date_window_start` for a race whose date is still
open. `race_date` stays the planning anchor (the latest candidate), so every countdown
works unchanged. The athlete block adds the window, the **fork** (`DECISION_LEAD_DAYS`
before the earliest date, after which it can't be prepared for), and a warning for any
secondary race that lands inside the window. Each secondary race's own `note` is
rendered with it.

Why layered rather than one doctrine per format: writing four standalone doctrines is how
you get four mediocre coaches, because the shared reasoning gets re-derived badly and
drifts apart. Formats are a **fixed registry, not free text** — a rule that must hold on
every session shouldn't depend on a model inventing the doctrine at onboarding, the same
reasoning that keeps the model tier in `config.py`. An unknown format resolves to
`generic`, which coaches general endurance and asks what the race is.

### Frontend (`frontend/src/`)

`App.tsx` holds the `#hash` views and an error boundary per view: `Home`, `Plan`, `Trends`,
`Context` (the Notes page), `Settings` (Garmin sync, `Calendar`, `Backup`) and `Setup`, which
keeps a tab until every step is done; `api.ts` for typed fetch. Each tab has a one-colour line
icon in `ICONS` (`App.tsx`), so **a new view needs an entry there** or its tab shows a blank
icon. Charts are hand-rolled inline SVG (`BarChart.tsx`, `Trends.tsx`) — no chart library.
Styles are one hand-written `index.css`; the font is Public Sans (`fonts/`, OFL).

`Home` reads one rollup, `GET /api/dashboard` (`app/dashboard.py`), built only from the
active goal and plan, so it fits any format. The placeholder goal counts as no race. Its
warning readings stay separate rather than being combined into a readiness score, and heat
acclimation carries no verdict because the goal doesn't record the race's climate. `tsconfig` targets ES2020, so no `Array.at()`.

Home, top to bottom: a race banner (countdown, and a phase track to race day with the
current phase filling and a dot for today), today's session and the next one, this week as
a seven-day strip (tap a day for its sessions; a filled dot is a run done, a ring a run to
come), then long runs against race distance, weekly km, the last run and the warning
readings. Plan marks each session by type (`t-<type>` class) so long runs and hard days
stand out in a long list.

The layout is phone-first. Below 40rem the tabs move to a bottom bar (six fit while Setup is
unfinished), and every view must fit a 320px screen, also at double text size. See §4, "A
page as wide as its longest label". Colour roles are in the comment at the top of
`index.css`: teal is running, coral is the race and nothing else, yellow marks "now".

It installs as a phone app (PWA). `frontend/public/` holds the manifest, the icons (drawn by
`frontend/scripts/make_icons.py` from the dark theme's colours) and `sw.js`. Pages and `/api`
reads go network-first, with the last good copy kept for offline. `/auth/*` is never cached,
and signing out clears the cache. On a phone, open the app's URL and use the browser's "Add to
Home Screen" (iPhone: Safari's Share button; Android: Chrome's menu, "Install app").

### Model tiering

Tasks map to models in `config.DEFAULT_MODELS`, overridable at runtime via a
`MODEL_MAP_JSON` environment variable with no code change.

- **Opus tier** — heavy, infrequent, high-stakes: macro plan generation, weekly review,
  coaching chat. This is where coaching quality lives.
- **Sonnet tier** — frequent and lighter: morning brief, check-in parsing, context
  extraction, post-run reads, PDF parsing, red-flag checks.

A test asserts the tiering so a heavy surface can't silently drop to the cheap tier.

> **Set the model default in `config.py`, not in a host environment variable.** The
> weekly review runs on the *cron* service, not the web service, so an env-var override
> has to be set on multiple services by hand — and a missed one leaves that surface a
> model generation behind, silently. A code default applies everywhere at once and is
> reviewable in a diff. `MODEL_MAP_JSON` stays as the escape hatch for experiments and
> for rolling back without a deploy.

---

## 3. Deployment

`render.neon.yaml` declares a web service plus three crons:

| Service | Schedule | Job |
|---|---|---|
| web | always on | FastAPI + SPA; runs `alembic upgrade head` at boot |
| daily sync | `0 1 * * *` | Garmin incremental sync, then calendar reconcile |
| tick | `0 * * * *` | Hourly; fires the local-clock coaching beats |
| export | `0 6 1 * *` | Monthly JSON backup to Google Drive |

**Keep the tick hourly.** Coarsening it to save database compute breaks the weekly review:
with whole-hour UTC offsets, an every-2-hours cron only ever samples even (or odd) local
hours, so a 23:00 local beat is never reached.

---

## 4. Hard-won learnings

Each of these is a real incident. Don't re-break them.

### Garmin will not let you log in from a cloud host

Garmin's Cloudflare front door **blocks datacenter IP ranges outright** on its auth
endpoints. It is not a TLS-fingerprint problem, and it is not specific to one host —
CI runners are blocked identically. TLS impersonation, alternative client libraries and
headless browsers were all tested and all fail, because the verdict is rendered at the
network layer.

**What works:** only the OAuth1→2 *exchange* is blocked. The OAuth2 **refresh grant** on a
different host (`diauth.garmin.com`) is not, and it rolls forever — roughly 23-hour access
tokens with a fresh ~30-day refresh token each call. So you bootstrap once from a
residential IP (`python -m app.garmin.login`), and the deployment refreshes indefinitely
from there. If the refresh token fully lapses (an instance idle over 30 days), re-bootstrap
from home. Full investigation: [docs/garmin-connectivity-report.md](docs/garmin-connectivity-report.md).

`garth` is pinned to **0.6.3**. Version 0.7+ uses a mobile login flow that Cloudflare
blocks; 0.6.3 uses the older web SSO flow that still works. Stored tokens work on any
version.

### Never let a polled endpoint touch the database

A health-check endpoint ran `SELECT 1` on every call and was configured as the host's
health check path. The host polls it continuously, so every poll reset the database's
autosuspend timer and the compute **never** suspended — burning almost an entire monthly
free-tier budget. It was also the wrong semantic: a transient database blip would fail the
liveness probe and restart the web service.

**Rule: nothing on a timer or a poll may open a database connection.** `/healthz` is
process-only; `/healthz/db` is explicit, manual and authenticated. What matters for
scale-to-zero billing is the number of *distinct wake events*, not query volume — every
wake costs at least the full autosuspend window.

### Reconcile must treat the calendar as ground truth

The old reconcile trusted store-side `calendar_event_id` links. When a plan revision
carried an event id over to a new session, the event's content wasn't reliably rewritten,
and events whose store row lost its link became **ghosts** invisible to store-side cleanup.
The calendar drifted days behind the plan.

Now `reconcile` lists live events and treats the **calendar** as ground truth:
force-correcting a carried-over event via delete-and-reinsert when its summary or date
don't match, and sweeping every event — future *and* past, within a bounded window — that
doesn't back a currently planned session.

A related trap: **a PUT on a cancelled Google Calendar event revives it**, same id, status
flipped back to confirmed. That silently masked a tug-of-war between two competing sync
processes for weeks.

### Scheduled beats need a catch-up window

Exact-hour matching meant one skipped or delayed tick silently lost that day's beat
forever, and cron schedules do slip. A beat now fires on the **first tick at or after** its
local slot, within a bounded catch-up window. The window deliberately never crosses
midnight, so a long outage can't deliver a "morning" brief in the evening.

### Surface what you already computed before you compute more

Two surfaces were throwing away work the system had already done.

The **debrief** asked "how did today land?" as fixed text, identical whether the day held a
long run, a gym session or nothing — while a planned-vs-actual read of every session, which
the cheap tier writes on **every sync**, reached nobody. It fed the weekly review and
answered questions in chat, and otherwise sat unread in a column. The card now opens with
the session and its read, at no extra model cost: the debrief beat syncs first, and that
sync is what writes the read.

It is keyed off the **activity** date, never the session date. A scheduled workout selected
on the watch can be run whenever it suits, and `link_results` matches by `workoutId` with no
date constraint — so a session is completed days early or days late. Keying off the session
date means going silent on exactly the evenings training happened, and speaking up on the
planned day when nothing did. When the two differ the card names the planned day, because
"you did Friday's run" is the useful sentence.

The **morning brief** had the mirror of that bug and it is worth naming separately, because
the same question asked from the other side got a different answer. The brief selected
today's work as `status == "planned" AND date == today` and never asked whether those
sessions already carried a result — so the morning after a session was run early, it
announced that session as today's plan, hours after the debrief had correctly acknowledged
it. **The debrief followed the run; the brief followed the calendar square.** Each of
today's sessions now carries a `status` from the shared `completion.classify` — not a local
"has a result?" test, so the brief, the calendar glyph and the web Plan panel cannot drift
apart — plus the actuals, the coach's read, and the day it was actually done when that
differs. `done`/`partial` means acknowledge, never announce.

The general shape: **when two surfaces answer the same question about the same data, fixing
one is a prompt to go and check the other.** Three of these were found by an athlete rather
than by a test, each after the previous one had been fixed in isolation — so the fourth time
the question got asked properly, as an audit of every surface that reads a session by date.

That audit found three more, and one of them corrupted data:

- **The weekly review** carried no completion state on `current_upcoming_sessions`, so it
  re-proposed completed work. Its window starts *tomorrow* — which is exactly the session a
  day-early athlete has already run when the review fires on a Sunday evening.
- **The red-flag path** had the same omission over seven days, so it could propose easing a
  session already finished.
- **`apply_sessions` guarded only TODAY.** Superseding an already-run *future* session
  strands its result on the dead row: the ✅ leaves the calendar, `link_results` will not
  re-match (the activity already has a result), and `missed.py` then reports the run as
  outstanding. The existing comment described precisely this hazard and implemented it for
  one day.

The completion half now lives in one place, `completion.status_facts`, called by the brief,
the weekly review and the red-flag path alike — so a fifth surface cannot invent a fifth
answer — and `apply_sessions` protects any date from today forward that carries a linked
result. That guard is deliberately **date-level** rather than per-session: a day whose work
is done has nothing left to re-plan, and the cost (a same-day gym session cannot be
restructured once the run is logged) is worth paying to keep a completed result attached to
something.

### A new install is a different program from an established one

`peak_4wk_avg_km` crashed on any Garmin history shorter than four weeks. The 4-week loop
never runs, both values stay `None`, and `round(None)` raised a `TypeError` out of
`garmin_summary` — taking the entire weekly review with it. Completely invisible on an
account with years of data, and a hard crash on a fresh one.

It was found in the single-athlete app, by a test fixture holding one activity, which is the
only reason it was found at all. **Bugs that only a new install can hit are the ones this
repo is most exposed to and least likely to notice**, so a fixture with almost no data in it
is worth more here than upstream.

**Resolving an approval card** used to replace its text with the outcome, so approving the
Sunday review *deleted the review* — the reasoning and session list you were asked to judge,
gone at the moment you judged it. Now the buttons are stripped (an `editMessageReplyMarkup`,
which cannot touch text) and the outcome arrives as a threaded reply. Editing only the markup
is also the sole safe option: the callback payload carries the message as **plain** text, so
rebuilding it would silently drop the formatting applied on the way out.

**Before adding a model call to make a surface smarter, check what is already sitting unread
in a column.**

The same lesson resurfaced with sleep. A single ~4.5h night went unremarked because the
coach only ever saw sleep as a 14-day rolling average — while the bedtime and wake
timestamps sat in every stored wellness row. `recent_sleep_nights` now feeds the brief and
the chat with per-night bed→wake windows, which is also the honest volume signal wherever
the stage classification reads wrong (restless legs, a small child): a full night wrecked
by disturbance and a genuinely short night can produce nearly identical stage-classified
asleep-hours, and only the window tells them apart. One short night shapes the day's read;
only a pattern reshapes the plan — deliberately not wired into the red-flag path. (The
`*Local` sleep timestamps are epoch-millis already expressed in wall-clock time: format
them without timezone conversion, or a +8 server renders a 23:56 bedtime as 07:56.)

### A capture surface that costs a sentence loses to one that costs a tap

The evening debrief shipped with the subjective feel as a tap and the lifestyle log as free
text. After six weeks: the feel check-in had a row **every single day**, and the lifestyle
log had **one row total**. Alcohol, illness and sleep flags never reached the coach, and an
illness red-flag rule that needed a logged flag to corroborate could never fire.

**If one half of a merged prompt is answered daily and the other never is, the difference
is input cost, not content.** The flags are now one tap each, multi-select, and each tap
toggles so a mis-tap is undoable.

### When the data cannot distinguish two causes, ask

A planned 3-hour long run came in at 2 hours. The post-run read called it "a large
unexplained shortfall", flagged it, and the red-flag path proposed an easier week off that
reading. **The actual cause was logistical — the athlete ran out of time.**

Nothing in the data can separate "ran out of time" from "legs died". The coach was
inventing a physical cause and then adapting to it, which reads to an athlete as being
managed by something that isn't listening. Now an off-plan session triggers a plain "what
happened?", the answer is stored, and any adaptation is built on the stated cause. The
red-flag detector refuses to raise an *unexplained* off-plan session at all.

### Off-plan detection needs an absolute floor, not just a percentage

A percentage alone is too jumpy on short sessions. Easy runs routinely land 8–25% over plan
because people run a loop or a round number rather than a stopwatch. The classifier
requires **both** a percentage deviation **and** an absolute gap before it asks about a
session. Strength sessions are exempt entirely — watch timers count rest between sets, so
the delta measures nothing there.

### One tolerated error, read from the wrong exception shape, silenced a whole surface

The workout module tolerates 404/410 on delete — "already gone, fine" — by reading the
status off the exception. Two clients raise here: garth wraps a requests error in
`.error`, while the impersonated **write** path raises curl_cffi's `HTTPError`, which
carries `.response` directly. Reading only garth's shape returned `None` for every write
error, so `None not in (404, 410)` was always true and **every one of those tolerances
silently behaved as `raise`** — docstrings promising tolerance that the code never once
delivered.

The damage came from *where* that lands. The reconcile sweeps orphaned workouts **before**
it pushes anything, so a single workout deleted in Garmin Connect aborted the entire run
before one session could be updated. In the reference deployment that meant the watch
quietly carried a two-week-old plan while the app, the calendar and every approval card
looked healthy.

Three lessons, each now enforced in code:

- **Parse errors from every client you actually use.** `_status_code` reads both shapes,
  and still returns `None` when there is no HTTP response at all, so a transport error
  keeps propagating instead of being mistaken for a tolerated 404.
- **A cleanup loop must not be able to block the work it precedes.** The orphan sweep is
  per-orphan: one uncleanable workout costs its own cleanup, not everyone else's push.
- **A failure that only whispers is a failure nobody hears.** The sole signal used to be
  a parenthetical appended to an otherwise cheerful approval card. Now a failed push
  pings Telegram immediately, and an hourly watchdog catches a push that was never
  *attempted* — comparing the last push against the **plan**, not the clock, so it
  self-clears on the next good push and stays quiet through a week with no changes.

### Store-side links cannot see their own ghosts

The calendar reconcile learned this first and the workout push had the same blind spot: an
event or workout whose row lost its link — or whose id was never committed because a
reconcile died mid-run — is **invisible**. It can never be cleaned up, and the next push
adds a duplicate beside it.

Both are now authoritative over the live remote: enumerate what the provider actually
holds, adopt the live ids where the stored ones disagree, and sweep anything that no longer
backs a desired session. Bounded and defensive — past dates untouched (the provider links a
recorded activity to its scheduled workout), only workouts this app created are ever
deleted, one unsweepable ghost cannot block the rest, and a failed listing degrades to the
old store-side behaviour rather than costing the athlete their plan. The sweep looks *past*
the end of the current plan, because a ghost left by a longer previous plan sits beyond the
last desired session.

### A benchmark is only as good as what it measures

`peak_4wk_avg_km` is read as "volume this athlete has already absorbed", and the coach
leans on it when deciding how hard to ramp. It counted **race** efforts as training
volume: in the reference deployment the peak read 84 km/wk from a window ending in a 170 km
race week, against a true training peak of 72 — and the coach cited the inflated figure
while justifying a ramp past its own 10%/week ceiling. The athlete caught it, not the
system.

Races are now excluded from the peak, recognised from a `race`-type session or from
Garmin's own `eventType` tag — **tag your pre-adoption races as "Race" in Garmin Connect**
and they stop inflating your ceiling. There is deliberately no hard-coded race list in
this source. Race weeks stay *in* the weekly history, flagged `includes_race`: they are
true history and hiding them would be a different kind of lie. `recent_4wk_avg_km` still
counts everything, because "what have you done lately" is a question where a race really is
load.

**When a number is used as a benchmark, check what it measures before trusting a decision
that leans on it.** This one was wrong from the first import and nothing could have noticed,
because it was never obviously absurd.

### Alert cards must dedupe on the cause, not on pending-ness

One cut-short long run produced **five** red-flag proposals over three days, because the
detector kept the run visible for two days while the proposer only declined to stack when
another card was still *pending*. Cards the athlete is meant to read stop being read — and
the approval gate is the one mechanism everything else depends on. Flags now carry a stable
key per cause, and any card raised in the last week (approved, rejected *or* superseded —
all mean "they have seen it") covers its keys.

### Only the web service runs migrations

`alembic upgrade head` is in the web service's start command; the crons just run jobs. So
between a push and the web service finishing its boot, a cron can wake on new code against
the old schema and crash. Push a migration just after the top of the hour, or apply it to
the database first. Migrations here are additive and nullable, so pre-applying is safe in
both directions.

### Environment variables marked `sync: false` are never set by a blueprint sync

Every new service needs its secrets entered by hand, and **nothing warns you until that
service next runs.** A monthly cron hides the mistake for a month — which is exactly what
happened: the backup cron had never once succeeded, and nobody noticed until someone
checked Drive and found a single file from deploy day.

**Corollary: only a real run proves a fix here.** A "run it now" button in the web app
executes on the *web* service with its own working credentials, so it succeeds regardless
and proves nothing about the cron.

### LLM calls must stream, and tool output must be salvaged

A non-streaming, plan-sized call had minutes of time-to-first-byte and idle middleboxes
killed the connection. All calls stream internally. Separately, the model occasionally
crams an entire parameter set as XML-ish text into the first string field — a salvage
routine reconstructs and type-coerces those fields, and refuses on truncated JSON. Plan
generation retries once and then **raises** rather than shipping an empty proposal.

### Both ends of a pushed watch workout need a target-free step

A heart-rate or pace target is wrong at both ends of a session for one underlying reason:
**HR lags effort.** At the start, a Z2 target arms at second one and alerts about ten
seconds in — nobody is in Z2 ten seconds into a run. At the end, coming off threshold work,
HR takes minutes to fall through a cooldown ceiling, so the watch alerts the athlete *for
recovering correctly*. A gentler target fixes neither end, because HR starts below Z1 too.

The fix sends a prescribed warmup or cooldown as one untargeted step, and carves a plain
run's opening minutes **out of** its main step. Nothing is ever added on top — otherwise
every session runs long by design, and invisible extra volume never trips the
off-plan check. This lives in the payload builder rather than in a prompt, deliberately: a
rule that must hold on every single session shouldn't depend on a model remembering it.

> Full reference — API surface, session→workout mapping, lifecycle rules and accepted
> risks: [docs/garmin-workout-push.md](docs/garmin-workout-push.md).

### Watch delivery only happens on a scheduling event

Only *scheduling* events trigger delivery to the watch, so the workout reconcile refreshes
the schedule (delete and recreate on the same date) after every content update. Scheduled
workouts appear in the watch's **Training Calendar**, not under Workouts, and delivery needs
a phone-app sync. The legacy device-message queue is a dead end for modern watches.

### Your local database is a stale mirror, not truth

Do not point a local server at real syncs, or production and local diverge. A forgotten
local scheduled task once ran a sync against a weeks-old local database every morning —
and because the calendar token resolves from the *database*, it rewrote the production
calendar daily from a stale plan. There is now a hard guard: the post-sync calendar
reconcile no-ops unless the app is running in production.

### An LLM output that replaces a set must not be able to delete by omission

Approving a sessions proposal supersedes the stored plan across the whole date span of
its payload. That is right for a full generation, which uses it to clear stale sessions.
It is a trap for the Edit redraft (`revise.revise_proposal`). In the reference
deployment a 31-session weekly review, edited twice, came back from the second edit as
only the 2 sessions whose wording changed. Approving it deleted the other 29, including
the block the card's own text said it had added. Nothing alerted, because nothing
failed. The coaching-chat tool had always said "emit the COMPLETE set"; the redraft
prompt never did.

The fix works on both levels. The prompt now states that its output replaces the
proposal and that removing a session means a rest day, not leaving it out. Behind the
prompt, `revise.carry_through` restores any original date the redraft doesn't cover.
**A prompt is a request; a structural guard is a guarantee.** Wherever a model's output
replaces a collection, guard against omission in code.

### A field that is stored and shown is not a field the coach reads

`SecondaryRace.note` was captured, stored and rendered on the web plan page, but the
doctrine never put it in a prompt. So everything an athlete wrote about a B-race (how
much they care about it, travel around it, whether it is a tune-up) was invisible to the
coach planning around it. It reaches the athlete block now. When adding a field, check
that it reaches the prompt as well as the page.

### The "shared" core was ultra-shaped in its first line

The shared training block opened with "time-on-feet is the currency … distance and pace
are outputs". That line is right for every ultra and wrong for a time-goal marathon, which
then got the marathon format block, built around goal pace, straight after it. The compact
doctrine and the weekly-review prompt repeated the same ultra framing. The reference
deployment's first switch to a time-goal marathon exposed it.

The currency line is now supplied per format: `Format.engine` and `Format.compact_training`,
with `None` keeping the endurance default. The marathon format also tells the coach to read
the target against current fitness and say plainly when it isn't supported. **When adding a
format, grep every prompt for the vocabulary of the formats that already exist, not just the
format module.**

### A partial week read as a finished one

The coach gets weekly running km. The current week sat in that list looking like any other
week, so in the reference deployment a plan draft read the 3 days run so far as a finished
week. It then planned a full weekend on top: that week came out far bigger than intended,
and the following week dropped. `garmin_summary` now flags the current week `in_progress`
and adds a `this_week_so_far` block whose note says sessions planned this week ADD to it.
Both plan prompts point at it. The same draft was also blind to ten days of 10-20 km hikes,
because every total counted running only. Walks and hikes now appear per week
(`weekly_walking_hiking`, `ON_FOOT_TYPES`), with a basis note: time on feet that softens
detraining, never counted as running km. **Any rolled-up number the coach reads must say
what it leaves out.**

### Off-season is a state, not an absence

Between a goal race and the next goal, every proactive message is noise: there's no plan
to brief on or review. `/pause` and `/resume` (Telegram) flip `coach/pause.py`'s flag, an
internal preference, so it needs no migration and a chat capture can't flip it. While
paused, the tick fires no beats and post-sync coaching returns early. Sync, reconcile,
watchdogs and backups keep running, and anything the athlete asks for still works. Keep the
goal row active while paused: with no active goal, the doctrine has nothing to coach toward.
Separately, `DAILY_BEATS_ENABLED=false` drops the daily brief and debrief and keeps the Sunday
review. The reference deployment found the daily pair added little once the athlete knew
the plan.

### A page as wide as its longest label

In the reference deployment Home was 285px wider than a phone, and every card's right edge
was cut off. The cause was CSS defaults, not a fixed width: grid and flex children default
to `min-width: auto`, so a child can't shrink below its content. The race header's phase
labels were `nowrap`, and that set the whole page's width. Two rules now:
- A grid or flex child that holds long text which can't break gets `min-width: 0`
  (`.race-head` uses `minmax(0, 1fr)` and `.race-head > * { min-width: 0 }`).
- Big numbers get `overflow-wrap: normal`, never `nowrap`, so they break at the space before
  their unit and never inside the digits. With Public Sans, `nowrap` pushed "50 bpm" past a
  320px screen at double text size.
Check a new view at 320px wide and with the root font at 32px. Desktop widths hide both
failures.

---

## 5. Deliberately out of scope

The coach may *mention* these, but the app does not build systems for them:

- Structured strength and mobility programming
- Gear and shoe-rotation tracking
- Heat/altitude acclimatization *protocols*
- A formal HRV-guided daily readiness *scoring system*
- Two-way calendar sync (the calendar is an output; changes go through chat)
- Multi-user accounts or sharing
- Automatic timezone/location detection (set conversationally instead)
- Multiple simultaneous primary goals

## 6. Conventions

- Metric units throughout. English by default; the coach mirrors the athlete's language.
- Proposal kinds: `onboarding_draft`, `macro_plan`, `sessions`. Statuses: `pending`,
  `approved`, `rejected`, `superseded`.
- Jobs: `python -m app.jobs <job>` — `daily_sync`, `full_import`, `tick`, `morning_brief`,
  `daily_debrief`, `weekly_review`, `monthly_export`, and the various backfills.
- Secrets live in `backend/.env` (gitignored). `.env.example` at the repo root lists every
  key with no values.
- Tests must anchor dates to a *relative* today wherever the code windows on it. A test
  pinned to a literal date goes red the day it ages out of the window.
