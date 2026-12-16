import { readCappedBody } from './http-body.ts'
import { readIconDeclaration } from './icon-declaration.ts'
import { compareStrings } from './identity.ts'
import { escapeCell, lockNpmNames } from './emit.ts'
import { classifyDeparture, departedNames, departureRejection, summarizeDepartures, type DepartureAnswer, type DepartureOutcome, type DepartureSummary } from './departures.ts'
import { deprecationMessageOf } from './gate.ts'
import { allocateProbeBudgets, atRiskNameCount, atRiskOwners, countedWholeInsideWindow, cursorFor, earnsPin, isMaintainerName, isPinnableKeyword, judgedPins, MAX_PINNED_PER_KEYWORD, probeOrder, seedableNames, type AxisOutcome, type HarvestedName, type PinObservation, type PinPass, type PublisherState } from './publisher-state.ts'
import { FEED_MAX_CONFIRMATIONS, FEED_MAX_DISAGREEMENTS, FEED_VERIFY_OWNERS, isDeprecated, NO_FEED, planConfirmations, planFeedVerification, type FeedCoverage, type FeedInput } from './feed-state.ts'
import type { Candidate, Compatibility, Rejection } from './types.ts'

/**
 * The keywords a plugin author declares. Ecosystem-neutral by design: an
 * author declares "I am a dsh plugin" (or "I integrate with
 * deepseek-harness"), not membership of this shop. The first entry is the
 * primary keyword; the rest widen the net for authors who tag their package
 * by the harness it plugs into rather than the plugin ecosystem's own tag.
 */
export const HARVEST_KEYWORDS: readonly string[] = ['dsh-plugin', 'deepseek-harness']

const REGISTRY = 'https://registry.npmjs.org'
const PAGE_SIZE = 250

/**
 * The largest `from` the npm search API honors. A `from` past it silently
 * returns page 0 rather than an error — measured 2026-09-03:
 * `keywords:deepseek-harness&size=250&from=5000` returned the 95-name tail of
 * a 5,095-name result set, and `from=5001` returned the same 250 objects as
 * `from=0`. `size` is capped at 250 (a `size=1000` request returned 250), so
 * the window cannot be widened from the caller's side either.
 */
export const MAX_SEARCH_FROM = 5000

/**
 * How many names ONE search query can enumerate: the last reachable page plus
 * its size. Past it the registry has no way to serve the tail, so the harvest
 * must partition the query rather than page into the wrap. Harvesting a subset
 * would be indistinguishable from an ecosystem that shrank.
 */
export const SEARCH_WINDOW = MAX_SEARCH_FROM + PAGE_SIZE

/**
 * The longest `text=` value the npm search API accepts. Measured live
 * 2026-12-16: a 69-character publisher query answers 400 with
 * `{"error":"The 'text' parameter must be between 2 and 64 characters",
 * "code":"ERR_TEXT_LENGTH"}`. A publisher cell whose rendered query is longer
 * can never be probed, so `selectPublisherCells` skips it and records it in
 * `PublisherAxisReport.overLimit` instead of letting one long username stop
 * the whole harvest.
 */
export const MAX_SEARCH_TEXT_LENGTH = 64

/**
 * A per-keyword allowance for count and paging noise, whether or not the
 * keyword fits one search window. Larger gaps need the tail coverage checks.
 *
 * The coverage check below already absorbs churn two ways — `Math.min` of the
 * totals probed before and after, and one full re-page — and neither can close
 * the case this bound exists for: npm answering a `total` it cannot serve. On
 * 2026-09-04 `main`'s daily build died on `enumerated 3746 of 3747`, one name,
 * with both probes answering 3747 and the second pass finding the same 3746.
 * This module's own comment names the mechanism ("Same for a `total` npm
 * overstates by one"), so it is a shortfall no amount of re-reading closes. The
 * scheduled run that hour had passed and the push run failed, which makes it a
 * coin flip per run, and a lost flip freezes the shelf for the day.
 *
 * Why 3, and not a rounder number: two magnitudes for a REAL gap are recorded
 * in this file. A partition gap is "hundreds of names", and PARTITION_KEYWORDS
 * was measured FIFTEEN names short the day after it was documented as
 * complete. A bound at or above 15 would have absorbed that one silently. 3
 * covers what it is for — an overstated total, a page serving 249 objects of
 * 250 — and stops well short of anything this repo has seen go genuinely
 * wrong.
 *
 * A tolerated shortfall is never silent: {@link searchByKeywords} reports it to
 * its caller, because nothing here can name the missing package — that is the
 * whole difficulty — so the count is the honest thing to publish.
 */
export const MAX_SEARCH_SHORTFALL = 3

/**
 * The floor on coverage beyond one full search window. The reported tail is
 * `total - `{@link SEARCH_WINDOW}; `total` can overstate the count here too,
 * so {@link MAX_SEARCH_SHORTFALL} applies before this rate is tested.
 * Recovery includes both the refinement cells and names a changed ranking
 * moves into the window during the retry.
 *
 * This is the half {@link MAX_SEARCH_SHORTFALL} could not carry. That bound is
 * for npm answering a total it cannot serve — 1 to 3 names, no growth, and a
 * re-page may close it. Unreachability is a different animal: a tail of
 * `total - `{@link SEARCH_WINDOW} that grows with the keyword and that no
 * amount of re-reading closes. {@link PARTITION_KEYWORDS} measures and keeps
 * that figure; it is not restated here, because three copies of it had already
 * drifted apart on one date. Sizing one constant for both means either a red
 * build every time a keyword crosses the window, or a bound far above the
 * FIFTEEN names a real partition gap measured — which that constant's own
 * comment refuses, correctly.
 *
 * A RATE is what separates the two failures WHILE THE TAIL IS SMALL. A
 * partition that breaks takes the rate to near zero and still fails loudly;
 * the API's own ceiling leaves a small residual with the rate high. Note the
 * strictness DECAYS as the tail grows — a 0.9 floor permits 10% of it — so
 * above a tail of {@link MAX_UNREACHABLE_RESIDUAL} / (1 - this floor) names
 * (derived, not restated: 600 at the cap of 60, and 140 at the 14 it
 * replaced) every rate violation already violates
 * that cap and the rate decides
 * nothing but which message prints. The keyword this was written for is
 * ALREADY past that crossover — {@link PARTITION_KEYWORDS} carries the
 * reading, and it moves within a day, so it is not restated here — which
 * means the cap is what governs today. The floor is kept because below that
 * size it is the
 * STRICTER of the two and refuses gaps the cap would wave through; it is not
 * kept because it adds coverage above it.
 */
export const MIN_UNREACHABLE_RECOVERY = 0.9

/**
 * How many names a build may knowingly publish short, once the window and
 * recovery rate are healthy.
 *
 * The rate alone is not enough. At 15% window coverage — where
 * `keywords:deepseek-harness` is headed on its measured ~83 names/day — a 90%
 * rate still leaves thousands missing, and "90% of an enormous number" is not
 * a catalog anyone should publish silently. This cap is the absolute statement
 * of what may be omitted, and crossing it means the PARTITION has to improve;
 * it is not a number to raise.
 *
 * TWO MEASURED MAGNITUDES BRACKET IT, and the value is not free to sit
 * outside them:
 *
 *   floor   a publisher family must be absorbed. The `sayedev` event took the
 *           residual from 1 to 7 in a day, and that 7 DECOMPOSES: 20 packages
 *           released together, **SIX** of them past the window sharing no
 *           refinement (this file names those six under `deepwatch`), and the
 *           seventh name was the total climbing mid-run — count noise, not
 *           the family. Past the window `windowShortfall` is identically 0,
 *           so that noise is charged to THIS cap rather than spending
 *           {@link MAX_SEARCH_SHORTFALL}'s own allowance. Reconstruct the
 *           same family on a full noise allowance and it is 6 + 3 = **9**.
 *           So the headroom a family needs is 9 — not the 7 one reading of
 *           that day gives, and not the 20 an earlier draft read off the
 *           family's size.
 *   ceiling a real partition gap must NOT be absorbed. PARTITION_KEYWORDS was
 *           measured **15** names short the day after it was documented as
 *           complete, and {@link MAX_SEARCH_SHORTFALL}'s comment refuses a
 *           bound at or above 15 for exactly that reason.
 *
 * 9 <= this < 15, so 10 is the SMALLEST value that honours both and the
 * margin is asymmetric: one name below, four above. Worth knowing before
 * moving it — there is no room to lower it, and raising it walks toward the
 * gap the ceiling refuses.
 *
 * An earlier value of 25 read the family as needing 20-plus of headroom and
 * concluded the two magnitudes could not both be honoured — "it errs toward
 * the family". They can: the family's cost is a residual of 9. 25 was above
 * the one threshold this repo says must never be crossed, and it leaned on
 * {@link MIN_UNREACHABLE_RECOVERY} to catch the gap instead. That does not
 * work at the tail sizes this keyword now has, and the threshold is
 * derivable rather than dated: a 0.9 floor permits a tenth of the tail, so a
 * fifteen-name gap clears it from a tail of 150 up. This keyword is well past
 * that, so both bounds passed and a build fifteen names short would have
 * published. At 10 the cap refuses it.
 *
 * Headroom against the live shape, so lowering this is not a red build: the
 * residual has held at exactly 1 across every reading since this keyword
 * crossed the window, while the total climbed by tens of names a day. That
 * is the STEP-FUNCTION behaviour the design doc's 2026-09-08 follow-up
 * measured, not a drift — new packages carry tags the cells already reach,
 * and what moves the residual is a publisher family arriving at once.
 * {@link PARTITION_KEYWORDS} carries the readings and their dates. A family
 * event takes the residual to 9. Both are inside 10.
 *
 * AMENDED 2026-09-16: the paragraph above is superseded as a description of
 * the live shape, and this value moved 10 -> 14. The residual has NOT held at
 * 1. Read off the daily catalog runs for `keywords:deepseek-harness`, where
 * past the window the residual is just `required - enumerated`:
 *
 *   09-11  6191 - 6189 =  2   published
 *   09-12  6305 - 6286 = 19   RED
 *   09-13  6374 - 6351 = 23   RED
 *   09-14  6448 - 6442 =  6   published, after 29b941d paged an oversized cell
 *   09-15  6520 - 6512 =  8   published
 *   09-16  6578 - 6567 = 11   RED, run 35074642213
 *
 * TWO mechanisms move it, and the step function is only one. 29b941d reset
 * the residual from 23 to 6, and it has climbed ~2.5/day since against a tail
 * growing ~77/day: a few percent of arriving tail names carry no refinement
 * any cell reaches, which is drift and not a step. Over that sits the
 * rotation — {@link PUBLISHER_PROBE_BUDGET_DEFAULT} probes 500 of a
 * 3,735-name vocabulary per snapshot, 13.4%, so whether a residue owner is
 * probed at all is a draw. The 09-12/09-13 pair is that draw held fixed: a
 * failing run never reached its commit step, so the cursor did not advance
 * and the next run re-probed the identical slice. Since 2026-10-22 a run
 * failing a coverage check commits its publisher axis, cursor and pins
 * together (design 2026-10-22-publisher-axis-on-a-red-run), so the draw
 * moves on.
 *
 * 14 IS THE CEILING OF THE BRACKET, NOT A COMFORTABLE CHOICE, and it was
 * taken to publish a catalog that was otherwise a day stale. It buys days,
 * not a fix, and there is nothing above it: 15 is the partition gap the
 * ceiling exists to refuse. The sentence above — that crossing this cap means
 * the PARTITION has to improve — still holds and is now overdue. Issue #38.
 *
 * A THIRD magnitude is coming and the bracket has no room for it. The two
 * above are both `keywords:deepseek-harness`, whose uncovered set is one
 * name; `keywords:dsh-plugin` crosses the window on the date {@link
 * PARTITION_KEYWORDS} measures and this comment no longer copies, with
 * 4.4% of its bottom band carrying no refinement, and its 81 uncovered
 * names sit under one owner holding 21 — half again this cap and past it
 * unaided, in a single family. Read {@link PARTITION_KEYWORDS}' second-keyword section before
 * touching this value: the answer is not a larger number here, because
 * raising it walks toward the gap the ceiling refuses, and the structural
 * options are policy and live in the design doc.
 *
 * A tolerated residual is never silent — {@link searchByKeywords} reports the
 * numbers to its caller, and {@link describeShortfall} puts both the window
 * and the tail term in the build report and the CI log.
 *
 * AMENDED 2026-09-18: 14 -> 20, and THE BRACKET'S UPPER BOUND IS GONE. The
 * paragraphs above say the answer is not a larger number here. That reasoning
 * has not been refuted; it has been overridden, deliberately, and what it cost
 * is stated here rather than left to be rediscovered.
 *
 * WHAT WAS SURRENDERED. 15 was the size of the one real partition gap this
 * repo has measured — PARTITION_KEYWORDS was fifteen names short the day after
 * it was documented as complete. A cap at or above 15 absorbs a gap that size
 * in silence. Worse, it is now the ONLY bound that could: {@link
 * MIN_UNREACHABLE_RECOVERY} is a rate, and a rate's strictness decays with the
 * tail, so from a 150-name tail up a fifteen-name gap already clears the
 * floor. Past that tail a refinement quietly ceasing to split is no longer
 * refused by anything. Today's `deepseek-harness` tail is 1,921.
 *
 * WHY ANYWAY. `keywords:deepseek-harness,dsh` crossed its own window (6,139
 * against 5,250, measured 2026-09-18), so names carrying only that refinement
 * are now beyond every cell; `keywords:dsh-plugin` crossed the same day
 * (5,590). On 2026-09-18 a family of ~220 packages landed between 09:22 and
 * 11:03 — the total went 6,951 -> 7,171 at ~131/hour against a documented
 * drift of ~83/DAY — and two consecutive runs then failed at a residual of 17.
 * Publisher pinning is the built answer to exactly this, and it cannot work
 * from a standing start: a pinned set accumulates across runs, so the first
 * run seeds and only later runs probe. Holding the cap at 14 stops the catalog
 * publishing during precisely the days the mechanism needs to fill.
 *
 * WHAT 20 BUYS, MEASURED. Today's residual is 17, so this is roughly one day
 * of margin at the ~2.5/day drift, and less than that against another family
 * event. The daily readings above include 19 (09-12) and 23 (09-13): 20 would
 * have published the first and not the second. This is a smaller holding
 * measure than its size suggests, and it is the second one taken against
 * issue #38 — the answer remains a partition or a probe rate that reaches the
 * residue, not a third raise.
 *
 * RED AGAIN 2026-09-25, AND ANSWERED WITHOUT A THIRD RAISE. The residual
 * reached 21 on `main` and 24 on a PR dry run the same morning, after
 * `keywords:deepseek-harness,dsh-plugin`, the cell each harvest keyword
 * refines on the other with, crossed its own window. {@link
 * PARTITION_KEYWORDS} records the entries that answered it and what each
 * recovers; this value did not move.
 *
 * RED AGAIN FROM 2026-09-30, AND AGAIN ANSWERED WITHOUT A RAISE.
 * `keywords:dsh-plugin,dsh` crossed its own window about 2026-09-29 and four
 * scheduled builds failed in a row; measured locally on 2026-10-03 the
 * residual stood at 36 for `dsh-plugin` and 33 for `deepseek-harness`.
 * Twelve {@link PARTITION_KEYWORDS} entries and seventeen re-seated pins
 * answered it, recorded there and in the publisher-pinning design doc's
 * 2026-10-03 amendment; this value did not move.
 *
 * RAISED TO 60 ON 2026-10-03: THE THIRD RAISE, TAKEN AS A STOPGAP BY THE
 * MAINTAINER'S CHOICE. The pins and entries above held for seven hours: the
 * merge's own run read `enumerated 6704 of 6731`, a residual of 27, where
 * its dry runs had read 14 and 15. Measured off npm's replication change
 * feed, seven `dsh-plugin` packages published between 13:30 and 16:40 UTC
 * that day were out of every cell's reach, carrying only niche tags, from
 * four publishers none of whom was pinned or in the run's rotation slice,
 * and two of whom no search page had ever shown: a new package ranks at the
 * bottom, past every window, the moment it is published. A National Day
 * holiday was running, and per-incident pins and entries cannot keep pace.
 *
 * WHAT 60 COSTS. A build may now publish up to 60 names short per keyword,
 * reported as a count and not as names. The measured residue is mostly
 * packages days old, never listed; but a listed package that sinks out of
 * reach is delisted, which 3 of the 12 residue names the 2026-10-03 owner
 * sweep found would have been. {@link MIN_UNREACHABLE_RECOVERY} still
 * refuses a partition that breaks, at a tenth of each keyword's tail.
 *
 * WHAT IT IS FOR: days, not a policy. It is a runway for reaching new
 * packages through the change feed, which sees a package by when it was
 * published rather than by its rank, and so reaches exactly the residue that
 * ranks cannot. Lower it when that lands; issue #38 stays open beside it.
 *
 * LOWERED TO 14 ON 2026-10-06, AND THE BRACKET IS WHOLE AGAIN. The change
 * feed landed (PR #74; design doc 2026-10-04): it reads new packages by
 * publication time and credits the carriers no cell served, checking each
 * against its owner's cell for up to FEED_VERIFY_OWNERS owners a keyword a
 * run. The residuals were 29 for `dsh-plugin` and 22 for
 * `deepseek-harness` on 2026-10-05, the day before it; its last PR dry
 * run and its first `main` run (37412398137) both read 0 for both
 * keywords. That run credited 15 and 16 names unverified: their 13 and 14
 * owners were past the 16 then checked a run. FEED_VERIFY_OWNERS now
 * covers every owner of that residue, so the reading 14 rests on is one
 * search served rather than one credits made. 14 is the
 * ceiling the bracket above allows: the floor of 9 holds, and a
 * fifteen-name partition gap is refused again, which past a 150-name tail
 * no other bound does.
 *
 * WHAT 14 COSTS. An unavailable feed leaves today's search-only harvest
 * (design doc section 4.6), and search alone read 29 and 22 the day before
 * the feed, so a day the feed cannot be read fails the build instead of
 * publishing short. The cursor holds, and the next run reads both days. A
 * family landing after the feed's read and before the search is still
 * search's alone that run, as every new package was before the feed.
 *
 * RAISED TO 60 ON 2026-11-23, THE FOURTH RAISE, ANOTHER STOPGAP THE
 * MAINTAINER TOOK BY NAME. The 14 restored on 2026-10-06 no longer holds the
 * tail's own drift, and the change feed is not failing: it read both keywords
 * every run and supplied 2,727 `dsh-plugin` carriers on 11-23. Measured off
 * the daily builds and one PR dry run:
 *
 *   11-15  enumerated 15220 of 15242   tail  9992  missing 22   RED
 *   11-16  enumerated 15434 of 15438   tail 10188  missing  4
 *   11-17  enumerated 15700 of 15708   tail 10458  missing  8
 *   11-22  enumerated 16749 of 16772   tail 11522  missing 23   RED
 *   11-23  enumerated 16865 of 16896   tail 11646  missing 31   RED
 *
 * The total grows ~124 names a day and the missing count ~8 a day, so the
 * cap refuses two consecutive readings. This is the drift
 * {@link MIN_UNREACHABLE_RECOVERY} cannot catch at this tail: 11,615 of
 * 11,646 is 99.7%, far above the 90% floor, and the cap alone decides. The
 * 31 are names the feed does not carry -- last published before the feed's
 * bootstrap, or a search index still counting a name the feed has withdrawn
 * -- so rank-independent reach over the old tail is what closes them; the
 * publisher axis recovered 454 of the 11,646 with 125 pinned and 637 rotated
 * probes on 11-23.
 *
 * WHAT 60 COSTS: up to 60 names per keyword may be published short, reported
 * as a count and not as names; a listed package that sinks out of reach is
 * delisted among them. The measured residue today is 31.
 *
 * WHAT IT IS FOR: the same exit as 2026-10-03 -- an axis that reaches the
 * residue without depending on rank, measured against a catalog that
 * publishes. The publisher axis is the built candidate; its recovery is
 * measured above and in {@link PUBLISHER_PROBE_BUDGET_DEFAULT}'s comment.
 * Issue #38 stays open beside this.
 */
export const MAX_UNREACHABLE_RESIDUAL = 60

/** One keyword that enumerated fewer names than its own total promised. */
export interface KeywordShortfall {
  keyword: string
  enumerated: number
  required: number
  /**
   * The reported total beyond one {@link SEARCH_WINDOW}, or 0 when it fits.
   * This is subject to the same count noise as a total inside the window.
   */
  unreachable: number
  /**
   * Names the union holds beyond one {@link SEARCH_WINDOW}'s worth — what the
   * refinement cells and a changed retry ranking reached past the boundary.
   * Measured against the window's ADDRESSABLE range, never against the sweep's
   * own contribution, so an in-window name a cell supplied can never be
   * counted as tail recovery. 0 for a keyword that fits the window.
   */
  recovered: number
  /**
   * A conservative allocation of the missing names: the union's deficit
   * below one window's capacity, then the remaining deficit beyond it.
   * These are count bounds, not the missing names' observed ranks. They sum
   * to `required - enumerated` exactly and SHARE the per-keyword noise
   * allowance. Larger aggregate gaps must satisfy the tail coverage checks.
   */
  windowShortfall: number
  tailShortfall: number
}

/**
 * State the counts a tolerated shortfall carries, for a build report and a
 * CI log. Both consumers of {@link KeywordShortfall} use
 * this: the harvest that runs in CI is classify.ts's, not build.ts's, so a
 * message that lives in only one of them is a message the daily run never
 * prints.
 *
 * It names both count bounds; why a name was missing is not knowable here.
 * An above-window total can be overstated just as an in-window total can.
 *
 * Both terms end in a subordinate clause, so they are joined with `;` and
 * never with `and`: a bare conjunction reads as continuing the first term's
 * clause instead of introducing a second count, and the two-term shape is
 * live — `emits one shortfall record per keyword` pins a [2, 1] split.
 */
export function describeShortfall(s: KeywordShortfall): string {
  const parts: string[] = []
  if (s.windowShortfall > 0) {
    parts.push(`${s.windowShortfall} inside the ${SEARCH_WINDOW}-name query window, where every rank is addressable`)
  }
  if (s.tailShortfall > 0) {
    parts.push(`${s.tailShortfall} of the ${s.unreachable} names the reported total puts beyond that window, of which the combined searches recovered ${s.recovered}`)
  }
  // Escaped for the reason `describePublisherAxis` states: on the
  // `--harvest-from` path this keyword is untrusted handoff JSON and this
  // string is published bytes.
  return `${escapeCell(keywordQuery([s.keyword]))} enumerated ${s.enumerated} of ${s.required}, missing ${parts.join('; ')}`
}

/**
 * Read one shortfall record back off a `--harvest-from` handoff. The fields
 * are load-bearing — they are interpolated into a PUBLISHED build report — so
 * a handoff that does not carry them throws rather than rendering `undefined`
 * into an artifact a plugin author reads.
 */
export function parseKeywordShortfall(value: unknown, where: string): KeywordShortfall {
  const s = value as Record<string, unknown> | null
  const count = (field: string): number => {
    const n = s?.[field]
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
      throw new Error(`${where}: shortfall record has no integer \`${field}\`; re-run the harvest that wrote it`)
    }
    return n
  }
  if (typeof s?.keyword !== 'string') {
    throw new Error(`${where}: shortfall record has no \`keyword\`; re-run the harvest that wrote it`)
  }
  const enumerated = count('enumerated')
  const required = count('required')
  const windowShortfall = count('windowShortfall')
  const tailShortfall = count('tailShortfall')
  // The identity {@link KeywordShortfall} documents, checked because a
  // handoff is the one path that does not come from `onShortfall`. Without
  // it a record can state a deficit in its enumerated/required pair and a
  // different one in its two terms, and {@link describeShortfall} publishes
  // both halves of that contradiction in a single sentence. Requiring a real
  // deficit is also what keeps that sentence from ending in a dangling
  // "missing ": with `required > enumerated` the identity forces at least
  // one term above zero, so the formatter always has something to name.
  if (required <= enumerated) {
    throw new Error(`${where}: shortfall record for \`${s.keyword}\` enumerated ${enumerated} of ${required}, so it records no shortfall to describe; re-run the harvest that wrote it`)
  }
  if (windowShortfall + tailShortfall !== required - enumerated) {
    throw new Error(`${where}: shortfall record for \`${s.keyword}\`: window and tail terms sum to ${windowShortfall + tailShortfall}, not the ${required - enumerated} names between its enumerated and required counts; re-run the harvest that wrote it`)
  }
  return {
    keyword: s.keyword,
    enumerated,
    required,
    unreachable: count('unreachable'),
    recovered: count('recovered'),
    windowShortfall,
    tailShortfall,
  }
}

/**
 * What the publisher axis did for one keyword in one run.
 *
 * The INPUTS are carried, not only the results. An empty vocabulary is a
 * legal no-op — 0.8.1 shipped one and CI was green while the axis did
 * nothing — so `vocabulary: 0` has to be reportable as a value rather
 * than as an absent line.
 */
export interface PublisherAxisReport extends AxisOutcome {
  /**
   * Whether the keyword had to be partitioned — past SEARCH_WINDOW — which is
   * also whether the axis probed anything at all. Reported so a keyword inside
   * its window says so, rather than printing the row of zeros a broken axis
   * prints too. Distinct from {@link AxisOutcome.seedingComplete}, which also
   * requires the keyword to have enumerated whole.
   */
  readonly partitioned: boolean
  readonly vocabulary: number
  /**
   * How many maintainers were pinned for this keyword when the run started.
   *
   * The axis's core state, and the one figure that separates "38 seeded owners
   * are waiting for the crossing" from "seeding has never worked": every probe
   * counter is legitimately zero for a keyword still inside its window, so
   * without this the line for a healthy pre-crossing keyword is byte-identical
   * to the line for an inert axis — the 0.8.1 failure this report exists to
   * make impossible.
   */
  readonly pinnedSet: number
  readonly pinnedProbed: number
  readonly pinnedSupplied: number
  /** Where this run's rotation started: the same index `probeOrder` was
   * handed as this keyword's cursor. Carried so a reader can tell which band
   * of the vocabulary `rotatedProbed` came from, matching design doc §6's own
   * example line ("462 rotated from cursor 1305"). */
  readonly cursor: number
  readonly rotatedProbed: number
  readonly rotatedSupplied: number
  /**
   * Publisher cells skipped without a probe because `cellQuery` renders
   * longer than {@link MAX_SEARCH_TEXT_LENGTH}, which npm's search API refuses
   * with 400 `ERR_TEXT_LENGTH`. A skipped pin is neither probed nor judged, so
   * it stays in the pinned set; a skipped rotated cell consumes its rotation
   * position (`stepped` still advances past it) but adds nothing to
   * `rotatedProbed`.
   */
  readonly overLimit: readonly string[]
  /**
   * The at-risk names this run saw that the change feed does not carry: the
   * population seeding read, and so the one {@link AxisOutcome.seeded} came
   * from (design
   * `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`,
   * section 4.1). A carrier is left out because the feed credits it whenever
   * no search cell serves it, so a pin for its owner buys nothing. With no feed
   * there are no carriers, and this is every at-risk name seen.
   */
  readonly atRiskNames: number
}

/**
 * One skimmable line naming what the publisher axis did for one keyword.
 *
 * The inputs are printed beside the results. An empty vocabulary is a legal
 * no-op and shipped once as one, green, proving nothing; a reader has to be
 * able to tell "did nothing because there was nothing to do" from "did nothing
 * because it is broken", and only the inputs answer that.
 */
export function describePublisherAxis(report: PublisherAxisReport): string {
  const parts = [`vocabulary ${report.vocabulary}`, `${report.pinnedSet} pinned`]
  if (report.partitioned) {
    parts.push(
      `${report.pinnedProbed} probed (${report.pinnedSupplied} supplied)`,
      `${report.rotatedProbed} rotated from cursor ${report.cursor} (${report.rotatedSupplied} supplied)`,
      `${report.pinnedSupplied + report.rotatedSupplied} name(s) recovered`,
    )
  } else {
    // Named rather than left as a row of zeros. A keyword inside its window is
    // never probed at all, so every probe counter is legitimately zero — the
    // same shape a broken axis prints, which is the one distinction this line
    // exists to draw.
    parts.push(`inside the ${SEARCH_WINDOW}-name window, so nothing was probed`)
  }
  // Printed UNCONDITIONALLY, results and inputs alike. Gating it on
  // `seeded.length > 0` removed the one input that tells "nothing to seed"
  // apart from "seeding is broken" in exactly the case where the question
  // arises: `isAtRisk` answers false for any name whose `keywords` array is
  // absent, so a search response that stopped carrying the field would make
  // seeding a permanent no-op and print a line indistinguishable from a
  // healthy run.
  //
  // "at-risk name(s) the change feed does not carry, SEEN THIS RUN", not
  // "at-risk name(s)": the figure is narrower than the noun in two ways.
  // For a keyword the harvest partitions past SEARCH_WINDOW, it is only what
  // the window sweep actually showed, never the keyword's whole at-risk
  // population -- names past the window are exactly what this axis exists to
  // reach, so the unqualified noun would read as a completeness this line
  // cannot promise. See design doc §4's 2026-09-18 amendment. And it is what
  // seeding READ, which leaves out every name the change feed carries: the
  // feed credits a carrier whenever no search cell serves it, so a pin for its
  // owner buys nothing (design 2026-10-20, section 4.1). The figure and the
  // seeded owners come from one population, so a reader comparing the two is
  // not left to think seeding dropped owners it should have kept.
  parts.push(`seeded ${report.seeded.length} owner(s) from ${report.atRiskNames} at-risk name(s) the change feed does not carry, seen this run`)
  if (report.overLimit.length > 0) {
    parts.push(`skipped ${report.overLimit.length} publisher cell(s) over npm's ${MAX_SEARCH_TEXT_LENGTH}-character search limit`)
  }
  if (report.evicted.length > 0) parts.push(`unpinned ${report.evicted.length} with no package left`)
  if (report.pinnedSet >= MAX_PINNED_PER_KEYWORD) parts.push(`pinned set is FULL at ${MAX_PINNED_PER_KEYWORD}`)
  // Escaped, like every other untrusted string this repo renders into the
  // build report. On the `--harvest-from` path the keyword is handoff JSON,
  // and `isPinnableKeyword` holds it only to a length and three refused names
  // -- a newline forges a whole extra bullet in the PUBLISHED report.md, and
  // `|` breaks any table it lands in. CLAUDE.md, "Untrusted input".
  return `${escapeCell(keywordQuery([report.keyword]))} publisher axis — ${parts.join(', ')}`
}

/**
 * Read one publisher-axis record back off a `--harvest-from` handoff. Like
 * {@link parseKeywordShortfall}, every field here is load-bearing: the record
 * is what `build.ts` spends on `pinFor`/`unpinFor` against the committed
 * file, so a malformed record read as an empty one would pin or evict
 * nothing while looking exactly like a run that had nothing to do.
 */
export function parsePublisherAxisReport(value: unknown, where: string): PublisherAxisReport {
  const r = value as Record<string, unknown> | null
  const count = (field: string): number => {
    const n = r?.[field]
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
      throw new Error(`${where}: publisher axis record has no integer \`${field}\`; re-run the harvest that wrote it`)
    }
    return n
  }
  const names = (field: string): string[] => {
    const arr = r?.[field]
    if (!Array.isArray(arr) || !arr.every((v): v is string => isMaintainerName(v))) {
      throw new Error(`${where}: publisher axis record has no \`${field}\` array of maintainer usernames; re-run the harvest that wrote it`)
    }
    return arr
  }
  if (typeof r?.keyword !== 'string' || !isPinnableKeyword(r.keyword)) {
    // Names the SHAPE required, like `count` and `names` above, rather than
    // reporting absence: this condition is failed by an invalid keyword just
    // as often as by a missing one, and "has no `keyword`" about a record that
    // carries `"__proto__"` sends an operator looking for the wrong defect.
    throw new Error(`${where}: publisher axis record has no \`keyword\` string usable as a pinned-set key (absent, empty, over-long, or a prototype-hijacking name); re-run the harvest that wrote it`)
  }
  if (typeof r.partitioned !== 'boolean') {
    throw new Error(`${where}: publisher axis record for \`${r.keyword}\` has no boolean \`partitioned\`; re-run the harvest that wrote it`)
  }
  if (typeof r.seedingComplete !== 'boolean') {
    throw new Error(`${where}: publisher axis record for \`${r.keyword}\` has no boolean \`seedingComplete\`; re-run the harvest that wrote it`)
  }
  // Complete seeding means the keyword enumerated whole INSIDE its window, so
  // it cannot be claimed by a record that also reports a partition — and it is
  // what licenses releasing a pin no probe judged.
  if (r.seedingComplete && r.partitioned) {
    throw new Error(`${where}: publisher axis record for \`${r.keyword}\` claims complete seeding and a partition, which cannot both be true; re-run the harvest that wrote it`)
  }
  const pinnedProbed = count('pinnedProbed')
  const rotatedProbed = count('rotatedProbed')
  const stepped = count('stepped')
  // Cross-field checks, for the reason `parseKeywordShortfall`'s identity
  // check exists: a handoff is the one path into these fields that does not
  // come from the producer, and a record can otherwise state one thing in a
  // counter and its contradiction in another -- which
  // `describePublisherAxis` then publishes as a single sentence.
  //
  // `stepped` is the vocabulary POSITIONS the rotation walked and
  // `rotatedProbed` the publishers it returned; the walk skips a candidate
  // already pinned, so it can only ever consume at least as many positions
  // as it yielded.
  if (stepped < rotatedProbed) {
    throw new Error(`${where}: publisher axis record for \`${r.keyword}\` walked ${stepped} vocabulary position(s) but reports ${rotatedProbed} rotated, which no walk can do; re-run the harvest that wrote it`)
  }
  // Nothing is probed at all for a keyword inside its window, so a record
  // that reports probes AND claims it did not partition describes two
  // different runs.
  if (!r.partitioned && pinnedProbed + rotatedProbed + stepped > 0) {
    throw new Error(`${where}: publisher axis record for \`${r.keyword}\` reports probing but no partition, which cannot both be true; re-run the harvest that wrote it`)
  }
  // A pin is judged only by its own probe, so `judged` can name no more pins
  // than the run probed -- none at all for a keyword inside its window. Unlike
  // the counters above, this list REMOVES pins: wherever seeding is not
  // complete, it and a confirmed zero-total eviction are the only ways a pin
  // leaves (design
  // `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`, §4.2).
  const judged = names('judged')
  if (judged.length > pinnedProbed) {
    throw new Error(`${where}: publisher axis record for \`${r.keyword}\` judged ${judged.length} pin(s) but probed ${pinnedProbed}, and a pin is judged only by its own probe; re-run the harvest that wrote it`)
  }
  const overLimit = names('overLimit')
  return {
    keyword: r.keyword,
    partitioned: r.partitioned,
    seedingComplete: r.seedingComplete,
    vocabulary: count('vocabulary'),
    pinnedSet: count('pinnedSet'),
    pinnedProbed,
    pinnedSupplied: count('pinnedSupplied'),
    cursor: count('cursor'),
    rotatedProbed,
    rotatedSupplied: count('rotatedSupplied'),
    stepped,
    seeded: names('seeded'),
    evicted: names('evicted'),
    judged,
    overLimit,
    atRiskNames: count('atRiskNames'),
  }
}

/**
 * Refinement keywords the harvest ANDs onto an over-window keyword to split it
 * into reachable cells, most-covering first.
 *
 * `keywords:a,b` is an INTERSECTION on `/-/v1/search`, and it is the only
 * filtering qualifier that splits a keyword by SUBJECT. Probed 2026-09-03
 * against `keywords:deepseek-harness` (total 5,103): `scope:`, `author:`,
 * `not:unstable`, `is:unstable`, and the
 * `quality`/`popularity`/`maintenance` weights each left both the total and
 * the first page unchanged — none of them can split or re-slice the window.
 * `maintainer:` was measured with them and recorded as inert; that
 * measurement was WRONG. It is a filter and it composes with `keywords:` —
 * `keywords:deepseek-harness maintainer:<nonexistent>` returns 0, not the
 * unchanged total an ignored qualifier gives. See the 2026-09-08 follow-up
 * amendment in docs/design/2026-08-18-dsh-plugin-shop-design.md. The publisher
 * axis it opens is IMPLEMENTED — {@link PUBLISHER_PROBE_BUDGET_DEFAULT} below
 * bounds its probes, `publisher-state.ts` owns the persisted vocabulary, and
 * docs/plans/2026-09-08-publisher-partition.md is the plan it was built from.
 * A bare text term (`keywords:deepseek-harness memory`) leaves the total
 * unchanged too, but re-ranks the page: only 138 of 250 names match at rank
 * 2,500 against the untermed query. It still cannot widen the reachable
 * window — the *tail* is score-stable (`from=5000` returns identical names
 * under three different terms), so a text term re-ranks the head but never
 * moves a name into the reachable window.
 *
 * TWO KINDS OF NUMBER FOLLOW, and they must never be summed together. Printing
 * them as one list, and then adding four of the second kind up, is how a
 * partition fifteen names short came to be documented as covering.
 *
 * (i) Measured CELL TOTALS, `keywords:deepseek-harness,<refinement>` — how big
 * a cell is. Dated per entry, because they were not all measured on one day:
 * an entry marked * was re-measured 2026-09-04 against that keyword's 5,132,
 * and the rest were measured 2026-09-03 against its 5,103.
 * `dsh` 4,255, `dsh-plugin` 3,178, `plugin` 1,604, `cordis`* 1,279,
 * `deepseek` 949, `agent` 498, `mcp` 213, `codex`* 155, `claude-code`* 110,
 * `cli` 72, `desktop-pet`* 50, `harness` 41, `claude` 35, `ai` 31, `tool` 29.
 *
 * (ii) Measured MARGINAL CONTRIBUTIONS to the union, 2026-09-03 — how many
 * names a cell adds that the cells before it did not already have:
 * `cordis` 20, `codex` 10, `claude-code` 10, `desktop-pet` 7. These four are
 * a hundredth of their own cell totals, and the previous round of this
 * comment printed them in the list above as if they were totals, then summed
 * them across four OVERLAPPING sets (20+10+10+7 = 47 against a 44-name gap)
 * and concluded coverage from the sum. A marginal contribution is valid only
 * against one fixed set of preceding cells; four of them add to nothing.
 *
 * WHAT THE CELLS REACHED, paged live 2026-09-04, before the additions below:
 * the fourteen entries this constant shipped with that morning yield thirteen
 * cells against `keywords:deepseek-harness` — fourteen ENTRIES, thirteen
 * cells, because a keyword is never ANDed onto itself (see {@link
 * partitionKeyword}'s self-skip) — and those thirteen enumerated 5,117 of
 * that keyword's 5,132. Fifteen short, not zero.
 *
 * The twelve entries added 2026-09-04 are a greedy minimum cover over exactly
 * those fifteen names, so each line below is a refinement and the uncovered
 * names it brings in — NOT a cell total, and not summable with anything:
 *   hesi -> hesi-dsh-plan, hesi-dsh-roundtable
 *   memory -> @agentscope-ai/reme, @cziyi/dsh-mnemosyne
 *   pi-extension -> @demo-0416/pi-trace, pi-turn-metrics
 *   academic-writing -> dsh-plugin-writing-guard
 *   agent-virtualization -> dsh-llm-agent-virtualization
 *   agents -> openswarm
 *   ai-review -> dsh-spec-collab
 *   approval -> @mangobsh/dsh-approval-notify
 *   client-plugin -> dsh-client-ui-writing
 *   embedding -> dsh-tool-writing
 *   remote -> dsh-writing-remote
 *   statistics -> @chengwd96/dsh-usage-analytics
 *
 * That is today's gap, and a hand-extended list closes a gap once. The
 * STRUCTURAL half is in {@link searchByKeywords}: it also pages
 * `keywords:<keyword>` itself, `from=0` through `from=`{@link
 * MAX_SEARCH_FROM}, and unions those names in. That cell is deliberately
 * NON-COMPLETING — it stops at the window instead of throwing, the one place
 * in this module where a short enumeration is intended — and it costs 21
 * requests, against the ~57 the thirteen cells cost before the twelve entries
 * above widened that. It takes the refinements out of the picture for every
 * name INSIDE the window, whatever that name is tagged with, and the window is
 * the whole keyword bar its lowest-scoring tail: a keyword at
 * `SEARCH_WINDOW + k` puts exactly k names beyond reach, so one on the day it
 * first crosses, growing with the overshoot. That leaves the refinements responsible only for the
 * tail, and the measurement says that is the half they are good at: the
 * fifteen names they missed ranked 90 to 4,530 (median 2,879) of 5,132, and
 * NOT ONE was in the worst 250. Uncovered-ness does not track score. The
 * bottom of the ranking is template copies carrying the generic tags this
 * list already names; a package a refinement misses carries a niche tag and
 * scores too well to fall out of the window in the first place.
 *
 * So the residual is precise, and it is not zero: a name is missed only if it
 * is BOTH outside the reachable window AND carries no refinement keyword.
 * There is no negation qualifier (`keywords:a,-b` returns total 0), so a
 * cell's complement cannot be expressed and this partition is not covering by
 * construction. {@link searchByKeywords} therefore MEASURES its coverage
 * against the keyword's own total: safe by check, not by construction. The
 * window cell shrinks the residual; it does not retire the check. The check
 * is no longer "any shortfall throws" — a tail residual within {@link
 * MAX_UNREACHABLE_RESIDUAL} and above the {@link MIN_UNREACHABLE_RECOVERY}
 * rate is published short and reported, because the API's own ceiling is a
 * shortfall no list of refinements can close. Extending this list therefore
 * does NOT announce itself by turning the build red at the first uncovered
 * name; read the build report's shortfall line for the tail term.
 *
 * Two entries above are not what a reader expects. `harness` (41) and `ai`
 * (31) were measured and never shipped. `deepseek-harness` cannot appear in a
 * list measured against `keywords:deepseek-harness` at all: it is here for the
 * OTHER harvest keyword, where `keywords:dsh-plugin,deepseek-harness` is a
 * real cell, and it is skipped as self on this one.
 *
 * IT HAS NOW RUN IN PRODUCTION. `keywords:deepseek-harness` crossed
 * SEARCH_WINDOW between 2026-09-04 (5,132) and 2026-09-07, and the daily
 * build went red on every tree — `enumerated 5373 of 5380` at 11:19 UTC, then
 * `5391 of 5398` four hours later. Two numbers above are corrected by that
 * crossing.
 *
 * The growth rate was understated. "About thirty a day" was measured over one
 * interval; 5,132 on 2026-09-04 to 5,380 on 2026-09-07 is 248 names in three
 * days, ABOUT EIGHTY-THREE A DAY. The obvious inference from that — that the
 * residual grows at the same rate times the uncovered fraction — is WRONG,
 * and the live runs disprove it: the total has since climbed by tens of names
 * a day while the residual held at 1, because new packages mostly carry `dsh`
 * or `dsh-plugin` and those cells already reach them. The residual is a STEP
 * FUNCTION driven by publisher families, not a drift, and the design doc's
 * 2026-09-08 follow-up records the measurement. What the understated rate
 * does bear on is how fast the TAIL grows, which is a different quantity.
 *
 * And uncovered-ness DOES track score, which is the opposite of what the
 * paragraph above concluded from the 2026-09-04 gap. Sampled live 2026-09-07,
 * reading each package's own `keywords` from its packument, against the
 * refinement list MINUS `deepseek-harness` itself (which every result carries
 * by definition and which {@link partitionKeyword} self-skips, so counting it
 * as coverage measures nothing — the first pass at this measurement did, and
 * reported a tautological 500 of 500 covered):
 *   ranks 5,000-5,250, the bottom of the window: 7 of 250 uncovered (2.8%)
 *   ranks 2,500-2,750, mid-ranking:              0 of 250 uncovered (0.0%)
 * The 2026-09-04 reading ("NOT ONE was in the worst 250") was taken over a
 * DIFFERENT missing set — the cells alone, before the window cell existed — so
 * both measurements can be true of their own populations. The operative one is
 * this one: the residual concentrates exactly where the unreachable names are,
 * which is why a residual exists at all.
 *
 * WHAT THE FULL UNION ACTUALLY REACHED, paged live 2026-09-07 against
 * `keywords:deepseek-harness` total 5,401 (window 5,250, so 151 names beyond
 * any single query's reach) — window cell first, then every cell, marginal:
 *   window cell alone   5,250
 *   dsh                  +123
 *   dsh-plugin            +20
 *   memory                 +1
 *   the other 22 cells      +0
 *   => 5,394 of 5,401, SHORTFALL 7, which is the throw CI hit.
 * Twenty-two of the twenty-five refinements — the list as it stood on
 * 2026-09-07, before `deepwatch` — contribute NOTHING beyond the window:
 * they are wholly redundant with the window cell. Do not confuse that
 * "twenty-two" with the one in the second-keyword section below, which is
 * a count of NON-EMPTY cells against the other keyword: same numeral,
 * opposite polarity, different list length. `dsh` and
 * `dsh-plugin` recover the tail. Do not read the cell-total list above as a
 * measure of usefulness — a big cell mostly re-enumerates the window.
 *
 * The seven were one publisher's scoped family, published at once and ranking
 * together at the bottom, carrying `[deepwatch, deepseek-harness, watch-skill,
 * ...]` and no refinement. So one entry closes it, and this is the measured
 * marginal contribution, not a cell total:
 *   deepwatch -> @deepwatch/dsh-core-bridge, @deepwatch/dsh-contracts,
 *     @deepwatch/dsh-technology, @deepwatch/dsh-adapters,
 *     @deepwatch/dsh-trajectory, @deepwatch/dsh-library
 * Verified live by re-running the whole union with it: 5,400 of 5,401,
 * shortfall 1, inside {@link MAX_SEARCH_SHORTFALL} — and that last one is the
 * total having climbed during the run, which the `Math.min` floor absorbs.
 *
 * SUBSEQUENT READINGS OF THAT TOTAL live here and nowhere else, because the
 * figure moves within a day and three copies of it had already drifted apart
 * on one date: 5,407, 5,414 and 5,418 across 2026-09-08, then 5,433 at
 * 09:22Z the same day — about three and a half names an hour. The tail is
 * that total less {@link SEARCH_WINDOW}, so 183 at the last reading, and the
 * residual held at exactly 1 across all of them, which is the step-function
 * evidence {@link MAX_UNREACHABLE_RESIDUAL} is sized against. Re-measure
 * with one `size=1` search rather than trusting any figure here; the cell
 * arithmetic above is dated to its own 5,401 and stays that way.
 *
 * `watch-skill` is deliberately NOT shipped. Its cell is the same 20 names as
 * `deepwatch`'s (both measured 20), so its marginal contribution over
 * `deepwatch` is zero, measured. A second entry for one family would cost a
 * probe and a page every run and buy nothing — the mistake this comment's own
 * history is made of, in the other direction.
 *
 * THE OTHER HARVEST KEYWORD IS A DIFFERENT PROBLEM, and this list is far
 * weaker against it. Everything above is measured against
 * `keywords:deepseek-harness`; this section is about `dsh-plugin`.
 *
 * ("The second keyword", here and in the design doc and the plan, means
 * `dsh-plugin` — measured second, NOT second in {@link HARVEST_KEYWORDS},
 * where it is the first entry and the primary keyword. The ordinal is
 * historical; do not resolve it against the array.)
 *
 * `keywords:dsh-plugin` has NOT crossed the window yet: 3,973 against
 * {@link SEARCH_WINDOW} at 2026-09-08, growing about 60 names a day, so
 * 1,277 of headroom is 21 days and it crosses about 2026-09-29.
 *
 * RE-MEASURED 2026-09-16, AND THE DATE MOVED IN BY TEN DAYS. 5,024 against
 * the same window, with the daily CI logs reading 4,666 on 09-11 and 4,966
 * on 09-15: about 72 names a day rather than 60, and 226 of headroom left,
 * so it crosses about 2026-09-19. The 09-08 projection is kept above because
 * what changed is the rate it assumed, not its arithmetic, and because the
 * ten-day error is the point: every consumer of this date budgeted against
 * the slower one. Re-measure before acting — one `size=1` search answers it
 * and the figure moves daily.
 *
 * It is
 * therefore still fully enumerable, which is the only window in which this
 * can be measured for the price of one paged search — the search response
 * carries each name's `keywords` and `maintainers`, so sixteen pages
 * answer the whole question. Measured there:
 *
 *   81 of its 3,973 names (2.04%) carry NO refinement from this list other
 *   than `dsh-plugin` itself, so the list tag-covers 3,892 of 3,973 (97.96%).
 *   The comparable figure for `deepseek-harness` is ONE name in the 5,250 it
 *   can address (99.98% tag-covered).
 *
 * DO NOT read a ratio off those two. They are the same KIND of measurement
 * over different populations: 3,973 is the whole keyword, bottom of the
 * ranking included, while 5,250 is a window that deliberately excludes the
 * 157-name tail — and the paragraph at the top of this comment says the
 * uncovered names concentrate exactly there. The plan's own bullet refuses
 * the same pairing in the other direction ("Do not combine that figure with
 * the 2.8% uncovered at ranks 5,000-5,250 ... over different populations").
 * The like-for-like pair this comment holds is bottom-250 against
 * bottom-250: 2.8% for `deepseek-harness` (pre-`deepwatch`, above) against
 * 4.4% here, a factor of about 1.6 — and those two are themselves not
 * reconciled with the 1-of-5,250, so neither may be multiplied against the
 * other keyword's figure.
 *
 * What survives without a ratio is the operative fact, and it is enough:
 * two percent of this keyword's names are unreachable by any cell this
 * constant can hold, against a fifth of one percent for the keyword the
 * list was fitted to, and at the bottom of the ranking — which is what a
 * tail is made of — it is 4.4%.
 *
 * The cause is a tag habit, not a coverage accident: `deepseek-harness` is
 * almost always published alongside `dsh` or `dsh-plugin`, while `dsh-plugin`
 * is the conventional "this is a dsh plugin" tag and is frequently the ONLY
 * one a package carries at all. Uncovered-ness is roughly flat across rank
 * bands (21, 22, 17 and 21 per thousand ranks) but the bottom 250 — which is
 * what the first tail page will be made of — runs 11 of 250, 4.4%.
 *
 * DO NOT turn that 4.4% into a date by multiplying it against the tail.
 * That is the drift model the paragraph above measured and REFUTED, and
 * the counter-evidence is in this comment: `deepseek-harness`'s tail went
 * 151 -> 183 while the residual held at exactly 1, where 2.8% x 183
 * predicts 5. The residual is a step function, and the 81 are shaped like
 * one — 38 owners, `huanlin` alone holding 21, TWICE the cap. So the
 * mechanism is not accumulation: the first uncovered family to land past
 * the window together breaches {@link MAX_UNREACHABLE_RESIDUAL} on the day
 * it lands, exactly as `sayedev` did, and no amount of headroom in the cap
 * changes that. What the 4.4% does bound is the RATE at which uncovered
 * names enter the tail, which is what makes the unit days rather than
 * months: taken as if it drifted — an ordering estimate, not a forecast —
 * the first red build (the throw is `>`, so eleven names, not ten) needs a
 * 250-name tail, about four days past the crossing at 60 a day, and two to
 * seven on the sample's interval. Use Wilson for that interval, 2.5%-7.7%
 * at 11 of 250; the Wald form, 1.9%-6.9%, under-covers at that count and
 * its low end is what sets the far edge of the estimate.
 *
 * Note which guard fires. At 4.4% the refinement list still RECOVERS 95.6%
 * of the tail, above {@link MIN_UNREACHABLE_RECOVERY}, so what reddens the
 * build is the absolute cap and not the rate floor — the crossover that
 * constant's own comment puts at a 100-name tail.
 *
 * **A refinement cannot close this one.** Those 81 packages carry
 * `dsh-plugin` and, in most cases, nothing else — there is no second tag to
 * intersect on, so the mechanism this constant IS has no move to make.
 *
 * The publisher axis does have one, and it reaches every one of the 81:
 * each carries at least one maintainer username that the grammar in Task 1
 * of the plan accepts, so a cell can be built for all of them.
 *
 * Read that as REACHABILITY, not as a coverage win. "81 of 81 unreachable
 * by refinement" is the set's own definition restated — the 81 ARE the
 * names no refinement reaches — so scoring the two axes against it is
 * tautological on one side, which is the error this comment already logs
 * above: the first pass counted the self-cell and reported a meaningless
 * 500 of 500 covered. Over the only population both axes can be measured
 * on, this keyword's 3,973 names, refinements tag-cover 3,892 (97.96%) and
 * publisher cells cover 3,973 (100%) — two points apart, not 81 to 0. The
 * informative comparison needs a set defined by NEITHER axis, which is
 * what the 60.5%-vs-99.4% pair had (npm's `from` cap defines those 157),
 * and no such set exists here yet: `dsh-plugin` has no past-window names
 * to measure over until it crosses.
 *
 * What the reachability result does establish is the thing the paragraph
 * above needs: refinements have no move against these 81 and publisher
 * cells have one. Concentration describes that uncovered SET — 38 distinct
 * maintainers own the 81, the seven largest cells reach 51 (63%), a
 * minimum cover is 37 cells, and `huanlin` alone owns 21, whose
 * `keywords:dsh-plugin maintainer:huanlin` probes to 26.
 *
 * None of that is the run cost, and the difference is two orders of
 * magnitude. The 37 are oracle-selected: nothing in the mechanism can know
 * which 37 of the vocabulary own the residue, so the plan probes one cell
 * per KNOWN publisher — ~3,390 once this keyword is seeded, against a
 * 4,000 budget — and pages every non-zero one, which nothing bounds at
 * all. Its own Step 3 sizes that at roughly tripling the npm half of a
 * run. Read the concentration figures as how much of the residue a few
 * cells would carry IF they could be chosen, never as the price of the
 * axis; the accounting elsewhere in this comment is per request, and this
 * paragraph is not.
 *
 * Read the maintainer off `maintainers[].username`, NEVER off
 * `publisher.username`. The latter is the last publishING identity and can be
 * a CI bot's display name — `GitHub Actions` for 12 of these 81 — which is
 * not an npm account and which `maintainer:GitHub Actions` answers 0 for. A
 * first pass at this measurement read that field and reported 31 owners with
 * a 70% top-seven; both figures were artefacts of it. That axis was planned
 * for the family-event case above, in
 * docs/plans/2026-09-08-publisher-partition.md; this measurement gives that
 * plan a date, because on this keyword it is the only one of the two axes
 * with a move. It does not make it covering: a cell exists only for a
 * publisher already SEEN, and every one of these 81 is in-window TODAY,
 * which is precisely why all 38 owners are visible. The one measurement
 * over a real past-window tail is still 60.5%. Neither axis escapes the
 * `from` cap, because both are queries.
 *
 * The partition MECHANISM itself is intact here — probed by hand
 * 2026-09-08, 22 of the 26 refinements are non-empty against this keyword,
 * the largest being `deepseek-harness` 3,395 and `dsh` 3,096. By hand
 * because the build never builds these cells: {@link partitionKeyword}
 * returns one `{ keywords: [keyword] }` cell for anything inside the window,
 * so no `dsh-plugin` refinement cell has ever been probed by a run and none
 * appears in any log. Non-emptiness is also NOT a usefulness measure — the paragraph
 * above says why, and against a keyword inside the window every cell is
 * redundant with the window cell by construction. It establishes only that
 * the cells exist and answer: it is the residue that differs, not the
 * machinery.
 *
 * THE SHARED CELL CROSSED ITS OWN WINDOW ON 2026-09-25, and nine entries were
 * added for it. `keywords:deepseek-harness,dsh-plugin` is the one cell each
 * harvest keyword refines on the other with; it measured 5,356 against
 * {@link SEARCH_WINDOW} that morning, and 3,373 on 2026-09-07. An oversized
 * cell is paged only to its own window and split only by deeper cells built
 * from this same list, so a name tagged with nothing from this list beyond
 * `dsh` and `dsh-plugin` passes out of reach once it ranks past both windows.
 * The daily build went red at `enumerated 7734 of 7755` on `main`, a residual
 * of 21 against {@link MAX_UNREACHABLE_RESIDUAL}'s 20.
 *
 * Measured, not inferred. {@link searchByKeywords} ran once with the
 * committed publisher state and every search page it fetched recorded, and
 * came up 7,734 of 7,759: a residual of 25. The candidates were the tags on
 * the 41 names that run reached ONLY through a publisher probe, and the most
 * frequent tags on the 845 it reached through no usable cell at all, less
 * anything already in this list: 55 tags. Each was paged whole as
 * `keywords:<keyword>,<tag>` and its names counted against that run's union
 * for the same keyword. Sixteen of the 55 supply at least one name the run
 * did not have, and a greedy cover over them is nine entries recovering 16 of
 * the 25. `dsh-plugin`, 3 short and inside {@link MAX_SEARCH_SHORTFALL},
 * gains one name, from `cordis-plugin`. Each line is a refinement and the
 * names it brings in, marginal in greedy order, NOT a cell total:
 *   cordis-plugin -> @lieliefengzhong/dsh-lan-access, dsh-wechat-scrape,
 *     dsh-web-search-opencode-style (dsh-wechat-scrape is dsh-plugin's one too)
 *   provider -> @yudong22/dsh-llm-workbuddy, dsh-browser-jev, dsh-browser-laya
 *   agent-preset -> @dsh-xhl/dsh-codebuddy-preset, @shundoo-ai/dsh-cosmic
 *   theme -> dafy-whale-theme, dsh-kanso-theme
 *   ai-agent -> @tangxiaofeng7/dsh-sast, skillmesh-connect
 *   llm -> dsh-custom-provider
 *   ui -> pi-web-simple
 *   usage -> dsh-chatgpt-oauth
 *   sidebar -> @m4cd1r/dsh-notes
 * The other seven tags that supplied a name are dominated by an entry above,
 * apart from two exact ties the greedy broke by the order they were measured
 * in: `coding-agent` supplies only pi-web-simple, as `ui` does, and `oauth`
 * only dsh-chatgpt-oauth, as `usage` does. None of the remaining 39 supplied
 * anything, so shipping any of them would buy nothing, measured, for a probe
 * and a page every run: the `watch-skill` rule above.
 *
 * What it buys is days, not a fix. The cover left nine of the 25 unaccounted
 * for, and the dry run of this change read `enumerated 7757 of 7762` the
 * same day: a residual of 5, and 1 for `dsh-plugin`. Four fewer than the
 * cover predicts is inside what three runs on one unchanged state spread over
 * that morning (21 to 25), so it is one day's draw and not a better list than
 * measured. The residual had read 20 on 2026-09-24.
 *
 * Each entry costs five `size=1` probes a run on top of its pages: one per
 * harvest keyword for its own cell, and one per oversized parent for a deeper
 * cell, which is three while `deepseek-harness` has two of those and
 * `dsh-plugin` one. Measured, the nine together cost about three minutes a
 * run: the two enumerations took 47m43s in that dry run against 44m45s on the
 * same committed state that morning without them. The deeper cells buy
 * nothing whenever the entry's own cell fits the window, since
 * `keywords:K,P,R` is a subset of `keywords:K,R`; that redundancy predates
 * these entries and is left to a change of its own.
 *
 * `keywords:dsh-plugin,dsh` CROSSED ITS OWN WINDOW ABOUT 2026-09-29, and
 * twelve entries were added for it beside a pinned-set change. It measured
 * 4,973 on 2026-09-25 and 5,518 on 2026-10-03 against {@link
 * SEARCH_WINDOW}; once oversized it is paged only to its own window, so a
 * `dsh-plugin` name tagged from this list with only `dsh` passes out of reach
 * once it ranks past that window and the keyword's own. The daily build went
 * red from 2026-09-30. On 2026-10-03 it threw at `enumerated 6642 of 6677`
 * for `dsh-plugin`, and `deepseek-harness`, enumerated second, was not
 * reached at all.
 *
 * Measured as on 2026-09-25, with one change: {@link
 * MAX_UNREACHABLE_RESIDUAL} raised in a copy of this module so that the first
 * keyword's throw would not hide the second, which alters nothing a cell or a
 * probe does. The recorded run came up 6,645 of 6,681 for `dsh-plugin` and
 * 8,371 of 8,404 for `deepseek-harness`: residuals of 36 and 33. A sweep of
 * the whole publisher vocabulary against that run then named the owners of
 * 12 and 10 of those, and they were pinned rather than refined on; the
 * publisher-pinning design doc's 2026-10-03 amendment records it. The
 * candidates here were the tags on the 91 names the run reached only through
 * a publisher probe, less anything already in this list: 241 tags, each
 * paged as `keywords:<keyword>,<tag>` for both keywords and counted against
 * the run's union. 37 supplied a name the run did not have; 24 of those
 * supply only names a pin now reaches, and `web-search` supplies exactly what
 * `keenable` does, a tie broken alphabetically. A greedy cover over the rest
 * is twelve entries recovering 10 names for `dsh-plugin` and 9 for
 * `deepseek-harness`. Each line is a refinement and the names it brings in,
 * marginal in greedy order, for both keywords unless one is named:
 *   code-review -> dsh-open-code-review
 *   keenable -> @keenable/dsh-keenable
 *   live2d -> dsh-plugin-live2d-stage
 *   multimodal -> better-model-provider
 *   skill -> dsh-brewreel
 *   terminal -> @ljwei-stak/dsh-mv-cli
 *   writing -> dsh-writing-workbench
 *   annotation -> dsh-grsai-canvas (dsh-plugin)
 *   protocol -> dsh-remote-wire (deepseek-harness)
 *   session -> dsh-session-handoff (dsh-plugin)
 *   skills -> @asher191919/dsh-skills-hub (dsh-plugin)
 *   windows -> @bio_laser/dsh-desktop-shell (deepseek-harness)
 *
 * Pins and entries together leave a predicted 14 for each keyword against
 * the cap of 20. The rest belongs to publishers no search page has shown,
 * because every package they own sits past every window, and carries no tag
 * the 241 candidates matched, so nothing this module queries can name it.
 * That is a margin of days, and a dated one: `keywords:dsh-plugin,dsh,
 * deepseek-harness`, the deeper cell that still reaches names tagged with
 * exactly those three, measured 4,422 on 2026-09-25 and 4,906 on 2026-10-03
 * and crosses about 2026-10-08. No entry can reach those names once it does;
 * only their owners' cells can.
 *
 * Each entry costs six `size=1` probes a run on top of its pages: one per
 * harvest keyword for its own cell, and one per oversized parent for a
 * deeper cell, of which each keyword now has two. Every cell above fits one
 * page. The deeper cells stay redundant whenever the entry's own cell fits,
 * as recorded above.
 *
 * Adding a keyword is the documented response to that throw; a cell is always
 * `keywords:<harvest-keyword>,<refinement>`, so a refinement can only narrow
 * the net a listing sees, never widen it — an addition is a coverage decision,
 * not a policy one. But note what the arithmetic above implies: this closes a
 * gap of six against an overshoot growing eighty-three names a day, and the
 * next family to publish at the bottom of the ranking with its own private tag
 * reopens it. A list a human extends per incident is not a fix for a residual
 * that grows daily, and the structural options (scaling the tolerance to the
 * measured overshoot, deriving the vocabulary from harvested packuments, or
 * dropping the over-window keyword) all change what the shop publishes or how
 * loudly it fails, so they are policy and belong in the design doc rather than
 * in this constant.
 */
export const PARTITION_KEYWORDS: readonly string[] = [
  'dsh', 'dsh-plugin', 'deepseek-harness', 'plugin', 'deepseek',
  'agent', 'mcp', 'cli', 'claude', 'tool',
  'cordis', 'codex', 'claude-code', 'desktop-pet',
  'hesi', 'memory', 'pi-extension', 'academic-writing', 'agent-virtualization',
  'agents', 'ai-review', 'approval', 'client-plugin', 'embedding',
  'remote', 'statistics', 'deepwatch',
  'cordis-plugin', 'provider', 'agent-preset', 'theme', 'ai-agent',
  'llm', 'ui', 'usage', 'sidebar',
  'code-review', 'keenable', 'live2d', 'multimodal', 'skill',
  'terminal', 'writing', 'annotation', 'protocol', 'session',
  'skills', 'windows',
]

/**
 * The PER-KEYWORD TERM of how many publisher cells one run may probe.
 *
 * **NO LONGER WHAT A KEYWORD RECEIVES**, since 2026-09-19. A run's probes are
 * this constant times the keywords that partition, and `allocateProbeBudgets`
 * in `publisher-state.ts` splits that pool by each keyword's tail. The
 * PRODUCT is unchanged, so every figure below still describes a run: the
 * per-run cost, the rate-limit exposure, the arithmetic CLAUDE.md points here
 * for. What moved is the per-keyword cycle, which is now a share's rather
 * than this constant's — at the 2026-09-19 measurement `deepseek-harness` was
 * allocated 829 and `dsh-plugin` 171, cycling in 6.5 and 31 runs where a flat
 * 500 gave 14.3 and 8.5. Faster for the keyword carrying the residual, slower
 * for the one already covered; `allocateProbeBudgets`' own comment owns why
 * that is the right direction and what the flat rule measured.
 *
 * **DELIBERATELY BELOW the committed vocabulary**, which is what makes
 * `PublisherState.cursor` do anything: `nextCursor` returns 0 whenever
 * `size <= budget`, so a budget at or above the vocabulary disables the
 * rotation entirely and every run probes the whole thing in one sequential
 * pass. This constant shipped at 4,000 against a vocabulary the same release
 * committed EMPTY, so 0.8.1's CI only ever exercised the no-op path; the first
 * green run wrote 3,474 publishers, and the next run — the first to probe them
 * — spent 57m37s on 3,474 sequential `size=1` requests before npm answered 503
 * and {@link searchTotal} threw. Nothing was published that day.
 * `publisher-state.test.ts` now fails on a budget that would repeat it.
 *
 * WHAT A PARTIAL RUN COSTS, stated because it is easy to read this as
 * accumulation and it is not: the vocabulary and the cursor persist across
 * runs, the probe RESULTS do not. A run recovers only from the slice it
 * probed. The rotation guarantees every publisher is eventually probed; it
 * never guarantees one run sees all of them. That is the same
 * "partial, not wrong" posture the coverage arithmetic already decides
 * against — the window and the refinement cells are unaffected, and a run
 * that cannot satisfy the arithmetic still fails rather than publishing
 * short.
 *
 * BRACKETED BY THREE MEASURED MAGNITUDES, and not free to leave them:
 *
 *  - Under 3,474 — the vocabulary committed on 2026-09-10 — or the rotation is
 *    dormant, which is the defect above. The vocabulary only grows
 *    (`mergePublishers` never removes a name it keeps), so this end has margin
 *    that widens on its own. It is the POOL that has to clear this bound now,
 *    not this term: one keyword can be allocated nearly all of it, and
 *    `publisher-state.test.ts` asserts the product.
 *  - Over 250. A probe costs ~1.0s measured end to end (3,474 of them in
 *    57m37s, 429 backoffs included; one probe alone measured 1.2s), so the
 *    phase costs about `budget` seconds and a cycle takes
 *    `vocabulary / budget` runs. At 250 that is 14 runs — a fortnight at the
 *    daily cadence — and `keywords:dsh-plugin` crosses `SEARCH_WINDOW` on the
 *    date {@link PARTITION_KEYWORDS} measures, when this axis stops being
 *    insurance and starts carrying the 81 names no refinement can reach. One
 *    cycle must finish well inside that horizon, not at it. NOTE 2026-09-16:
 *    that re-measurement moved the crossing to about 2026-09-19, and this
 *    bullet's own reasoning no longer closes — at 500 against a 3,735-name
 *    vocabulary a cycle is ~7.5 runs, which does not fit inside three days.
 *    The horizon, not the budget, is what moved; the answer is #38.
 *  - At or under 1,000, which still rotates (4 runs) but restores ~17 minutes
 *    of sequential requests against a run that took ~71 minutes without any
 *    probes at all. npm rate-limits this endpoint after about nine rapid
 *    requests (measured 2026-09-10: nine 200s, then two 429s); the 429s are
 *    retried by {@link fetchWithRetry}, which is why an hour of it survived as
 *    long as it did, but sustained pressure is what escalated to the 503 that
 *    is NOT retried. Exposure scales with this number, so buying cycle length
 *    the horizon does not need buys risk instead.
 *
 * It was 500, and that value was MEASURED against the estimate above on the
 * two runs that followed it: the `Classify new listings` step took 15m42s and
 * 17m31s against a 6m23s control on the last run whose vocabulary was empty,
 * so the probe phase is 9m19s and 11m08s — ~1.1-1.3s per probe, and the step
 * completes and publishes where 3,474 probes reached 57m37s and threw. Same
 * accumulate-over-days posture as `REPO_BACKFILL_BUDGET` on the GitHub half,
 * with the one difference named above — that half persists its
 * per-repository outcomes and this one does not.
 *
 * **800 SINCE 2026-09-22, and the rotation did not force it.**
 * {@link MAX_PINNED_PER_KEYWORD} did: it is half this number by the relation
 * `publisher-state.test.ts` asserts, and `keywords:deepseek-harness` reached
 * 239 pins of 250 on 2026-09-22 (read off `registry/publisher-state.json` on
 * `main`), growing ~2.75 a run. A full pinned set refuses new residue owners,
 * and the pinned half is the productive one: over the four runs after the
 * budget became demand-allocated it supplied 13, 15, 19 and 32 names where
 * the rotation supplied 0, 3, 1 and 0. So the bound that was throttling the
 * only half that pays had to move, and this constant had to move with it or
 * `probeOrder` would reach ⌊budget/2⌋ of a larger set and no more.
 *
 * WHAT THE RAISE COSTS, MEASURED END TO END. The pool is `this x (keywords
 * that partition)`, so a run goes from 1,000 probes to 1,600. The first run at
 * the larger pool — this change's own PR dry run on 2026-09-22 — spent 44m18s
 * in `Classify new listings`, against 32m38s, 32m45s, 33m12s and 36m40s over
 * 2026-09-19 to 2026-09-21 (each read as the step's `started_at` to
 * `completed_at` in `actions/runs/<id>/jobs`). Against the mean of those four,
 * 33m49s, the 600 extra probes cost 10m29s — about 1.05s each. The `build` job
 * took 75m54s against 62m30s to 71m20s before it, which leaves 44 minutes
 * against the `timeout-minutes: 120` in `daily.yml`.
 *
 * CORRECTION, left visible rather than edited away. This paragraph first read
 * "11-13 minutes" and "about half an hour of margin", derived from the
 * 1.1-1.3s per probe measured when the axis was new, and flagged as derived
 * rather than measured. Both were high. That band was taken while the
 * vocabulary was fresh and the probes ran as one concentrated burst, so it
 * carries more 429 backoff than a steady-state run does; a larger pool split
 * across two keywords and interleaved with paging runs closer to 1.05s. Size
 * any further change on the measured 1.05s, not on the older band — the two
 * diverge in proportion to the pool.
 *
 * WHERE IT BUYS RISK, which is the half not to gloss. Exposure scales with
 * this number, and the third bullet above records that sustained pressure is
 * what escalated to the 503 that {@link searchTotal} does not retry. 1,600
 * sequential probes a run sits closer to the 3,474 that produced that 503 than
 * 1,000 did. What still separates them is shape rather than size: the pool is
 * split across two keywords and interleaved with paging instead of run as one
 * uninterrupted burst. If a 503 returns, this is the first constant to look
 * at, and lowering it means lowering MAX_PINNED_PER_KEYWORD in the same
 * change — the test above fails otherwise, which is the point of it.
 *
 * ONE CYCLE IS SEVEN *SNAPSHOTS*, NOT SEVEN RUNS, and the distinction is
 * observable rather than pedantic: a run reads the cursor out of the tree it
 * CHECKED OUT, and the snapshot commit lands on top of that tree afterwards.
 * The two runs above were pushed from commits that both carried `cursor: 0`,
 * so both probed the same first 500 names and both computed the same next
 * cursor; only one snapshot commit resulted, because the second found no diff
 * to commit. So the rotation advances once per SNAPSHOT — reliably on the
 * scheduled run, which checks out the tip — and a push-triggered build from
 * an older commit re-probes whatever slice its own tree names. A run that
 * fails its coverage check advances it as well now, through its own axis
 * commit (design `2026-10-22-publisher-axis-on-a-red-run`), so "once per
 * snapshot" counts the commits, not the green runs. Wasted requests, never
 * wrong data, and the reason to count cycles in days rather than in builds.
 *
 * **This bounds the probes. What bounds the PAGING is the redundancy filter
 * in `searchByKeywords`**, and the distinction is the whole reason that filter
 * exists. Every maintainer in the vocabulary was read out of a
 * `keywords:<harvest>` result, so its cell answers non-zero for very nearly
 * all of them; pushing every non-zero cell into the paging loop would page
 * every probed cell, twice, because the retry re-pages the whole partition and
 * the residual sends `deepseek-harness` round again on EVERY run. The filter
 * drops it to the cells that can actually supply something.
 */
export const PUBLISHER_PROBE_BUDGET_DEFAULT = 800

/** One query's `text` value: the keyword, plus any refinements ANDed on. */
export function keywordQuery(keywords: readonly string[]): string {
  return `keywords:${keywords.join(',')}`
}

/**
 * One query the harvest pages: `keywords:` plus, optionally, one
 * `maintainer:` — the two qualifiers this partition is built on. Measured
 * 2026-09-08: `is:`/`not:`/`scope:` are ignored entirely and return the
 * unfiltered total, while a nonexistent maintainer returns 0.
 *
 * This said "the two qualifiers the API actually honours", which the
 * measurement does not support: `author:` is honoured too and indexes a
 * different field. The design doc's *Corrections* section owns which
 * qualifiers filter and carries the numbers; they are not restated here.
 *
 * `keywords` is non-empty BY TYPE, which is load-bearing rather than tidy:
 * {@link cellQuery} renders an empty one as the bare qualifier `keywords:`,
 * and npm answers that with the whole registry — 4,072,027 on 2026-09-09, not
 * an error. Beside a maintainer it is worse than useless: `keywords:
 * maintainer:huanlin` answers 92, exactly what `maintainer:huanlin` answers
 * alone, where `keywords:dsh-plugin maintainer:huanlin` answers 26. The
 * keyword scope does not narrow, it VANISHES, and the cell then harvests
 * every package that account ever published — against "harvest by keyword,
 * never by name pattern", and blowing every coverage bound on the way.
 */
export interface Cell {
  readonly keywords: readonly [string, ...string[]]
  readonly maintainer?: string
}

/**
 * The `text=` value for a cell.
 *
 * The one place a maintainer reaches a query, so the one place the grammar has
 * to hold. `Cell.maintainer` is a plain `string` and `text=` is a query
 * LANGUAGE rather than a value: `encodeURIComponent` turns `x keywords:evil`
 * into a perfectly valid URL, and npm then reads three qualifiers where the
 * caller wrote two, so the cell enumerates a set its own probed `total` was
 * never measured against and the deficit is charged to the residual cap
 * instead of reported as a bad query. Every producer validates today
 * (`maintainersOf`, `parsePublisherState`), which is precisely why this THROWS
 * rather than drops: arriving here unvalidated means our own plumbing lost the
 * invariant, not that npm served something odd.
 * @throws when `maintainer` is present and outside the grammar.
 */
export function cellQuery(cell: Cell): string {
  const keywords = keywordQuery(cell.keywords)
  if (cell.maintainer === undefined) return keywords
  if (!isMaintainerName(cell.maintainer)) {
    // The offending value is deliberately not echoed: it is unbounded and
    // registry-shaped, and the cell it broke is what a reader needs.
    throw new Error(`cell for ${keywords} carries a maintainer outside the username grammar`)
  }
  return `${keywords} maintainer:${cell.maintainer}`
}

/**
 * A cell's identity as a SET, for de-duplication rather than for sending.
 *
 * Distinct from {@link cellQuery} in both directions, and both matter.
 * `keywords:` is an INTERSECTION, so `a,b` and `b,a` are one cell and two
 * parents reaching the same intersection from different directions have to
 * share one memo entry — which `cellQuery` cannot give, because it preserves
 * query order. And a key must read EVERY field: a `Cell` is a two-field
 * descriptor, so keying on the keywords alone lets two cells differing only by
 * maintainer collide, and the cost of that is not the wasted probe this memo
 * exists to save. It is `split = split || known` crediting one parent with the
 * other's measurement while the `cells.push` is skipped for it, so that
 * parent's tail is never paged and nothing throws.
 */
export function cellKey(cell: Cell): string {
  const keywords = [...cell.keywords].sort(compareStrings).join(',')
  return cell.maintainer === undefined ? keywords : `${keywords} maintainer:${cell.maintainer}`
}

/**
 * Split one harvest keyword into queries whose totals each fit
 * {@link SEARCH_WINDOW}.
 * @param keyword - the harvest keyword.
 * @param probe - reads one query's `total`; injected so tests need no network.
 * @returns the cells to page, the cells whose OWN total is past the window
 *   (paged to it rather than through it — see below), the keyword's own total,
 *   and whether a split happened (an unsplit keyword needs no coverage check:
 *   paging to its answered total already enumerates all of it).
 * @throws when a cell is past the window and no refinement keyword splits it.
 *
 * An over-window cell yields entries in both lists, and neither entry is the
 * other: its deeper intersections join `cells`, while the cell ITSELF joins
 * `oversized`, to be paged to its own window. The intersections alone do not
 * cover it, and the argument needs no
 * measurement: `over ∩ other` is a subset of `other`, and an `other` inside
 * the window is paged in full by this same run, so every intersection the
 * split produces is a subset of a set already enumerated. They buy coverage
 * only when `other` is ALSO over the window. The common case is the opposite
 * one — the first refinement to cross is the fattest, and the fattest is the
 * one every other is smaller than — and it cost the catalog 24 packages
 * between 2026-09-11 and 2026-09-14, when `keywords:deepseek-harness,dsh`
 * crossed and its own names stopped being reachable by anything. The design
 * doc's 2026-09-14 amendment carries the measurement.
 */
export async function partitionKeyword(
  keyword: string,
  probe: (cell: Cell) => Promise<number>,
): Promise<{ cells: Cell[]; oversized: Cell[]; total: number; partitioned: boolean }> {
  const total = await probe({ keywords: [keyword] })
  if (total <= SEARCH_WINDOW) return { cells: [{ keywords: [keyword] }], oversized: [], total, partitioned: false }
  const cells: Cell[] = []
  const oversized: Cell[] = []
  for (const refinement of PARTITION_KEYWORDS) {
    // `keywords:X,X` is X: a cell that re-states the keyword partitions
    // nothing, and above the window — the only place this runs — it lands in
    // `oversized` and can throw "no refinement keyword splits it" on a
    // keyword every other cell splits fine. It is also why PARTITION_KEYWORDS
    // yields one fewer cell than it has entries whenever it names the harvest
    // keyword itself, which is what the coverage arithmetic in that constant's
    // comment is counted against.
    if (refinement === keyword) continue
    const cell: Cell = { keywords: [keyword, refinement] }
    const cellTotal = await probe(cell)
    if (cellTotal === 0) continue
    if (cellTotal <= SEARCH_WINDOW) cells.push(cell)
    else oversized.push(cell)
  }
  // One intersection, however many oversized cells reach it. If `[k,'dsh']`
  // and `[k,'plugin']` are both over the window, each is split by the other's
  // refinement — and `keywords:k,dsh,plugin` and `keywords:k,plugin,dsh` are
  // the same set of names behind two different `text` values. Names dedupe
  // downstream, so the whole cost is requests: one probe and up to 21 pages
  // for names already enumerated. Keyed on the SORTED tuple and consulted
  // BEFORE the probe, so the duplicate costs nothing at all. An intersection
  // already accepted still counts as a split for the second parent: its names
  // are in `cells` either way, so that parent is exactly as covered.
  const deeper = new Map<string, boolean>()
  for (const cell of oversized) {
    let split = false
    for (const refinement of PARTITION_KEYWORDS) {
      if (cell.keywords.includes(refinement)) continue
      // Spread, not a fresh literal: a deeper cell that dropped the parent's
      // `maintainer` would enumerate a strictly larger set than the parent
      // whose overflow it was built to split. Untested by construction and
      // said so rather than left implied — `partitionKeyword` seeds
      // `{ keywords: [keyword] }` and only ever deepens what it built itself,
      // so no caller can hand it a maintainer-bearing cell to drive this
      // through. `cellKey`'s own tests cover the collision half; a test for
      // this half needs a caller that can seed a cell.
      const deeperCell: Cell = { ...cell, keywords: [...cell.keywords, refinement] }
      const intersection = cellKey(deeperCell)
      const known = deeper.get(intersection)
      if (known !== undefined) {
        split = split || known
        continue
      }
      const deeperTotal = await probe(deeperCell)
      const usable = deeperTotal !== 0 && deeperTotal <= SEARCH_WINDOW
      deeper.set(intersection, usable)
      if (!usable) continue
      cells.push(deeperCell)
      split = true
    }
    if (!split) {
      throw new Error(
        `npm search for ${cellQuery(cell)} reports more than the ${SEARCH_WINDOW} names one query can reach (from is capped at ${MAX_SEARCH_FROM}) and no refinement keyword splits it; add one to PARTITION_KEYWORDS`,
      )
    }
  }
  if (cells.length === 0) {
    throw new Error(
      `npm search for ${keywordQuery([keyword])} reports more than the ${SEARCH_WINDOW} names one query can reach (from is capped at ${MAX_SEARCH_FROM}) and no refinement keyword splits it; add one to PARTITION_KEYWORDS`,
    )
  }
  return { cells, oversized, total, partitioned: true }
}

/** The two fields the harvest reads off a search response. `objects` admits a
 * null element because JSON does: the registry's shape is not a guarantee. */
/**
 * Byte cap on one search page's JSON body. A page carries `size=250` objects
 * of registry metadata — about 500 KB live — so this is sixteen times the
 * observed size and still refuses a body no search page can legitimately
 * produce.
 */
export const MAX_SEARCH_BODY_BYTES = 8 * 1024 * 1024

/**
 * Byte cap on one packument. Half the tarball reader's 32 MB: a dsh plugin's
 * packument is tens of kilobytes, and the largest packuments on npm at all —
 * thousands of versions of a monolith — sit near this figure, so nothing a
 * plugin author can publish reaches it.
 */
export const MAX_PACKUMENT_BYTES = 16 * 1024 * 1024

/**
 * Read a response body as JSON under a hard byte cap.
 *
 * `response.json()` buffers the whole body before parsing, so an origin can
 * spend the build's memory before any of our code sees a byte — and this
 * module's origin is not always npm: {@link fetchWithFailover} serves a
 * NPM_BACKUP_REGISTRY answer, registry.npmmirror.com by default, whenever the
 * primary throws, stalls or 5xxs. The github half has capped every body it
 * reads since its tarball reader was written; this half capped none of them,
 * across one packument per harvested name.
 *
 * `content-length` is an early refusal and never the measurement: a compressed
 * body's header understates what it decodes to, which is why the count that
 * decides is taken off the bytes as they arrive, inside
 * {@link readCappedBody}.
 *
 * A {@link FetchTimeoutError} from a stalled body is deliberately NOT caught
 * here: a deadline is not a malformed body, and both callers already say so in
 * their own words.
 * @returns the parsed value, or which of the two ways it was unusable — the
 *   callers want different consequences from the same fact.
 */
export async function readJsonCapped(
  response: Response,
  cap: number,
): Promise<{ ok: true; value: unknown } | { ok: false; reason: 'too-large' | 'not-json' }> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > cap) return { ok: false, reason: 'too-large' }
  const bytes = await readCappedBody(response, cap)
  if (bytes === null) return { ok: false, reason: 'too-large' }
  // Non-fatal decoding: an invalid sequence becomes U+FFFD rather than
  // throwing, and JSON.parse then reports it as the malformed body it is.
  const text = new TextDecoder().decode(bytes)
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    // The only thing JSON.parse throws is a SyntaxError about this text, which
    // is precisely the 'not-json' the caller is being told about.
    return { ok: false, reason: 'not-json' }
  }
}

interface SearchBody {
  objects?: ({ package?: { name?: unknown; maintainers?: unknown; keywords?: unknown } | null } | null)[]
  total?: unknown
}

/**
 * Maximum maintainers read off one search object. The array is
 * registry-controlled and every name in it that passes the grammar is
 * committed to `publisher-state.json` permanently, so the COUNT needs a bound
 * for the same reason {@link PEERS_MAX_COUNT} does: one page is capped only by
 * {@link MAX_SEARCH_BODY_BYTES}, which admits on the order of 300,000
 * usernames of a realistic length, and `mergePublishers` never removes.
 *
 * 128 is 11.6x the live maximum. Across 1,500 objects sampled over both
 * harvest keywords on 2026-09-09 every one carried a `maintainers` array, the
 * largest held 11, and 1,466 of them held exactly one. This bound exists to
 * refuse a burst, not to trim a real list, so the tail it drops has never
 * existed — and if one ever shows up, the loss is the tail of one package's
 * owner list, silent for the same reason a dropped peer name is.
 */
export const MAINTAINERS_MAX_COUNT = 128

/**
 * The usernames one search object's `package` names, filtered to what may be
 * put in a query. Dropping is right rather than throwing: a malformed
 * maintainer costs one publisher cell, while the window and the refinement
 * cells still enumerate the package itself.
 *
 * The argument is `object.package`, NOT the search object: a search object is
 * `{ package, score, searchScore }` and holds no `maintainers` of its own, so
 * handing one over answers `[]` with no error anywhere — a silently halved
 * partition and a green build. Nor is it a packument, which spells the field
 * `maintainers[].name`; that is why {@link publisherOf} reads a different key,
 * and why swapping the two answers `[]` against real data with every test
 * still passing.
 */
export function maintainersOf(pkg: unknown): string[] {
  if (typeof pkg !== 'object' || pkg === null) return []
  const raw = (pkg as { maintainers?: unknown }).maintainers
  if (!Array.isArray(raw)) return []
  const out = new Set<string>()
  for (const entry of raw.slice(0, MAINTAINERS_MAX_COUNT)) {
    if (typeof entry !== 'object' || entry === null) continue
    const username = (entry as { username?: unknown }).username
    if (isMaintainerName(username)) out.add(username)
  }
  return [...out]
}

/**
 * Maximum keywords read off one search object, for the same reason as {@link
 * MAINTAINERS_MAX_COUNT}: the array is registry-controlled and one page is
 * bounded only by {@link MAX_SEARCH_BODY_BYTES}, which admits far more entries
 * than any real package carries.
 */
export const KEYWORDS_MAX_COUNT = 128

/**
 * Maximum length of one recorded keyword, the other half of the same policy as
 * {@link KEYWORDS_MAX_COUNT}: that bound only ever capped how many entries
 * survive, and left how long any one of them could be unbounded — unlike its
 * siblings `MAINTAINER_MAX_LENGTH` (with {@link MAINTAINERS_MAX_COUNT}, in
 * `publisher-state.ts`) and {@link PEER_NAME_MAX_LENGTH} (with {@link
 * PEERS_MAX_COUNT}), which both pair a count bound with a length bound.
 *
 * Its reach is narrower than those two, and worth stating exactly rather than
 * by analogy: {@link keywordsOf} has two call sites, both in the search
 * paging loop. One fills `HarvestedName.keywords`, which two rules read:
 * `isAtRisk`, so a keyword it returns reaches `atRiskOwners`/`atRiskNameCount`
 * and stops there, and `judgedPins`, which reads only whether the array is
 * empty -- its guard on the evidence a pin is judged by. The other fills the
 * run's `indexedKeywords`, which only `creditAcross` reads, comparing each
 * entry to a harvest keyword. Those return usernames, a count and union
 * membership; no keyword of a package leaves them, and none reaches
 * `plugins.json` or the build report (the axis and coverage lines print the
 * HARVEST keyword, a `HARVEST_KEYWORDS` literal, never a package's own tag).
 * The bound is therefore defence in depth on registry-controlled input held
 * in memory for the length of a run, not a guard on a published byte, and a
 * keyword either bound drops can only go uncredited across keywords, never be
 * credited wrongly.
 * 128 matches the sibling bounds rather than a fresh measurement: no real npm
 * keyword approaches it, so this is a defensive ceiling, not a trim of an
 * observed tail.
 *
 * NOT the same field as `Candidate.keywords`, which `toCandidate` fills from
 * the packument and which does reach the classifier prompt; that one carries
 * no bound of either kind and is not what this constant covers.
 */
export const KEYWORD_MAX_LENGTH = 128

/**
 * The keywords one search object declares. The bytes are already fetched and
 * parsed — the paging loop reads {@link maintainersOf} off this same object —
 * so reading this field costs no request. It is what decides whether a name is
 * reachable by any refinement cell at all, see `atRiskOwners`, and whether a
 * harvest keyword other than the one whose cell served the name may count it,
 * see `creditAcross` in {@link searchByKeywords}.
 */
export function keywordsOf(pkg: unknown): string[] {
  if (typeof pkg !== 'object' || pkg === null) return []
  const raw = (pkg as { keywords?: unknown }).keywords
  if (!Array.isArray(raw)) return []
  const out = new Set<string>()
  for (const entry of raw.slice(0, KEYWORDS_MAX_COUNT)) {
    if (typeof entry === 'string' && entry.length > 0 && entry.length <= KEYWORD_MAX_LENGTH) out.add(entry)
  }
  return [...out]
}

/**
 * A 200 whose body is not JSON: an edge answering in npm's place, not npm's
 * answer. Page 13 of `keywords:dsh-plugin` once came back as
 * `<!doctype html>`, and the change feed's reads ask again for the same
 * thing from the same registry (`getJson` in npm-feed.ts), so
 * {@link fetchSearchBody} asks again too.
 */
class EdgeAnswerError extends Error {}

/**
 * An ANSWER this module built: a non-ok status, a body over its cap, a total
 * that is no count. Never retried, and — unlike a transport failure — never
 * matched against {@link TRANSPORT_FAILURE_TEXT}: those messages quote the
 * query, and a maintainer named `epipe` would otherwise turn a 503 into a
 * retry the moment a probe carries one.
 */
class SearchAnswerError extends Error {}

/**
 * Parse one search response, naming the query on a body that is not JSON.
 * Observed live: page 13 of `keywords:dsh-plugin` answered 200 with
 * `<!doctype html>`, and the bare `SyntaxError` named no keyword.
 */
async function readSearchBody(response: Response, query: string, from: number): Promise<SearchBody> {
  // A deadline is not a malformed body — and this module is where the deadline
  // is built, so a wrong reason here is the one an operator is least likely to
  // doubt. readJsonCapped lets a FetchTimeoutError through untouched.
  const read = await readJsonCapped(response, MAX_SEARCH_BODY_BYTES)
  if (!read.ok) {
    // Over-cap THROWS on this path. An unusable search page is the whole
    // candidate set, and reading it as empty is indistinguishable from an
    // empty ecosystem; an unusable packument is one package, and gets a row.
    if (read.reason === 'too-large') {
      throw new SearchAnswerError(`npm search for ${query} at from=${from} answered a body larger than ${MAX_SEARCH_BODY_BYTES} bytes, which no search page can legitimately produce`)
    }
    throw new EdgeAnswerError(`npm search for ${query} at from=${from} answered 200 with a body that is not JSON`)
  }
  const parsed = read.value
  // `null` parses without throwing and satisfies the `SearchBody` cast
  // structurally, so the try/catch above never fires and `body.total` in the
  // caller throws `Cannot read properties of null` instead — a bare TypeError
  // naming no keyword, which is the very failure this function exists to
  // prevent. Named here, where the query is still in scope.
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`npm search for ${query} at from=${from} answered 200 with a body that is not a search response`)
  }
  return parsed as SearchBody
}

/**
 * One search response's `total`, refused unless it is a count of packages.
 *
 * `typeof total === 'number'` was the whole check, and it admits values that
 * silently disable every guard downstream. A NEGATIVE total makes the coverage
 * floor `min(total, after)` negative, so `forKeyword.size < required` is false
 * however little the harvest found: `{"total": -1, "objects": []}` for both
 * keywords returned an EMPTY name list with a green build — the zero-name
 * harvest with no error that the floor exists to refuse, and the same outcome
 * the backup-registry rule at {@link searchByKeywords} is written against.
 * `Infinity` (which is what `1e999` parses to) and a fractional total are the
 * same class: JSON has no integer type, neither value is a count, and
 * Infinity used to partition every keyword and then blame PARTITION_KEYWORDS
 * for not splitting a cell that never existed.
 * @param stake - what cannot be decided without the number. The two callers
 *   read the same field for different reasons, and each says its own.
 */
function readTotal(body: SearchBody, query: string, from: number, stake: string): number {
  const total = body.total
  if (typeof total !== 'number') {
    throw new SearchAnswerError(`npm search for ${query} at from=${from} answered no total; ${stake}`)
  }
  if (!Number.isInteger(total) || total < 0) {
    throw new SearchAnswerError(`npm search for ${query} at from=${from} answered total=${total}, which is not a count of packages; ${stake}`)
  }
  return total
}

/**
 * Attempts at one search request that gets no usable answer: our deadline,
 * before the headers or mid-body; a connection the network dropped (undici's
 * `TypeError`); or a 200 whose body is not JSON, an edge answering in npm's
 * place ({@link EdgeAnswerError}). Three, then the request throws, naming its
 * query and page.
 *
 * The WAITS between them are `RETRY_BASE_DELAY_MS` and then twice that for a
 * dropped connection or an edge answer. After a deadline there is no wait: the
 * deadline was the wait, and no rate-limit signal is left to honour, so the
 * motivating stall costs three back-to-back deadlines rather than the two
 * waits the backoff would add on top.
 *
 * The search is the one npm read with nothing to fall back on. A packument
 * fails over to the backup registry, and one that still fails is a
 * `fetch-failed` row the next build retries. The search never receives a
 * backup, because registry.npmmirror.com answers `keywords:` with
 * `{"objects":[],"total":0}` (the authority spec's 2026-09-03 amendment to
 * the failover borrowing), and each page of it is part of the whole
 * candidate set. So one stalled request ended the run: on 2026-10-21 a single
 * 30-second stall stopped Classify in PR #107's dry run, and the whole
 * message was `registry request exceeded 30000ms`, which names no query.
 *
 * Bounded, and loud at the bound. On every path that stops the run, a request
 * that keeps failing costs three attempts before it stops as it did before,
 * and a page read on a later attempt is checked exactly like one read on the
 * first, so nothing downstream can tell a retried page from any other.
 *
 * The bound is attempts, not REQUESTS: each attempt runs through
 * {@link fetchWithFailover}, whose {@link fetchWithRetry} ladder re-asks a 429
 * or a 5xx up to `RETRY_LIMIT` times. A ladder that answers and ends is an
 * answer and stops here (`!response.ok`), but a ladder whose LATER request
 * throws a transport error reaches this retry, so a pathological run can cost
 * three ladders. That is the price of not duplicating the ladder's
 * Retry-After handling here; the population this applies to is the paged
 * search, not the probes ({@link searchTotal}'s callers).
 *
 * ONE attempt for a verification cell (`pageOwnerCell` in
 * {@link searchByKeywords}). Its failure is swallowed: the cell's names are
 * credited unverified and the run goes on. Asking again would add two more
 * deadlines for every owner the change feed's step verifies, up to
 * `FEED_VERIFY_OWNERS` a keyword, to change nothing but that verdict, and a
 * stall that held across those owners would carry the run past its job
 * timeout where it used to publish (PR-1 review, measured: 32 minutes of
 * feed step at 64 stalled owners became 102).
 *
 * ONE attempt for every publisher probe for the same reason at a larger
 * population: `searchTotal` takes the count as a parameter and {@link
 * searchByKeywords}' `probe` passes one.
 *
 * This retry does not ask again for an ANSWER: a non-ok status (a 429 or a
 * 5xx has already been through {@link fetchWithRetry}'s own ladder), a body
 * over its cap, a body that is JSON but no search response, a page with no
 * total. Those are the registry's reply, and the run stops on them by name as
 * before. The change feed's reads draw the same line (`getJson` in
 * npm-feed.ts): a throw or a not-JSON 200 is asked again, a status or an
 * over-cap body is not.
 */
const SEARCH_TRANSPORT_ATTEMPTS = 3

/**
 * The connection failures a proxy or an undici version reports as text rather
 * than as a `TypeError`. Deliberately its own list and not `/network/`: a
 * message has to name a connection failure to be asked again.
 */
const TRANSPORT_FAILURE_TEXT = /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|socket hang up|other side closed|terminated|fetch failed/i

/**
 * Whether a failed attempt is one to ask again: our deadline, the edge
 * answering 200 with something that is not JSON, a `fetch` that threw
 * (undici's `TypeError`), or a proxy that rejected with the connection's own
 * error text — `Error('read ECONNRESET')`, which is no TypeError and was the
 * #107 symptom's spelling on a proxied host (PR-1 review). Anything else is an
 * answer or a fault of ours, and leaves as it came.
 */
function isTransportFailure(error: unknown): error is Error {
  // Our own answer, first: its message quotes the query, and the text match
  // below must never read author-controlled words as a connection failure.
  if (error instanceof SearchAnswerError) return false
  if (error instanceof FetchTimeoutError || error instanceof EdgeAnswerError || error instanceof TypeError) return true
  return error instanceof Error && TRANSPORT_FAILURE_TEXT.test(error.message)
}

/**
 * Fetch and parse one search request, trying again when it fails in transport
 * (see {@link SEARCH_TRANSPORT_ATTEMPTS}). The body read is inside the attempt
 * because a deadline can land mid-body: `fetch` resolves on the headers, and
 * {@link withTimeout} errors the stream that follows with the same
 * {@link FetchTimeoutError}.
 * @param attempts - {@link SEARCH_TRANSPORT_ATTEMPTS}, or one for a request
 *   whose failure the caller swallows.
 * @throws an answer the request got, unchanged; and a request with no usable
 *   answer on its last attempt as an Error naming the query and the page, with
 *   the failure as its `cause`.
 */
async function fetchSearchBody(
  path: string,
  query: string,
  from: number,
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void>,
  token: string | undefined,
  backupRegistry: string | undefined,
  timeoutMs: number,
  attempts: number,
): Promise<SearchBody> {
  /** What each attempt failed with, so the message names the deadline that fired as well as the reset that followed it. */
  const failures: string[] = []
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetchWithFailover(path, fetchImpl, sleep, token, backupRegistry, timeoutMs)
      if (!response.ok) throw new SearchAnswerError(`npm search for ${query} at from=${from} failed: ${response.status}`)
      return await readSearchBody(response, query, from)
    } catch (error) {
      // The refusals above, and readSearchBody's own but the edge answer, are
      // plain Errors: an answer, which leaves here as it came.
      if (!isTransportFailure(error)) throw error
      failures.push(error instanceof FetchTimeoutError ? `a deadline fired (${error.message})` : error.message)
      if (attempt >= attempts) {
        // The class is kept where it is one the callers catch: a deadline that
        // outlived every attempt is still this module's deadline, and
        // `searchByKeywords` tells that from a malformed body by class.
        const message = `npm search for ${query} at from=${from} got no usable answer in ${attempt} ${attempt === 1 ? 'attempt' : 'attempts'}: ${failures.join('; ')}`
        const Failed = error instanceof FetchTimeoutError ? FetchTimeoutError : Error
        throw new Failed(message, { cause: error })
      }
      // A deadline has already waited; asking again after it is the retry, and
      // the rate-limit ladder is `fetchWithRetry`'s to pace. Charging the
      // backoff here as well would add two seconds to every stalled request.
      if (!(error instanceof FetchTimeoutError)) await sleep(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1))
    }
  }
}

/**
 * Read one query's `total` with a single-object request.
 * @throws when the request fails, or {@link readTotal} refuses the answer — a
 *   malformed probe must not read as an empty keyword: {@link
 *   partitionKeyword} and the coverage check in {@link searchByKeywords} both
 *   trust this number, and a silent 0 disables both, as does a negative one.
 */
async function searchTotal(
  cell: Cell,
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void>,
  token: string | undefined,
  backupRegistry: string | undefined,
  timeoutMs: number,
  attempts: number,
): Promise<number> {
  const query = cellQuery(cell)
  const path = `-/v1/search?text=${encodeURIComponent(query)}&size=1&from=0`
  const body = await fetchSearchBody(path, query, 0, fetchImpl, sleep, token, backupRegistry, timeoutMs, attempts)
  return readTotal(body, query, 0, "a keyword's size cannot be measured without it")
}

/**
 * Per-attempt bound on a registry request. A stalled connection fails over
 * to the backup registry instead of hanging the build — the hub's
 * stall-detection borrowing, in its read-only form (the install path still
 * runs through the user's own pnpm and registry config).
 */
const REQUEST_TIMEOUT_MS = 30_000

/** A request that outlived its deadline; a failover trigger. Exported so the
 * other three network modules can classify their own stalls the same way. */
export class FetchTimeoutError extends Error {}

/**
 * A keyword's count judged short by one of the coverage checks that close
 * {@link searchByKeywords}' judgement of it: the window bound, unpartitioned
 * or partitioned; the recovery-rate floor; the residual cap.
 *
 * A failure, not a measurement gap. The keyword was paged, credited, fed and
 * re-probed, and it reported its publisher axis, before the check ran. So
 * the search holds this error until every keyword has done the same, and a
 * run that fails on it has an axis record for every keyword, which
 * `classify.ts` hands over to be committed (design
 * `docs/design/2026-10-22-publisher-axis-on-a-red-run.md`, section 2). Every
 * other throw, the change feed's disagreement bound included, is a plain
 * `Error` and leaves the search at once.
 */
export class CoverageCheckError extends Error {}

/**
 * The primary registry answered with a 5xx. Carries the status so that once
 * a configured backup has ALSO failed and this becomes the thrown
 * `primaryError`, {@link fetchPackument} can hand that status back and
 * {@link fetchCandidate} report the same "npm registry returned NNN fetching
 * x" phrasing a caller with no backup (or a healthy one) would have seen for
 * the identical status, instead of wrapping it as a generic,
 * invented-sounding transport failure.
 */
class PrimaryStatusError extends Error {
  readonly status: number
  constructor(status: number) {
    super(`npm registry returned ${status}`)
    this.status = status
  }
}

function registryUrl(registry: string, path: string): string {
  return `${registry.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

/**
 * Wrap a fetch so that `ms` after the request starts, the request is over:
 * the timer aborts the request's own signal, which both rejects the returned
 * promise during the header phase AND errors an in-flight body stream after
 * it. The deadline covers the WHOLE exchange, not the part before the headers.
 *
 * That distinction is the whole point. `fetch` resolves as soon as the
 * response headers arrive, so the timer this used to clear at that moment
 * bounded the header phase alone: a counterpart answering `200 OK` and then
 * stalling its body left the read running against a controller that would
 * never abort. Measured against a real localhost socket — the wrapper resolved
 * at 62ms and the body was still hanging at 1564ms — and undici's own
 * `bodyTimeout` is inactivity-based, so a slow trickle never trips it either.
 * The timer is therefore left ARMED and `unref`'d: unref so a deadline still
 * pending on a finished request cannot hold the process open, armed so the
 * abort actually arrives. Aborting a request that already completed is a
 * no-op, and `Promise.race` keeps a handler on the loser, so a late abort
 * raises no unhandled rejection.
 *
 * One consequence of the unref, noted rather than chased: in a TEST an unref'd
 * timer is the only thing keeping a stalled request alive, so those tests lean
 * on vitest holding the process open. Production is unaffected — undici holds
 * a ref'd socket for the request the deadline is racing.
 *
 * The abort REASON is the {@link FetchTimeoutError} itself, so a deadline that
 * lands mid-body surfaces at the reader as that same error instance rather
 * than an anonymous abort — which is how a caller tells "our deadline fired"
 * apart from "this body is malformed", a distinction {@link readManifest}'s
 * counterpart in github-client.ts depends on to avoid publishing a permanent
 * verdict for a transient stall.
 *
 * Lives here and is exported because npm-client was the ONLY module passing an
 * AbortSignal. Against a socket that accepts and never writes, npm-client
 * rejected after 2s while github-client was still pending at 8s: the only
 * bound anywhere else was undici's 300s headers timeout, after which the
 * GitHub client's own retry ladder ran three more times, so a stalled GitHub
 * or gateway ended in the six-hour Actions kill with no report, no state
 * commit and no catalog. One wrapper reused by four modules, rather than four
 * copies of it, is what keeps the fourth network module from being the one
 * that forgets.
 *
 * A body large enough to be slow on purpose needs a deadline sized for it:
 * see `TARBALL_REQUEST_TIMEOUT_MS` in github-client.ts, the one path here that
 * reads up to 32 MB.
 * @param subject - names the stalled counterpart in the error message.
 */
export function withTimeout(fetchImpl: typeof fetch, ms: number, subject = 'registry'): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController()
    const expiry = new FetchTimeoutError(`${subject} request exceeded ${ms}ms`)
    const timer = setTimeout(() => controller.abort(expiry), ms)
    timer.unref()
    return await Promise.race([
      fetchImpl(input, { ...init, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(expiry), { once: true })
      }),
    ])
  }
}

/**
 * Fetch a registry path with a backup registry absorbing ONLY
 * unavailability: a network throw, a stalled connection (the per-attempt
 * timeout), or a 5xx. A 4xx answer from the primary is authoritative and is
 * returned as-is — a 404 is never re-litigated against a mirror, and an
 * exhausted 429 reports the throttle rather than quietly switching source.
 * When the backup also fails, the primary's failure is what propagates: a
 * mirror's opinion must never masquerade as npm's.
 *
 * The token reaches {@link REGISTRY} and nowhere else. It is an npmjs.org
 * credential; `NPM_BACKUP_REGISTRY` may be any URL, so forwarding it would
 * hand a third party a Bearer token it was never issued. The backup is a
 * read-only public mirror and needs none.
 *
 * An EMPTY backup registry is disabled, not a registry at the filesystem
 * root: `registryUrl('', 'x')` is `/x`, and the documented disable value (an
 * empty string, build.ts) used to die with `Failed to parse URL` on the first
 * primary failure instead of reporting that failure.
 */
async function fetchWithFailover(
  path: string,
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void>,
  token: string | undefined,
  backupRegistry: string | undefined,
  timeoutMs: number,
): Promise<Response> {
  const timed = withTimeout(fetchImpl, timeoutMs)
  const backup = backupRegistry === undefined || backupRegistry.trim() === '' ? undefined : backupRegistry
  let primary: Response | null = null
  let primaryError: unknown = undefined
  try {
    primary = await fetchWithRetry(registryUrl(REGISTRY, path), timed, sleep, token)
    if (primary.ok || primary.status < 500) return primary
    primaryError = new PrimaryStatusError(primary.status)
  } catch (error) {
    primaryError = error
  }
  if (backup === undefined) {
    // No backup configured: behave exactly as before — the 5xx response
    // returns to the caller (whose contextual error names the keyword), a
    // network throw propagates.
    if (primary !== null) return primary
    throw primaryError
  }
  let backupResponse: Response
  try {
    backupResponse = await fetchWithRetry(registryUrl(backup, path), timed, sleep, undefined)
  } catch {
    // The backup itself is unreachable or stalled past its own timeout.
    // Whatever it threw is not what the caller hears: the doc comment above
    // promises the primary's failure is what propagates, so primaryError —
    // never the backup's own error — is what gets thrown.
    throw primaryError
  }
  if (!backupResponse.ok) throw primaryError
  return backupResponse
}

/**
 * Bound on HTTP 429 retries per request. npm rate-limits aggressively by IP,
 * and a CI runner shares its egress IP with every other tenant, so a single
 * 429 must not fail the daily publish. The retry is bounded: after
 * {@link RETRY_LIMIT} total attempts the last response is returned as-is and
 * the caller reports it the way it reports any other failure.
 *
 * The budget is sized for an IP-level throttle, not a blip. It was 4 attempts
 * over 7s, and on 2026-08-26 two catalog builds died anyway: a burst of pushes
 * ran the full harvest repeatedly from the same runner IP pool, npm throttled
 * the search endpoint, and seven seconds of backoff never outlives that. Five
 * delays of 2/4/8/16/32s give the limit ~62s to clear — still bounded, still
 * loud when npm is genuinely unavailable rather than merely annoyed.
 *
 * Note that a token does not exempt the search endpoint: those two builds sent
 * one (see the `token` parameter of {@link fetchWithRetry}) and were throttled
 * regardless, which is consistent with `/-/v1/search` metering by IP. The token
 * still lifts the per-packument limit, which is where most requests go.
 */
const RETRY_LIMIT = 6

const RETRY_BASE_DELAY_MS = 2000
/** Also the clamp on a `Retry-After` the registry sends; npm has answered with
 * values far larger than any build should wait for. */
const RETRY_MAX_DELAY_MS = 60_000

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Fetch one URL with bounded retries on HTTP 429 **and any 5xx**, honoring a
 * Retry-After header when the registry sends one and backing off
 * exponentially otherwise.
 *
 * WHY 5xx SHARES THE 429 LADDER. npm answers a throttled search with either
 * status, and only the 429 was retried here. On 2026-09-10 the publisher probe
 * loop rode out 429s for 57m37s and then met a 503; {@link searchTotal} threw,
 * the catalog published nothing that day, and the one status that was NOT
 * retried is the one that ended the build. A 5xx is the server saying it could
 * not answer this time rather than a verdict about the request, the pause it
 * wants is the pause a 429 wants, and every request this module makes is a
 * GET — so one ladder, not two.
 *
 * This module was the odd one out: `github-stars.ts` has retried
 * `429 || >= 500` on a verbatim copy of this ladder since it was written, and
 * `llm-client.ts` retries the same pair plus a timeout.
 *
 * DELIBERATELY NOT "not ok". A 404 is an answer about the resource and a
 * non-secondary 403 is a decision about the caller; retrying either spends a
 * minute to be told the same thing, and `github-client.ts`'s manifest path
 * reads a bare 404 as its own verdict. `searchRequest` there owns GitHub's
 * secondary-rate-limit 403 separately, and `fetchRobust` retries THROWS — a
 * 5xx is returned, not thrown, so this widening adds one ladder rather than
 * multiplying two.
 *
 * The budget is per REQUEST, so a primary that is persistently 5xx makes every
 * request pay the full ~62s — the same exposure the 429 ladder has always had,
 * and the reason {@link fetchWithFailover} exists. That failover now engages
 * after these retries instead of on the first 5xx, which is the right order
 * for a 503: retrying the primary is what "slow down" asks for, and switching
 * mirrors immediately is not.
 *
 * @param url - the registry URL.
 * @param fetchImpl - the fetch implementation, injected for testing.
 * @param sleep - the delay implementation, injected so tests do not wait.
 * @param token - an optional npm access token, sent as a Bearer header. npm
 *   rate-limits by IP and a CI runner shares its egress IP, so an
 *   unauthenticated search can be throttled before the first request; a
 *   read-only token lifts the limit onto the token instead of the IP.
 * @returns the first response that is neither a 429 nor a 5xx, or the last one
 *   received after the retries are spent.
 */
export async function fetchWithRetry(
  url: string,
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void>,
  token: string | undefined,
): Promise<Response> {
  const init = token === undefined ? undefined : { headers: { Authorization: `Bearer ${token}` } }
  let response = await fetchImpl(url, init)
  for (
    let attempt = 0;
    (response.status === 429 || response.status >= 500) && attempt < RETRY_LIMIT - 1;
    attempt += 1
  ) {
    const retryAfter = Number(response.headers.get('retry-after'))
    const delay = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryAfter * 1000, RETRY_MAX_DELAY_MS)
      : Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS)
    await sleep(delay)
    response = await fetchImpl(url, init)
  }
  return response
}

/** Normalize an npm repository field to a plain https URL. */
function normalizeRepository(value: unknown): string | null {
  const url = typeof value === 'string'
    ? value
    : typeof (value as { url?: unknown } | null)?.url === 'string'
      ? (value as { url: string }).url
      : null
  if (url === null) return null
  return url.replace(/^git\+/, '').replace(/\.git$/, '')
}

/**
 * Maximum number of peer names recorded from one package's manifest.
 * `peerDependencies` keys flow from hostile npm input straight to a published
 * artifact, and the object carries no size limit of its own: a manifest
 * declaring thousands of them would bloat every published `plugins.json` and
 * force each reader's host to attempt that many peer resolutions on every
 * catalog load. The excess is dropped, never rejected — an author's oversized
 * manifest costs them the tail of the list, not the listing.
 *
 * These two bounds MULTIPLY, and their product was the largest thing in a
 * published entry. Measured through gate.ts's own serializer: 200 names of
 * 214 characters is 45,239 bytes of `plugins.json`, which is 3.68x
 * `ENTRY_PAYLOAD_MAX_BYTES` — the budget for an ENTIRE entry — so this one
 * field set the per-entry ceiling for every other. Against the published
 * catalog of 2026-09-04, 9,422 entries, the largest peers list any listed
 * package declares is 58 names of at most 50 characters, which serializes to
 * 3,635 bytes. 200 x 214 was bounding nothing that exists.
 *
 * 128 is 2.2x the largest real list and drops no peer any listed package
 * declares today. At 128 x 128 the block is 17,959 bytes — still ABOVE the
 * 12 KiB entry budget, and that is not an oversight: a field bound says what
 * one value may look like, the budget says what a whole entry may cost, and a
 * package maxing out every field at once is refused entirely. The two are
 * deliberately not jointly satisfiable. At real sizes they never meet — the
 * budget admits ~188 peer names of 50 characters, 3.2x the live maximum.
 */
export const PEERS_MAX_COUNT = 128

/**
 * Maximum length of one recorded peer name. Each of the {@link
 * PEERS_MAX_COUNT} names reaches every reader's `plugins.json` verbatim.
 * Dropped rather than rejected, the same policy the count cap states: an
 * oversized manifest costs the author the tail of the list, not the listing.
 *
 * This was 214 — npm's own name limit — and that rationale is retired rather
 * than mislaid. It was never a grammar check: a `peerDependencies` key is an
 * arbitrary JSON key, this filter only ever measured its length, and 214
 * admitted 214 emoji as readily as a package name. What it did do was
 * multiply by {@link PEERS_MAX_COUNT} into the 45,239-byte block described
 * there, and the longest peer name in the live catalog is 50 characters.
 * 128 is 2.56x that.
 *
 * The consequence, stated rather than buried: a peer name of 129 to 214
 * characters is legal on npm and is now DROPPED. None has ever been observed,
 * and the loss is the tail of one list — silent, like every other drop this
 * field makes, because no rejection code and no published `detail` covers a
 * truncated peers list. If one ever shows up, this bound is what to revisit;
 * `length` here counts UTF-16 code units, so a name's cost in the byte budget
 * is up to six times this number and the byte budget is what actually decides.
 */
export const PEER_NAME_MAX_LENGTH = 128

/**
 * The names of the peers a manifest REQUIRES, in manifest order, bounded by
 * {@link PEER_NAME_MAX_LENGTH} and {@link PEERS_MAX_COUNT}. The one reader for
 * both channels — `toCandidate` here and `projectCandidate` in
 * `github-client.ts` — so an npm package and the repository it came from
 * cannot be recorded under two different rules, after the next re-read:
 * `DECLARATIONS_RULE` (`repo-state.ts`) stamps which rule wrote a github
 * candidate's `peers`, and a stamp that does not match it queues the
 * repository for a re-read, one manifest read per stale candidate, before the
 * two channels agree again. Why an optional peer is left out at all is
 * {@link Candidate.peers}'s to say.
 *
 * A change to what this function returns must bump `DECLARATIONS_RULE`, or a
 * recorded github candidate keeps the old answer — nothing else enforces it.
 *
 * A peer is optional exactly when `peerDependenciesMeta` is a plain object
 * holding the name as an OWN key, whose value is a plain object holding
 * `optional` as an own key set to the boolean `true`. Own keys, not index
 * reads: `constructor` is a legal npm name, and an index read on a plain
 * object answers for `Object.prototype` (release-asset.ts reads its hostile
 * manifests the same way). Anything malformed — a meta that is not an object,
 * an entry that is not one, `optional: "true"`, `optional: 1` — marks nothing
 * optional. The requirement was declared in `peerDependencies`; only an exact
 * qualifier withdraws it, and a malformed meta must never cost a required peer.
 *
 * Optional names go BEFORE the length filter and the count cap, so an optional
 * peer never occupies a slot: capping first would record the list short by
 * however many optional peers sat inside the first {@link PEERS_MAX_COUNT}. A
 * `peerDependencies` that is not a plain object declares none — hostile input,
 * and a malformed field costs the list, never the listing.
 * @param manifest - one version manifest, npm's or a repository's, unvalidated.
 * @returns the required peer names, possibly none.
 */
export function peerNamesOf(manifest: { peerDependencies?: unknown; peerDependenciesMeta?: unknown }): string[] {
  const declared = manifest.peerDependencies
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) return []
  const meta = manifest.peerDependenciesMeta
  const optional = (peer: string): boolean => {
    if (meta === null || typeof meta !== 'object' || Array.isArray(meta) || !Object.hasOwn(meta, peer)) return false
    const entry: unknown = (meta as Record<string, unknown>)[peer]
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry) || !Object.hasOwn(entry, 'optional')) return false
    return (entry as { optional?: unknown }).optional === true
  }
  return Object.keys(declared)
    .filter(peer => !optional(peer))
    .filter(peer => peer.length > 0 && peer.length <= PEER_NAME_MAX_LENGTH)
    .slice(0, PEERS_MAX_COUNT)
}

/**
 * Longest `dsh.compatibility.dsh` range recorded, in UTF-16 code units. A real
 * range is a handful of versions joined by `||`: @xmanrui/dsh-im's five-version
 * list, the longest seen on 2026-09-11, is 78 characters, so this is 3.3x it.
 */
export const COMPATIBILITY_RANGE_MAX_LENGTH = 256

/**
 * Longest profile name recorded, in UTF-16 code units. The real 0.1.5-rc.3
 * shipped templates (`@deepseek-ai/dsh-app-boot`'s `PROFILE_TEMPLATES`) are
 * `acp`, `web`, `headless`, `sdk` and `sdk-minimal` — `tui` is none of them
 * — and the longest is `sdk-minimal` at 11 characters, so 64 is about 5.8x
 * it.
 */
export const PROFILE_NAME_MAX_LENGTH = 64

/**
 * Most profile names recorded from one declaration. Unlike the peers bounds,
 * this and the two length bounds above do not multiply into anything near the
 * per-entry budget. Measured through gate.ts's serializer, a declaration at all
 * three limits at once adds 1,588 bytes to an entry, 12.9% of
 * `ENTRY_PAYLOAD_MAX_BYTES`; @xmanrui/dsh-im's real one adds 179.
 */
export const COMPATIBILITY_PROFILES_MAX_COUNT = 16

/**
 * Read `dsh.compatibility` out of an untrusted manifest's `dsh`, keeping only
 * what is well formed and within bounds. The one reader for both channels, as
 * {@link peerNamesOf} is for peers — and under the same rule: a change to
 * what this function returns must bump `DECLARATIONS_RULE` (`repo-state.ts`),
 * or a recorded github candidate keeps the old answer — nothing else
 * enforces it.
 *
 * Dropped, never rejected, like every other value the harvest bounds on the
 * author's behalf: an over-long range must not cost the listing it came
 * with, and the entry lists exactly as it would have with no declaration at
 * all. A malformed half never costs the other — the author told us
 * something usable, and exactly that much is published — and a field with
 * nothing usable left is ABSENT rather than empty, because an empty object in
 * the artifact would read as a declaration the author did not make. Nothing is
 * parsed: the range is copied verbatim, and whether it is satisfied is decided
 * on the reader's machine (2026-09-01-harness-compatibility §8.2).
 * @param dsh - the manifest's `dsh` value, unvalidated.
 * @returns the declaration, or undefined when nothing in it survives.
 */
export function compatibilityOf(dsh: unknown): Compatibility | undefined {
  if (dsh === null || typeof dsh !== 'object' || Array.isArray(dsh)) return undefined
  const raw = (dsh as { compatibility?: unknown }).compatibility
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const { dsh: range, profiles } = raw as { dsh?: unknown; profiles?: unknown }
  const out: Compatibility = {}
  if (typeof range === 'string' && range.length > 0 && range.length <= COMPATIBILITY_RANGE_MAX_LENGTH) {
    out.dsh = range
  }
  if (Array.isArray(profiles)) {
    const kept = profiles
      .filter((profile): profile is string => typeof profile === 'string' && profile.length > 0 && profile.length <= PROFILE_NAME_MAX_LENGTH)
      .slice(0, COMPATIBILITY_PROFILES_MAX_COUNT)
    if (kept.length > 0) out.profiles = kept
  }
  return out.dsh === undefined && out.profiles === undefined ? undefined : out
}

/**
 * Longest range recorded for one harness peer ({@link dshPeersOf}), in UTF-16
 * code units — the same figure as {@link COMPATIBILITY_RANGE_MAX_LENGTH}, for
 * the same kind of value: a semver range a human wrote. A real one is a caret
 * range of a dozen characters.
 */
export const DSH_PEER_RANGE_MAX_LENGTH = 256

/**
 * The manifest's peers on the harness itself — `@deepseek-ai/dsh` and every
 * `@deepseek-ai/dsh-*` — with their ranges verbatim, in manifest order, or
 * undefined when it declares none.
 *
 * This is what dsh 0.1.7 judges an install by (app-boot
 * `evaluatePluginCompatibility`, design 2026-09-26-dsh-017-readiness, B1), so
 * it keeps exactly what that check reads, including two things
 * {@link peerNamesOf} drops: an OPTIONAL peer, because dsh ignores
 * `peerDependenciesMeta`, and an EMPTY range, which dsh reads as
 * unsatisfiable. The reader's machine decides whether a range holds, with the
 * dsh that runs there; nothing is parsed here.
 *
 * Bounded by {@link PEERS_MAX_COUNT}, {@link PEER_NAME_MAX_LENGTH} and
 * {@link DSH_PEER_RANGE_MAX_LENGTH}, and dropped, never rejected, like every
 * other declaration the harvest bounds. A dropped peer can only HIDE a
 * refusal, never invent one: dsh refuses when any harness peer fails, so a
 * shorter record fails no more often — which is the direction the shop, which
 * disables an install on this record, can afford to be wrong in. A range that
 * is not a string records nothing for its peer: dsh throws on such a range
 * whatever its name, so that install is refused at the reader's end, where
 * the shop reports dsh's own words. The name filter is also what keeps the
 * output safe to build as a plain object: no key outside the harness scope,
 * `__proto__` included, is ever written.
 *
 * The one reader for both channels: `toCandidate` here and, since
 * `DECLARATIONS_RULE` 2, the declarations writer in `github-client.ts`, which
 * records it beside the manifest's own version (design
 * 2026-09-28-bundle-components-and-github-peers, section 6.1). So it is under
 * the rule {@link peerNamesOf} states: a change to what this returns must bump
 * `DECLARATIONS_RULE` (`repo-state.ts`), or a recorded github candidate keeps
 * the old answer; nothing else enforces it.
 * @param manifest - one version manifest, npm's or a repository's, unvalidated.
 * @returns the harness peers and their ranges, or undefined when there are none.
 */
export function dshPeersOf(manifest: { peerDependencies?: unknown }): Record<string, string> | undefined {
  const declared = manifest.peerDependencies
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) return undefined
  const out: Record<string, string> = {}
  let kept = 0
  for (const [name, range] of Object.entries(declared)) {
    if (kept === PEERS_MAX_COUNT) break
    if (name !== '@deepseek-ai/dsh' && !name.startsWith('@deepseek-ai/dsh-')) continue
    if (name.length > PEER_NAME_MAX_LENGTH) continue
    if (typeof range !== 'string' || range.length > DSH_PEER_RANGE_MAX_LENGTH) continue
    out[name] = range
    kept += 1
  }
  return kept === 0 ? undefined : out
}

/**
 * The manifest's own `engines.dsh` range, verbatim, or undefined when it
 * declares none.
 *
 * dsh 0.2.1's rule reads this field BEFORE the harness peers and, when it is
 * present, never looks at them: `unmetRequirements` in
 * `@deepseek-ai/dsh-app-boot/lib/index.js` returns on an own `engines.dsh` key
 * (read 2026-11-02). So a catalog that publishes peers alone predicts a
 * refusal dsh will not raise, and misses one it will — which is why this
 * field exists rather than being derived from `dshPeers`.
 *
 * Bounded by {@link DSH_PEER_RANGE_MAX_LENGTH}, the same figure a peer range
 * gets, because dsh hands both to the same `semver.satisfies`. The value is
 * NOT trimmed: dsh tests `range.trim() !== ''` and reads a blank range as
 * unsatisfiable, so a blank one is published as it is and the card quotes it
 * (present.ts's `refusedPeersText`) rather than silently dropping the one
 * declaration that decides the verdict. A non-string drops the field: dsh
 * throws on that manifest instead of refusing it, and a throw is not a
 * prediction this catalog can carry.
 * @param manifest - one version manifest, npm's or a repository's, unvalidated.
 */
export function enginesDshOf(manifest: { engines?: unknown }): string | undefined {
  const engines = manifest.engines
  if (engines === null || typeof engines !== 'object' || Array.isArray(engines)) return undefined
  if (!Object.hasOwn(engines, 'dsh')) return undefined
  const range = (engines as Record<string, unknown>).dsh
  if (typeof range !== 'string' || range.length > DSH_PEER_RANGE_MAX_LENGTH) return undefined
  return range
}

/**
 * Maximum runtime dependencies this catalog records for one entry. A count,
 * not a list: the label answers "how much does this drag in", and the names
 * are already one click away on npm. No live manifest approaches this —
 * sampled 2026-11-02, the heaviest of 40 live `dsh-plugin` packages declares
 * 41 — so the bound is a shape guarantee, not a policy.
 */
export const DEPENDENCIES_MAX_COUNT = 999

/**
 * How many runtime `dependencies` one manifest declares, or undefined when it
 * declares none or the field is not a plain object.
 *
 * `dependencies` and nothing else: `devDependencies` never install, and
 * `peerDependencies` are the harness's own and already published as
 * `dshPeers`. Optional and bundled dependencies are counted like any other
 * because npm installs them.
 * @param manifest - one version manifest, npm's or a repository's, unvalidated.
 */
export function dependencyCountOf(manifest: { dependencies?: unknown }): number | undefined {
  const declared = manifest.dependencies
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) return undefined
  const count = Object.keys(declared).length
  if (count === 0 || count > DEPENDENCIES_MAX_COUNT) return undefined
  return count
}

/** How many command names one entry may publish. A package with more is a
 * toolchain, not a plugin, and the shelf's detail row is one line. */
export const BIN_MAX_COUNT = 3

/** Longest published command name. Real ones are the package's own name,
 * whose npm bound is 214; this is tighter because the row is prose. */
export const BIN_NAME_MAX_LENGTH = 48

/**
 * The command names a manifest's `bin` declares, in declaration order,
 * deduplicated and bounded by {@link BIN_MAX_COUNT} and
 * {@link BIN_NAME_MAX_LENGTH}, or undefined when it declares none.
 *
 * This is the one install surface a manifest states outright: a name here is
 * an executable on `PATH` after the install. It is a FACT, never a permission
 * verdict — the catalog says a command appears and says nothing about what
 * the command does (design 2026-11-02-market-borrowings §3).
 *
 * `bin` is a string or an object in the wild. A string means npm links the
 * command under the package's own name, which is why `packageName` is
 * required for that form; an object's keys are the names. `undefined` for
 * anything else, and for a name that is blank or over the length bound — a
 * dropped name costs the row, never the listing.
 * @param manifest - one version manifest, npm's or a repository's, unvalidated.
 * @param packageName - the manifest's own name, for the string form.
 */
export function binNamesOf(manifest: { bin?: unknown }, packageName: string | undefined): string[] | undefined {
  const declared = manifest.bin
  const candidates: string[] = []
  if (typeof declared === 'string') {
    // A string `bin` names its target, and `npm-normalize-package-bin` keys it
    // by the package name's BASENAME: `@scope/tool` installs `tool`, not
    // `@scope/tool`. Publishing the full name named a command that never
    // appears on PATH — on exactly the scoped packages worth printing.
    if (declared.trim() !== '' && packageName !== undefined) {
      const command = packageName.slice(packageName.lastIndexOf('/') + 1)
      if (isPublishableBin(command)) candidates.push(command)
    }
  } else if (declared !== null && typeof declared === 'object' && !Array.isArray(declared)) {
    // The object form's keys are the command names, and a non-string target is
    // a link npm never makes, so it is not a command either.
    for (const [name, target] of Object.entries(declared)) {
      // Basenamed, as the string form is: a key like `cli/tool` links `tool`.
      const command = name.slice(name.lastIndexOf('/') + 1)
      if (typeof target === 'string' && isPublishableBin(command)) candidates.push(command)
    }
  }
  const kept: string[] = []
  for (const name of candidates) {
    if (kept.length === BIN_MAX_COUNT) break
    if (!kept.includes(name)) kept.push(name)
  }
  return kept.length === 0 ? undefined : kept
}

/** Whether one `bin` value or key is a name this catalog publishes. */
function isPublishableBin(name: string): boolean {
  return name.trim() !== '' && name.length <= BIN_NAME_MAX_LENGTH
}

/**
 * Whether a manifest declares a script npm or pnpm would run at install time
 * (design 2026-11-04-borrowings-round-4 §2): `preinstall`, `install` or
 * `postinstall`. A boolean, because the sheet asks "will this run code on my
 * machine" and the script body is npm's to keep, not ours to publish.
 *
 * pnpm 10 and newer refuse to run these unless the profile allows them, so the
 * fact is what explains a plugin that installs and then does nothing — the
 * npm twin of the `requires-build` refusal on the github channel. It is a
 * declaration, never a verdict: a script can be `node-gyp rebuild` or
 * `echo hi`.
 *
 * Own keys only: `constructor` is a legal script name and an index read on a
 * plain object answers for `Object.prototype`. Any value counts, including a
 * non-string, because npm would try to run whatever the manifest holds.
 * @param manifest - one version manifest, npm's or a repository's, unvalidated.
 */
export function declaresInstallScripts(manifest: { scripts?: unknown }): boolean {
  const scripts = manifest.scripts
  if (scripts === null || typeof scripts !== 'object' || Array.isArray(scripts)) return false
  return ['preinstall', 'install', 'postinstall'].some(name => Object.hasOwn(scripts, name))
}

/**
 * Project one npm packument into a candidate.
 * @param packument - the parsed registry document for one package.
 * @returns the candidate, or null when the document names no usable latest version.
 */
/**
 * The npm account behind one package: the account npm recorded for this
 * version when it is one of the package's maintainers, otherwise the first
 * maintainer.
 *
 * `_npmUser` alone is not an identity. Measured on 250 live catalog entries,
 * 30 report it as the literal string "GitHub Actions" — the trusted-publisher
 * path, which the better-run projects use. Naming that would tell a reader
 * nothing, and it would read backwards: the original `@nanmicoder/dsh-agent-
 * teams` publishes from CI while the clone `dsh-agent-squad` was pushed by
 * hand, so the clone would be the side showing a human. Requiring the value
 * to be a maintainer keeps it an account someone owns, and the fallback keeps
 * an answer for the CI case. 246 of those 250 have exactly one maintainer.
 */
function publisherOf(maintainers: unknown, npmUser: unknown): string | undefined {
  const names = Array.isArray(maintainers)
    ? maintainers
      .map(m => (m !== null && typeof m === 'object' ? (m as { name?: unknown }).name : m))
      .filter((n): n is string => typeof n === 'string')
    : []
  if (typeof npmUser === 'string' && names.includes(npmUser)) return npmUser
  return names[0]
}

/**
 * The declared license as a string, from any spelling npm actually serves.
 *
 * The current field is an SPDX string, but the registry still carries the two
 * legacy forms — `license: { type, url }` and `licenses: [{ type, url }]` —
 * which npm publishes with a warning rather than a refusal. Reading only the
 * string form told those authors "Declares no license.", a published reason
 * that was simply false (audit A-7).
 * @param license - the manifest `license` value, unvalidated.
 * @param licenses - the manifest `licenses` value, unvalidated.
 * @returns the license identifier, or null when nothing declares one.
 */
function normalizeLicense(license: unknown, licenses: unknown): string | null {
  if (typeof license === 'string') return license.trim() === '' ? null : license
  if (license !== null && typeof license === 'object' && !Array.isArray(license)) {
    const type = (license as { type?: unknown }).type
    if (typeof type === 'string' && type.trim() !== '') return type
  }
  if (Array.isArray(licenses)) {
    for (const item of licenses) {
      if (typeof item === 'string' && item.trim() !== '') return item
      if (item !== null && typeof item === 'object') {
        const type = (item as { type?: unknown }).type
        if (typeof type === 'string' && type.trim() !== '') return type
      }
    }
  }
  return null
}

export function toCandidate(packument: unknown): Candidate | null {
  // `null` is legal JSON, so a 200 whose whole body is those four bytes
  // parses cleanly and arrives here — and every property read below the cast
  // throws a TypeError on it. Checked before the cast rather than after it:
  // the cast is a claim about shape that `null` satisfies structurally and
  // not in fact. Anything that is not an object shape can carry no name, so
  // it projects to no candidate, the same as a packument naming no latest
  // version — one author-readable `fetch-failed` row instead of an aborted
  // harvest. github-client's twin projection took this guard on this branch
  // after a real public repository served exactly that body; a throw HERE is
  // worse, because fetchPackument's catches wrap the transport and the JSON
  // parse but not the projection, so it rejects the harvest pool's
  // Promise.all and neither build.ts nor classify.ts has an outer catch. The
  // Array clause is belt-and-braces: an array's `.name` is undefined and would
  // be rejected below anyway — it is here so the guard reads as "not an object
  // shape" rather than as a null check that happens to suffice today.
  if (typeof packument !== 'object' || packument === null || Array.isArray(packument)) return null
  const doc = packument as {
    name?: unknown
    'dist-tags'?: { latest?: unknown }
    maintainers?: unknown
    time?: Record<string, unknown>
    versions?: Record<string, {
      dist?: { integrity?: unknown; unpackedSize?: unknown; tarball?: unknown }
      license?: unknown
      licenses?: unknown
      repository?: unknown
      deprecated?: unknown
      description?: unknown
      keywords?: unknown
      _npmUser?: { name?: unknown }
      peerDependencies?: unknown
      peerDependenciesMeta?: unknown
      engines?: unknown
      dependencies?: unknown
      bin?: unknown
      scripts?: unknown
      icon?: unknown
      exports?: unknown
      dsh?: { bundle?: unknown; catalog?: unknown }
    }>
  }
  const name = doc.name
  const version = doc['dist-tags']?.latest
  if (typeof name !== 'string' || typeof version !== 'string') return null
  const manifest = doc.versions?.[version]
  // The same input class, one level down: `"versions": {"1.2.0": null}` is
  // legal JSON, it passes an `=== undefined` check, and `manifest.dist` then
  // throws. A version entry that is not an object shape carries no manifest,
  // so it names no usable latest version — and a hollow candidate built from
  // one would reach the gate to be rejected for a license and a repository it
  // was never asked for, which is a misattributed reason in a published
  // report.
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) return null
  const publishedAt = doc.time?.[version]
  return {
    name,
    version,
    integrity: typeof manifest.dist?.integrity === 'string' ? manifest.dist.integrity : null,
    publishedAt: typeof publishedAt === 'string' ? publishedAt : null,
    repository: normalizeRepository(manifest.repository),
    license: normalizeLicense(manifest.license, manifest.licenses),
    deprecated: isDeprecated(manifest.deprecated),
    // Absent unless npm carries text for it: the row quotes the author, and a
    // bare `true` has nothing to quote (design 2026-09-26-market-borrowings §8.2).
    ...(() => {
      const message = deprecationMessageOf(manifest.deprecated)
      return message === undefined ? {} : { deprecationMessage: message }
    })(),
    hasBundle: manifest.dsh?.bundle !== undefined,
    catalog: manifest.dsh?.catalog ?? null,
    description: typeof manifest.description === 'string' ? manifest.description : null,
    keywords: Array.isArray(manifest.keywords)
      ? manifest.keywords.filter((k): k is string => typeof k === 'string')
      : [],
    // The account name only: npm carries an address beside it and our
    // artifact has no use for republishing that (see Candidate.publisher for
    // why an account and not `author`).
    ...(() => {
      const publisher = publisherOf(doc.maintainers, manifest._npmUser?.name)
      return publisher === undefined ? {} : { publisher }
    })(),
    peers: peerNamesOf(manifest),
    // Bounded HERE rather than at the gate, and dropped rather than rejected:
    // the shelf shows this figure and nothing decides on it, so a packument
    // carrying `"unpackedSize": "big"`, a fraction, or a negative loses its
    // size label and keeps its listing. `Number.isSafeInteger` is the whole
    // bound — it refuses NaN, Infinity, fractions and anything past 2^53,
    // which is every value that could reach the artifact as a number JSON
    // cannot round-trip. Measured 2026-09-07: 250 of 250 live `dsh-plugin`
    // packages carry one, so the absent branch is for old publishes, not for
    // the common case.
    ...(typeof manifest.dist?.unpackedSize === 'number'
      && Number.isSafeInteger(manifest.dist.unpackedSize)
      && manifest.dist.unpackedSize >= 0
      ? { unpackedSize: manifest.dist.unpackedSize }
      : {}),
    // Absent stays absent, like the size above: most packages declare none,
    // and `compatibilityOf` returns nothing rather than an empty object.
    ...(() => {
      const compatibility = compatibilityOf(manifest.dsh)
      return compatibility === undefined ? {} : { compatibility }
    })(),
    // Absent stays absent here too: most packages peer on no harness package.
    ...(() => {
      const dshPeers = dshPeersOf(manifest)
      return dshPeers === undefined ? {} : { dshPeers }
    })(),
    // The three prepurchase facts (design 2026-11-02-market-borrowings §1–§3).
    // Each is absent rather than empty when the manifest says nothing, so the
    // common case costs no bytes in every reader's `plugins.json`.
    ...(() => {
      const engines = enginesDshOf(manifest)
      return engines === undefined ? {} : { engines }
    })(),
    ...(() => {
      const dependencies = dependencyCountOf(manifest)
      return dependencies === undefined ? {} : { dependencies }
    })(),
    ...(() => {
      const bin = binNamesOf(manifest, name)
      return bin === undefined ? {} : { bin }
    })(),
    ...(declaresInstallScripts(manifest) ? { installScripts: true } : {}),
    // And most declare no icon, which is no key: the `none` read is never
    // stored. The whole manifest goes to the reader, since dsh finds `icon`
    // and the `./icon` export through `exports`. `files` is not consulted: npm
    // packed this tarball by it, so the tarball is the truth and the fetch
    // finds the file or does not. The tarball URL rides only beside a declared
    // icon, because npm writes one for every version and the icon step reads
    // it for nothing else (design 2026-10-23-shop-plugin-icons §4 and §5.2).
    ...(() => {
      const icon = readIconDeclaration(manifest)
      if (icon.kind === 'none') return {}
      const tarball = manifest.dist?.tarball
      return icon.kind === 'declared' && typeof tarball === 'string' ? { icon, distTarball: tarball } : { icon }
    })(),
  }
}

/**
 * What {@link searchByKeywords} measured of one pin's cell during a keyword's
 * run, until `finish` reads its names through the run's harvested records and
 * hands `judgedPins` a {@link PinObservation}. Measurements only: whether any
 * of it is evidence is the pure module's call.
 *
 * - `zero` and `over-window` carry nothing more.
 * - `skipped` carries the total the cell's probe answered and the names of the
 *   owner's the window and refinement cells had served when it was skipped.
 * - `paged` carries every pass, and every name the cell served over them.
 */
type PinSeen =
  | { readonly cell: 'zero' | 'over-window' }
  | { readonly cell: 'skipped'; readonly total: number; readonly names: ReadonlySet<string> }
  | { readonly cell: 'paged'; readonly passes: PinPass[]; readonly names: Set<string> }

/**
 * List every package name carrying one of the harvest keywords: one paged
 * search per keyword, unioned and deduplicated, sorted for determinism.
 *
 * A keyword past {@link SEARCH_WINDOW} is paged as refinement cells (see
 * {@link PARTITION_KEYWORDS}) PLUS the keyword's own reachable window, which
 * stops at the window instead of throwing. The union of the two is then
 * measured against the keyword's own total, re-paged once on a shortfall, and
 * split into conservative window and tail deficits. The two sum to the
 * shortfall exactly and share one per-keyword noise allowance. Larger gaps
 * must satisfy the window bound, recovery floor and residual cap.
 *
 * Every keyword is paged before any is judged (design
 * `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`,
 * section 3.2). Phase one pages every keyword's search cells: window,
 * refinement, oversized and publisher cells. Phase two judges each keyword in
 * turn, and first credits across keywords: a name any search page of the run
 * served joins the keyword's union when that page's object lists the keyword
 * exactly, whichever keyword's cell served it. The coverage line counts those
 * names apart, so a keyword the credit makes whole shows how. The credit
 * decides coverage only, never what is harvested: every name a page served
 * is in the result either way.
 *
 * Harvesting by keyword rather than by name pattern is deliberate: a name
 * pattern is trivially spoofed. A keyword search that cannot complete
 * aborts the harvest — harvesting only the keywords that answered would
 * silently shrink the candidate set, which is indistinguishable from an
 * empty ecosystem.
 * @param fetchImpl - the fetch implementation, injected for testing.
 * @param sleep - the delay implementation, injected so tests do not wait.
 * @param token - an optional read-only npm token; see {@link fetchWithRetry}.
 * @param backupRegistry - accepted, and NEVER passed by a production caller.
 *   registry.npmmirror.com does not implement the `keywords:` qualifier this
 *   search depends on: measured 2026-09-03 it answers
 *   `{"objects":[],"total":0}` for both harvest keywords, and a numeric zero
 *   is not an error — the coverage floor becomes `min(0, 0) = 0` and passes,
 *   so a stalled or 5xx npmjs search would publish a zero-name harvest with a
 *   green build. The failover belongs on {@link fetchCandidate}, where the
 *   integrity hash makes a mirror answer interchangeable. npm-client.test.ts
 *   scans both call sites for this.
 * @returns every matching package name, sorted and deduplicated.
 * @throws when the registry answers with a non-OK status after the 429
 *   retries are exhausted; when a search request gets no usable answer in
 *   {@link SEARCH_TRANSPORT_ATTEMPTS} (a deadline, a dropped connection, a 200
 *   that is not JSON), naming its query and page; when a search page or a total probe answers no
 *   total, or one that is not a whole count of packages; when a keyword's
 *   total is past {@link SEARCH_WINDOW} and no refinement keyword splits it;
 *   when a PARTITION CELL would need a `from` past {@link MAX_SEARCH_FROM}
 *   (the keyword's own window cell stops there instead — that one is expected
 *   not to fit); or, after a second full pass, when the aggregate shortfall
 *   exceeds {@link MAX_SEARCH_SHORTFALL} and coverage is inadequate: the
 *   window deficit exceeds that bound, tail recovery is under {@link
 *   MIN_UNREACHABLE_RECOVERY}, or the tail deficit exceeds {@link
 *   MAX_UNREACHABLE_RESIDUAL}. Those last are a {@link CoverageCheckError},
 *   held until every keyword has finished and reported its publisher axis,
 *   then thrown, one message for each keyword that failed; any other failure
 *   is thrown at once, naming any coverage failure held before it.
 */
export async function searchByKeywords(
  fetchImpl: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = defaultSleep,
  token: string | undefined = undefined,
  backupRegistry: string | undefined = undefined,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
  onShortfall: (shortfall: KeywordShortfall) => void = () => {},
  /**
   * Every maintainer username a page carried, called once per page that had
   * any. The vocabulary is free — the response already holds it — and this is
   * the only way it reaches `publisher-state.json`.
   */
  onPublishers: (usernames: readonly string[]) => void = () => {},
  /**
   * The publisher axis's committed state: the vocabulary prior runs have seen,
   * each keyword's rotation position, and each keyword's pinned set. Passed
   * WHOLE rather than field by field — `probeOrder` takes exactly this shape,
   * and three positional parameters that were destructured by the caller only
   * to be reassembled here is three chances to transpose two `number`s that
   * type-check either way. An empty vocabulary with no pins means the axis is
   * inert and the behaviour is exactly what it was before it existed — which
   * is what makes it safe to land.
   */
  publisherState: PublisherState = { publishers: [] },
  /**
   * The POOL'S PER-KEYWORD TERM, not what any one keyword receives. The run's
   * probes are `this x (keywords that partition)`, split across them by tail
   * — see `allocateProbeBudgets` in `publisher-state.ts`. A lone crossing
   * keyword therefore still gets exactly this, which is what the flat rule
   * this replaced gave every crossing keyword outright.
   */
  publisherProbeBudgetPerKeyword: number = PUBLISHER_PROBE_BUDGET_DEFAULT,
  /**
   * Called once per harvest keyword with what the publisher axis did for it
   * this run. Fires even when the keyword never crosses the window, because
   * `vocabulary`/`atRiskNames`/`pinnedSet` are informative on their own and a
   * caller pinning owners needs every keyword, not only the ones that
   * partitioned.
   */
  onPublisherAxis: (report: PublisherAxisReport) => void = () => {},
  /**
   * The change feed's carriers for this run (spec 2026-10-04, section
   * 4.5): per harvest keyword, each carrier's owner. Credited after the
   * publisher cells, so the axis selects, probes and evicts exactly as
   * before, and after the cross-keyword credit, so a carrier another
   * keyword's page served is not feed-only. Two rules of the axis read the
   * carriers all the same: seeding and earning leave a carrier out, because
   * the feed already credits it and a pin for its owner buys nothing (design
   * 2026-10-20, section 4.1). An empty map -- the default, and what an
   * unavailable feed passes -- is today's harvest exactly.
   */
  feed: FeedInput = NO_FEED,
): Promise<string[]> {
  const publishers = publisherState.publishers
  const seen = new Set<string>()
  /**
   * Every name a search page served this run, under any harvest keyword, to
   * the keywords its object listed: what each keyword's `creditAcross` reads
   * (design `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`,
   * section 3.1). Filled by every `pageCell` call, so by window, refinement,
   * oversized, publisher and verification cells alike, and by nothing else: a
   * probe reads a total, never a page. FIRST observation wins, for the reason
   * `harvested` gives in `pageCell`: every page serving a name carries the
   * same registry record.
   */
  const indexedKeywords = new Map<string, readonly string[]>()
  /**
   * The probes whose failure STOPS the run: the keyword's own total, the
   * partition cells built from it, and the two coverage re-probes. A few dozen
   * requests a run, and the two extra deadlines are only spent when one has
   * already failed — which is the whole point of the retry, and the #107
   * symptom was one stalled request.
   */
  const probe = (cell: Cell): Promise<number> =>
    searchTotal(cell, fetchImpl, sleep, token, backupRegistry, timeoutMs, SEARCH_TRANSPORT_ATTEMPTS)
  /**
   * ONE attempt for every PUBLISHER cell probe. Those are up to
   * `PUBLISHER_PROBE_BUDGET_DEFAULT` per partitioning keyword — roughly 1,600
   * a run — and three attempts each would allow three 30-second deadlines
   * plus waits for every one of them, tens of minutes against a 180-minute
   * job whose kill publishes nothing. The verification carve-out below is the
   * same trade at a smaller population; this is the population that makes it
   * matter (PR-1 review). A probe here that stalls ends the run too, but the
   * population is what makes the retry unaffordable, and a run that reaches
   * this many probes has already spent its budget.
   */
  const probePublisherCell = (cell: Cell): Promise<number> =>
    searchTotal(cell, fetchImpl, sleep, token, backupRegistry, timeoutMs, 1)
  /**
   * Page one query to its answered total, into `into` and into the union.
   * @param pastWindow - what a `from` past {@link MAX_SEARCH_FROM} means here.
   *   `throw` for a partition cell: the partition MEASURED that cell as
   *   fitting, so needing another page says the partition is wrong and a
   *   larger `from` would silently re-serve page 0. `stop` for the keyword's
   *   own window cell, which is expected not to fit — sweeping the reachable
   *   window is the entire job, and ending at the window is the answer, not a
   *   truncation.
   * @returns the total this cell last answered, so a caller can tell a
   *   cell paged in full from one that served short of its own total.
   */
  const pageCell = async (
    cell: Cell,
    into: Set<string>,
    pastWindow: 'throw' | 'stop',
    /**
     * Maintainer username to the DISTINCT package names seen carrying it. A
     * name set, never a counter: the window sweep and a refinement cell serve
     * many of the same names, so occurrences over-count and would let the
     * redundancy filter below skip a cell that really does hold something new.
     * Being a set also makes it idempotent, which matters because `search`
     * runs twice on the retry path.
     */
    tally?: Map<string, Set<string>>,
    /**
     * Where to collect this page's names for the at-risk rule, keyed to one
     * harvest keyword's run and, within it, by package name — `search()`
     * re-runs every cell on the retry path, and a partitioned keyword's
     * publisher cells can re-serve a name its window cell already supplied,
     * so an unkeyed collection would count one name's at-risk observation
     * more than once. Optional so a caller that has no use for it — none yet
     * does, outside `keywordRun` below — pays nothing extra.
     */
    harvested?: Map<string, HarvestedName>,
    /**
     * The request options this cell needs beyond the defaults. An OBJECT, not
     * a sixth positional: `attempts` was the one call that changed it, and the
     * call read `pageCell(..., 'stop', undefined, undefined, 1)` — two
     * unlabelled `undefined`s before the value that mattered (PR-1 review).
     * `attempts` is per request; {@link SEARCH_TRANSPORT_ATTEMPTS} says why a
     * verification cell gets one.
     */
    options: { attempts?: number } = {},
  ): Promise<number> => {
    const query = cellQuery(cell)
    // The last total this cell answered, so a `from` past the cap can tell a
    // cell that genuinely needs a second window from one that merely served
    // short of a total inside it. Unset until the first page arrives; a cell
    // that fails before then has already thrown.
    let answered = Number.POSITIVE_INFINITY
    for (let from = 0; ; from += PAGE_SIZE) {
      if (from > MAX_SEARCH_FROM) {
        // A cell whose OWN total fits inside the window cannot need a page
        // past the cap. Arriving here means the registry served fewer objects
        // than the total it answered — the 249-of-250 page this module
        // documents twice — which is count/paging noise for the shortfall
        // bounds to measure, NOT a partition that fails to split. The old
        // form threw `the partition is wrong` at a keyword with no partition
        // at all: total exactly SEARCH_WINDOW and a 249-object final page is
        // enough, and it is the mirror of the overstated total this harvest
        // already tolerates.
        if (pastWindow === 'stop' || answered <= SEARCH_WINDOW) return answered
        throw new Error(
          `npm search for ${query} needs from=${from}, past the ${MAX_SEARCH_FROM} the registry honors (a larger from silently returns page 0); the partition is wrong`,
        )
      }
      const path = `-/v1/search?text=${encodeURIComponent(query)}&size=${PAGE_SIZE}&from=${from}`
      const body = await fetchSearchBody(path, query, from, fetchImpl, sleep, token, backupRegistry, timeoutMs, options.attempts ?? SEARCH_TRANSPORT_ATTEMPTS)
      // Array-checked, not `?? []`: a non-array `objects` is not iterable
      // and `for…of` would throw on it. An unusable `objects` reads as an
      // empty page, which the coverage check below refuses BY NAME rather
      // than by TypeError. Each element is optional-chained for the same
      // reason: `{"objects":[null]}` is legal JSON, and an entry naming no
      // package is not a package.
      const objects = Array.isArray(body.objects) ? body.objects : []
      // Collected for EVERY cell, not only the over-window one:
      // `keywords:dsh-plugin` is fully enumerable today and contributes
      // maintainers the `deepseek-harness` window never shows — see the
      // second-keyword measurement in PARTITION_KEYWORDS' comment.
      const observed: string[] = []
      for (const object of objects) {
        const found = object?.package?.name
        if (typeof found === 'string') {
          seen.add(found)
          into.add(found)
          // Indexed whichever keyword's cell served it, since another harvest
          // keyword's union may count it (`creditAcross`). Kept apart from
          // `harvested` below, which belongs to one keyword's run and takes
          // that run's first observation, not the whole run's.
          if (!indexedKeywords.has(found)) indexedKeywords.set(found, keywordsOf(object?.package))
        }
        const owners = maintainersOf(object?.package)
        observed.push(...owners)
        // The at-risk rule reads these two fields off the object the loop
        // already holds; `keywordsOf` starts no request. Keyed by name, like
        // `tally` below, so a re-observation of the same package — the retry
        // path, or a publisher cell re-serving a window name — cannot
        // duplicate it. FIRST observation wins rather than last: a name is
        // served many times over one keyword's run (the window sweep, then
        // most of the refinement cells, then the publisher cells, and the
        // whole of `search` twice), and every one of those carries the same
        // registry record, so overwriting rebuilt an identical value — a
        // fresh Set, a spread and an object literal — some fifteen thousand
        // times per keyword to no effect.
        if (typeof found === 'string' && harvested?.has(found) !== true) {
          harvested?.set(found, { keywords: keywordsOf(object?.package), maintainers: owners })
        }
        if (tally !== undefined && typeof found === 'string') {
          for (const owner of owners) {
            let names = tally.get(owner)
            if (names === undefined) {
              names = new Set<string>()
              tally.set(owner, names)
            }
            names.add(found)
          }
        }
      }
      if (observed.length > 0) onPublishers(observed)
      // Stop on the total the registry answered, NEVER on a short page: npm
      // has served a 249-object page of a 600-name result set, and breaking
      // there dropped every later page of that keyword in silence. A
      // missing total cannot be told apart from a truncated page, so it
      // throws rather than defaulting to 0 and ending the cell on whatever
      // page happened to arrive first — live shape: the registry has
      // served a 200 with `<!doctype html>` and a 429 with a 7 KB HTML
      // body on ordinary search pages. The window cell is bounded by the
      // window, never by a page it cannot judge, so this throw applies to it
      // exactly as it does to a partition cell.
      const cellTotal = readTotal(body, query, from, 'a truncated page cannot be told from a complete one')
      answered = cellTotal
      if (objects.length === 0 || from + objects.length >= cellTotal) return answered
    }
  }
  /**
   * Every keyword's partition, measured before ANY of them is paged.
   *
   * Hoisted out of `keywordRun` below for one reason: the probe budget is
   * allocated by demand, and a demand-proportional split cannot be computed
   * from the first keyword's tail alone. It costs no extra request on a run
   * that completes — `partitionKeyword` is still called exactly once per
   * keyword — and on a run that throws while paging the earlier keyword, it
   * has spent the LATER keyword's refinement probes early. A run that throws
   * while JUDGING a keyword has spent far more than that now, and not because
   * of this hoist: both keywords are paged before either is judged (design
   * `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`,
   * section 3.2), so the later keyword's pages are spent on a run that is red
   * either way. The converse is the better half of the trade: a keyword no
   * refinement splits still throws before any keyword pages five thousand
   * names it is about to discard.
   */
  const partitions: { keyword: string; cells: Cell[]; oversized: Cell[]; total: number; partitioned: boolean }[] = []
  for (const keyword of HARVEST_KEYWORDS) {
    partitions.push({ keyword, ...await partitionKeyword(keyword, probe) })
  }
  /**
   * What each keyword may spend on publisher probes. `tail` is the demand
   * signal and it is exactly what `partitioned` is decided on, so a keyword
   * inside the window asks for nothing and is allocated nothing.
   */
  const probeBudgets = allocateProbeBudgets(
    publisherState,
    partitions.map(part => ({ keyword: part.keyword, tail: Math.max(0, part.total - SEARCH_WINDOW) })),
    publisherProbeBudgetPerKeyword,
  )
  /**
   * One harvest keyword's run, in the two halves the phases at the end of
   * this function call (design
   * `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`,
   * section 3.2): `search` pages the keyword's own search cells, and `finish`
   * judges the keyword once every keyword has been searched. The state below
   * is the keyword's own and lives across both halves.
   */
  const keywordRun = (
    { keyword, cells, oversized, total, partitioned }: (typeof partitions)[number],
  ): { search(): Promise<void>; finish(): Promise<void> } => {
    const forKeyword = new Set<string>()
    /**
     * Every name this keyword's run has paged, reduced to what the at-risk
     * rule reads and keyed by package name. Fed by every `pageCell` call
     * below, the window sweep and the publisher cells included, so a name's
     * risk is judged on every keyword it was actually seen carrying rather
     * than only the cells built to look for refinements. Keyed rather than a
     * plain list so the retry path re-running every cell, or a publisher cell
     * re-serving a name its window cell already supplied, observes a name
     * twice without counting it twice.
     */
    const harvested = new Map<string, HarvestedName>()
    // The window cell's own names, kept apart from the union. Without this the
    // "how much of the tail did the cells recover?" arithmetic has to INFER
    // the window's contribution as `min(required, SEARCH_WINDOW)`, which is
    // what the window should have served rather than what it did — so a
    // window that came up short was reported as a partition that failed to
    // cover the tail, blaming the wrong half.
    const windowNames = new Set<string>()
    /** Maintainer to the distinct names the window and refinement cells served
     * for it, which is what the publisher filter measures a cell against. */
    const servedFor = new Map<string, Set<string>>()
    /**
     * What the change feed carries for this keyword, each carrier to its owner
     * (spec 2026-10-04, section 4.5): the one list the feed step, seeding and
     * earning all read. The feed credits a carrier whenever no search cell
     * serves it, so a pin for its owner buys nothing the feed does not already
     * give, and the pins had gone to those owners rather than to the names only
     * a pin can reach (design
     * `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`,
     * sections 1.3 and 4.1). Empty when the feed is unavailable, which leaves
     * seeding and earning what they were before the feed existed.
     */
    const carried: ReadonlyMap<string, string | null> = feed.carriers.get(keyword) ?? new Map<string, string | null>()
    /**
     * The publisher cells worth paging, chosen ONCE. The probes that pick them
     * are the axis's real cost, and `search` runs twice whenever a keyword's
     * residual sends it round again — which for `deepseek-harness` is every
     * run. Re-probing there would double the cost of the axis to buy a second
     * opinion on a question whose answer cannot have changed mid-run.
     */
    let publisherCells: { pinned: Cell[]; rotated: Cell[] } | undefined
    /** How many cells `selectPublisherCells` probed from each half of
     * `probeOrder`'s result, counted as each probe answers. Counted once —
     * selection is memoized below. */
    let pinnedProbed = 0
    let rotatedProbed = 0
    /** Vocabulary positions the rotation walked, which is what the cursor
     * advances by — see `advanceCursor` in `publisher-state.ts`. Not
     * `rotatedProbed`: the walk skips a candidate already pinned, consuming a
     * position without returning one. */
    let stepped = 0
    // A publisher cell IS re-paged when `search` runs again, exactly as a
    // partition cell is, and skipping it to save the requests was tried and
    // reverted the same day (2026-09-18). The saving is real — for
    // `deepseek-harness` the retry runs on every run, so every selected
    // publisher cell costs a second `size=250` request — and the reasoning
    // was that the second pass's delta is 0. That reasoning describes the
    // EXPECTED case and the retry exists for the other one: pass two may
    // serve an object pass one omitted (the documented 249-of-250 page), and
    // for a publisher cell that object is a past-window name nothing else can
    // reach. The run that shipped the skip came up 17 names short of the 14 a
    // build may publish short, against a run an hour earlier that recovered
    // its whole tail. That is not proof — the two runs probed different bands
    // — but a coverage mechanism does not trade coverage for speed on a
    // suspicion. Bring it back only with a measurement of what pass two
    // actually recovers from these cells.
    /** Names credited to a cell's own PAGING (the names `pagePublisherCell`
     * below measures it adding to the union), never to its probe — a probe
     * only proves a cell could supply something, not that it did. */
    let pinnedSupplied = 0
    let rotatedSupplied = 0
    /** Pinned maintainers whose cell answered zero this run, confirmed: one
     * of the ways a pin leaves — see the exit rules on `selectPublisherCells`
     * below. */
    const evicted: string[] = []
    /** Publisher cells whose query is longer than npm's search API accepts,
     * skipped without probing and reported on the axis line. */
    const overLimit: string[] = []
    /**
     * What each probed pin in `probeOrder`'s pinned half showed this run,
     * keyed by maintainer in probe order: what `finish` hands `judgedPins`
     * (pure, `publisher-state.ts`) to decide which pins the run JUDGED (design
     * `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`,
     * §4.2). `selectPublisherCells` records every such pin's cell once,
     * whatever became of it, and `pagePublisherCell` adds each pass of a
     * paged one. Names stay package names until `finish` reads them through
     * `harvested`.
     */
    const pinSeen = new Map<string, PinSeen>()
    /** Rotated maintainers whose cell supplied a name the union lacked and the
     * change feed does not carry, which is what proves a pin worth having
     * (design doc §3's outcome entry, as design 2026-10-20 section 4.1 amends
     * it) — see `search`'s rotated loop. Merged into `seeded` where
     * `onPublisherAxis` is called. */
    const earned: string[] = []
    /**
     * Probe the pinned set first, then the rotation `probeOrder` (pure,
     * `publisher-state.ts`) hands back for this keyword, and keep only the
     * cells that can supply something the union does not already hold.
     *
     * Selection only proves a cell COULD supply something; it makes no
     * pinning decision itself. Only paging proves a cell DID, which is why
     * outcome entry (`earned`, above) is decided in `search`'s paging loop,
     * not here — a cell selected because `cellTotal > served` can still page
     * zero NEW names, when every package it claims was already seen
     * redundantly through the window or another cell.
     *
     * The filter is `cellTotal > served`, and it is the difference between an
     * axis that costs a few thousand probes and one that also pages a few
     * thousand cells twice. Every maintainer in the vocabulary was read off a
     * `keywords:<harvest>` result, so nearly every cell answers non-zero —
     * non-zero is therefore no evidence at all that a cell is worth paging.
     * What IS evidence is the cell claiming more packages than we have already
     * seen from that maintainer: the excess must be somewhere we have not
     * looked, which past the window is exactly where this axis is aimed.
     *
     * It is also why this runs AFTER the window sweep rather than inside
     * `partitionKeyword`, where the refinement cells are built: before the
     * sweep there is nothing to compare a total against. One consequence is
     * worth naming — the publisher axis can no longer rescue a keyword that
     * NO refinement splits, because `partitionKeyword` throws on that before
     * this runs. Both harvest keywords have twenty-odd non-empty refinement
     * cells, so that path is hypothetical, and its message already names the
     * true remedy: the refinement list is out of date.
     *
     * A zero-total cell exits the pinned set here (`evicted`). Past the
     * window that is one of two exits: a pin also leaves when this run JUDGED
     * it and seeding did not name it (design
     * `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`,
     * §4.2), which is why every probed pin's cell is recorded in `pinSeen`,
     * whatever became of it. `judgedPins` decides; this only measures: a
     * skipped cell's total beside the names the window and refinement cells
     * had served its owner, and each pass of a paged one
     * (`pagePublisherCell`). A cell whose query exceeds npm's search text
     * limit is never probed at all: it is recorded in `overLimit` and leaves
     * the pin unprobed and unjudged.
     * Judged is not "supplied nothing": it means the run was served as many
     * of the owner's names as the pin's cell answered -- skipped because the
     * window and refinement cells had served exactly as many, and no more by
     * the end of the run, or paged in full on some pass -- so seeding's
     * silence about its owner is an answer. A pin left unjudged -- a cell
     * over the window, one skipped on a count that disagrees, or one that
     * served short of its own total on every pass -- is left in place for the
     * next run to probe again, exactly as an un-pinned rotated cell is (design
     * doc §3) — a rule evicting on "supplied nothing" would empty the pinned
     * set during exactly the days seeding exists to prepare for.
     */
    const selectPublisherCells = async (): Promise<{ pinned: Cell[]; rotated: Cell[] }> => {
      const pinnedCells: Cell[] = []
      const rotatedCells: Cell[] = []
      const order = probeOrder(publisherState, keyword, probeBudgets[keyword] ?? 0)
      stepped = order.stepped
      /** Record a PIN's cell; a rotated cell is no pin, and nothing judges it. */
      const record = (source: 'pinned' | 'rotated', maintainer: string, seen: PinSeen): void => {
        if (source === 'pinned') pinSeen.set(maintainer, seen)
      }
      for (const [source, users] of [['pinned', order.pinned], ['rotated', order.rotated]] as const) {
        for (const maintainer of users) {
          const cell: Cell = { keywords: [keyword], maintainer }
          // npm's search API refuses a `text=` longer than
          // MAX_SEARCH_TEXT_LENGTH with 400 ERR_TEXT_LENGTH. Such a cell can
          // never be probed; skipping it keeps one long username from ending
          // the run, and recording the owner keeps the skip visible. A skipped
          // pin stays in the pinned set and a skipped rotated cell still
          // advances the rotation (`stepped` came from probeOrder).
          if (cellQuery(cell).length > MAX_SEARCH_TEXT_LENGTH) {
            overLimit.push(maintainer)
            continue
          }
          const cellTotal = await probePublisherCell(cell)
          // Counted as each probe answers, not taken from the plan: the
          // handoff parser holds `judged` to `pinnedProbed`, because a pin is
          // judged only by its own probe, and that check is only as good as
          // the count being one of probes made. A probe that throws ends the
          // run, so in any run that reports, this equals the plan.
          if (source === 'pinned') pinnedProbed += 1
          else rotatedProbed += 1
          if (cellTotal === 0) {
            // Recorded whether or not the second probe confirms it. A zero is
            // never evidence for judging, so an unconfirmed one leaves the pin
            // where it was.
            record(source, maintainer, { cell: 'zero' })
            // CONFIRMED before it evicts, and only the pinned half can evict
            // at all. A zero total is not an error and this module says so
            // elsewhere: `{"objects":[],"total":0}` is what npm serves for a
            // real query against a registry that does not implement the
            // `keywords:` qualifier, and the same search has been observed
            // serving a 249-of-250 page and a 200 carrying `<!doctype html>`.
            // Acting on one sample is the trade design doc §3 refuses — "a
            // stale pin costs one probe per run, a wrong eviction costs the
            // crossing" — because the loss is ONE-WAY for the keyword this
            // axis exists for: a pinned owner's names sit past rank
            // SEARCH_WINDOW, so the window sweep can never put them back into
            // `harvested` and seeding can never name that owner again. The
            // second probe costs one request and only ever on a zero, which
            // is rare by construction: every maintainer in the vocabulary was
            // read off a `keywords:<harvest>` result.
            if (source === 'pinned' && await probePublisherCell(cell) === 0) evicted.push(maintainer)
            continue
          }
          // A publisher cell is bounded by one account's output under one
          // keyword, so it fits the window in every case measured. One that
          // does not is left to the refinement cells rather than throwing: an
          // account with more than SEARCH_WINDOW packages is beyond this
          // axis, not a partition failure.
          if (cellTotal > SEARCH_WINDOW) {
            record(source, maintainer, { cell: 'over-window' })
            continue
          }
          const served = servedFor.get(maintainer)
          if (cellTotal <= (served?.size ?? 0)) {
            // Skipped, as before: the filter pages only a cell claiming more
            // names than the window and refinement cells served its owner.
            // Whether the skip is evidence is `judgedPins`' call, on the total
            // beside what those cells had served the owner when it was skipped
            // and once the last pass has run (`finish`). The names are copied,
            // so the ones the skip was decided on stay apart from any a retry
            // pass serves the owner later.
            record(source, maintainer, { cell: 'skipped', total: cellTotal, names: new Set(served) })
            continue
          }
          record(source, maintainer, { cell: 'paged', passes: [], names: new Set() })
          if (source === 'pinned') pinnedCells.push(cell)
          else rotatedCells.push(cell)
        }
      }
      return { pinned: pinnedCells, rotated: rotatedCells }
    }
    /**
     * Page one selected publisher cell into the union, and measure the pass
     * for the pin the cell belongs to, if it belongs to one. `pinSeen` holds
     * only the pinned half (`selectPublisherCells`' `record`), so a rotated
     * cell's pass is supply and judges nothing.
     *
     * Paged into a set of its own, so the pass can be measured against the
     * total it answered and the names it served told from the union they
     * join.
     * @returns the names this pass added to the union: the cell's supply,
     *   and what outcome entry reads for a rotated cell.
     */
    const pagePublisherCell = async (cell: Cell): Promise<string[]> => {
      const got = new Set<string>()
      const answered = await pageCell(cell, got, 'throw', undefined, harvested)
      const fresh = [...got].filter(name => !forKeyword.has(name))
      for (const name of got) forKeyword.add(name)
      const pin = cell.maintainer === undefined ? undefined : pinSeen.get(cell.maintainer)
      if (pin?.cell === 'paged') {
        pin.passes.push({ answered, served: got.size })
        for (const name of got) pin.names.add(name)
      }
      return fresh
    }
    /** The names `creditAcross` added to the union, which the coverage line
     * reports as `acrossKeywords`. */
    const across = new Set<string>()
    /**
     * Credit across keywords (design
     * `docs/design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md`,
     * section 3.1). A name joins this keyword's union when a search page of
     * this run served it, from any harvest keyword's cell, and that page's
     * object listed this keyword exactly, code unit for code unit. That is a
     * measurement, not an assumption: `keywords:K` counts the packages whose
     * indexed keywords hold K, and the search object carries those same
     * keywords. Exact equality can only under-credit, since npm may also
     * match a case or spacing variant this rule ignores, and the design's
     * measurement found no name it would over-credit (section 1.5).
     *
     * It only ever adds to the union, so running it twice credits nothing
     * twice; `finish` runs it before every feed step, so a credited name is
     * never feed-only. It decides coverage alone: a credited name reaches the
     * candidates because the page that served it already put it in `seen`.
     */
    const creditAcross = (): void => {
      for (const [name, keywords] of indexedKeywords) {
        if (!forKeyword.has(name) && keywords.includes(keyword)) {
          forKeyword.add(name)
          across.add(name)
        }
      }
    }
    /**
     * The change-feed step (spec 2026-10-04, section 4.5). `finish` runs it
     * after `creditAcross`, on the first pass and again after a retry pass's
     * `search`, and it is memoized like `publisherCells`: the first run
     * verifies and credits, and the second re-adds what the first credited
     * and repeats no request.
     *
     * A feed-only name -- one the feed holds and the union does not: no
     * search cell of this keyword served it, and no other keyword's page
     * credited it -- is checked by paging its owner's `keywords:K
     * maintainer:U` cell, because crediting a name npm search does not count
     * would cancel a genuinely missing one in `required - forKeyword.size`.
     * Running after the cross credit keeps a name another keyword's page
     * served out of that check and out of `supplied` (design 2026-10-20,
     * section 3.2). `harvested` is withheld from those pages, so at-risk
     * seeding sees what it saw before; their maintainers still reach
     * `onPublishers`, and their keywords `indexedKeywords`, as every search
     * page's do.
     */
    let feedCredited: readonly string[] | undefined
    /** What the feed step did, held until the keyword's count is final: its
     * line carries that count and the cross credit's, and its throw waits
     * for the line. */
    let feedStep: Omit<FeedCoverage, 'acrossKeywords' | 'enumerated' | 'required'> | undefined
    /** Page one owner's cell under this keyword into the union. Complete
     * when it served every name its own total promised; a failure is
     * incomplete, never an empty answer. */
    const pageOwnerCell = async (owner: string): Promise<{ served: ReadonlySet<string>; complete: boolean }> => {
      const served = new Set<string>()
      let complete: boolean
      try {
        // One attempt a request: this failure is swallowed, and asking again
        // only adds deadlines (SEARCH_TRANSPORT_ATTEMPTS).
        const answered = await pageCell({ keywords: [keyword], maintainer: owner }, served, 'stop', undefined, undefined, { attempts: 1 })
        complete = served.size >= answered
      } catch {
        // A 5xx after retries, a deadline or a malformed page from ONE
        // verification cell. It proves nothing either way about the names
        // the cell would have shown, so they count as unverified (spec
        // section 4.5), never as disagreeing: a registry hiccup must not
        // throw the build. Every other request in this run still throws as
        // it always has.
        complete = false
      }
      // Whatever the cell served is search-served under this keyword, so it
      // belongs to the union whether or not the paging finished.
      for (const name of served) forKeyword.add(name)
      return { served, complete }
    }
    const runFeedStep = async (): Promise<void> => {
      if (feedCredited !== undefined) {
        for (const name of feedCredited) forKeyword.add(name)
        return
      }
      const ownerOf = carried
      const feedOnly = [...ownerOf.keys()].filter(name => !forKeyword.has(name))
      const plan = planFeedVerification(feedOnly, ownerOf, FEED_VERIFY_OWNERS, feed.seed)
      const before = forKeyword.size
      const verified: string[] = []
      const unverified: string[] = [...plan.unverified]
      const withdrawn: string[] = []
      const unconfirmed: string[] = []
      const disagreed: string[] = []
      /** Check `names` against `owner`'s cell: served, omitted by two complete
       * pagings, or unknown because a paging failed or served short. */
      const checkCell = async (owner: string, names: readonly string[]): Promise<{ served: string[]; omitted: string[]; unknown: string[] }> => {
        const first = await pageOwnerCell(owner)
        if (!first.complete) return { served: [], omitted: [], unknown: [...names] }
        const absent = names.filter(name => !first.served.has(name))
        const served = names.filter(name => first.served.has(name))
        if (absent.length === 0) return { served, omitted: [], unknown: [] }
        // A disagreement is CONFIRMED before it counts, for the reason the
        // publisher axis confirms a zero before it evicts: npm has answered
        // an empty result for a real cell, and acting on one sample would
        // turn a registry hiccup into a thrown build. One more request, and
        // only for an owner with a name its first paging did not serve.
        const second = await pageOwnerCell(owner)
        if (!second.complete) return { served, omitted: [], unknown: absent }
        return {
          served: [...served, ...absent.filter(name => second.served.has(name))],
          omitted: absent.filter(name => !second.served.has(name)),
          unknown: [],
        }
      }
      /** Each name two complete pagings omitted, with the owner it was checked against. */
      const omittedBy = new Map<string, string>()
      for (const owner of plan.owners) {
        const result = await checkCell(owner, plan.namesOf.get(owner) ?? [])
        verified.push(...result.served)
        unverified.push(...result.unknown)
        for (const name of result.omitted) omittedBy.set(name, owner)
      }
      // Then the CURRENT packument decides (PR #74 review). The owner a run
      // stored can be a former maintainer -- the state may predate an owner
      // change -- and the package may have stopped carrying the keyword since
      // it was read; neither is the membership rule failing. Without a
      // `confirm`, such a name disagrees outright.
      const confirm = feed.confirm
      if (omittedBy.size > 0 && confirm === undefined) {
        disagreed.push(...omittedBy.keys())
      } else if (omittedBy.size > 0 && confirm !== undefined) {
        // Bounded like every other per-run cost of the feed: a confirmation
        // is a serial packument read, and a changed owner adds two cell
        // pagings below, so FEED_MAX_CONFIRMATIONS bounds both. A name past
        // it is unconfirmed and NOT credited -- unlike a name past the owner
        // budget, which nothing checked, two complete pagings of its owner's
        // cell already omitted it -- and the rotation reaches it on a later
        // run.
        const confirmation = planConfirmations([...omittedBy.keys()], FEED_MAX_CONFIRMATIONS, feed.seed)
        unconfirmed.push(...confirmation.overflow)
        const current = await confirm(confirmation.confirm)
        const recheck = new Map<string, string[]>()
        for (const name of confirmation.confirm) {
          const read = current.get(name)
          if (read === undefined || read.kind === 'failed' || read.kind === 'unreached') unverified.push(name)
          else if (read.kind !== 'carrier' || !read.carrier.keywords.includes(keyword)) withdrawn.push(name)
          else if (read.carrier.owner === null) unverified.push(name)
          else if (read.carrier.owner === omittedBy.get(name)) disagreed.push(name)
          else recheck.set(read.carrier.owner, [...(recheck.get(read.carrier.owner) ?? []), name])
        }
        for (const [owner, names] of [...recheck].sort(([x], [y]) => compareStrings(x, y))) {
          const result = await checkCell(owner, names)
          verified.push(...result.served)
          unverified.push(...result.unknown)
          disagreed.push(...result.omitted)
        }
      }
      // Owners whose every feed-only name reached a verdict -- the figure the
      // report prints as "owners verified". Not `plan.owners.length`: an
      // owner whose cell failed was ASKED, not verified, and the report line
      // is the only place a degraded verification shows.
      const undecided = new Set([...unverified, ...unconfirmed])
      const ownersVerified = plan.owners.filter(owner => (plan.namesOf.get(owner) ?? []).every(name => !undecided.has(name))).length
      feedCredited = [...verified, ...unverified].sort(compareStrings)
      for (const name of feedCredited) {
        forKeyword.add(name)
        seen.add(name)
      }
      feedStep = {
        keyword,
        feedOnly: feedOnly.length,
        supplied: forKeyword.size - before,
        ownersVerified,
        ownersTotal: plan.ownersTotal,
        verified: verified.length,
        unverified: unverified.length,
        withdrawn: withdrawn.length,
        unconfirmed: unconfirmed.length,
        disagreed: disagreed.sort(compareStrings),
      }
    }
    /** Page this keyword's own search cells: its window, refinement,
     * oversized and publisher cells. Phase one runs it for every keyword
     * before any keyword is judged, and `finish` runs it again on a retry
     * pass. */
    const search = async (): Promise<void> => {
      // The keyword's own reachable window, unioned in beside the refinement
      // cells and deliberately NON-COMPLETING. A refinement partition is not
      // covering by construction — there is no negation qualifier — so
      // PARTITION_KEYWORDS is a list somebody has to extend every time the
      // ecosystem moves, and it was fifteen names short the day after it was
      // documented as complete. This cell needs no list: it takes the
      // refinements out of the picture for every name INSIDE the window,
      // leaving them responsible only for the lowest-scoring tail beyond it,
      // which is the half they measure well on. See PARTITION_KEYWORDS for
      // the ranks. It costs 21 requests and shrinks the residual to names
      // that are BOTH outside the window AND carry no refinement keyword.
      if (partitioned) await pageCell({ keywords: [keyword] }, windowNames, 'stop', servedFor, harvested)
      // The window's names belong to the union too; kept in their own set as
      // well so the coverage arithmetic can tell the two halves apart.
      // Idempotent, and `search` runs twice on the retry path.
      for (const name of windowNames) forKeyword.add(name)
      for (const cell of cells) await pageCell(cell, forKeyword, 'throw', servedFor, harvested)
      // 'stop', because this cell's own total is past the window BY
      // DEFINITION — that is what put it in this list — so the `from` cap is
      // the API's ceiling here exactly as it is for the keyword itself, not a
      // partition that failed to split. Paged after `cells` so `servedFor`
      // carries its names before the publisher filter measures against them.
      for (const cell of oversized) await pageCell(cell, forKeyword, 'stop', servedFor, harvested)
      if (partitioned) {
        publisherCells ??= await selectPublisherCells()
        // Selection only proves a cell COULD supply something not already
        // seen; only paging proves it DID. Measured as the names a cell's
        // paging added to the union — never trusted from the probe's
        // `cellTotal`, which counts the cell's own packages, not how many are
        // NEW to this keyword's run — and attributed to pinned or rotated by
        // which half of `publisherCells` the cell came from.
        //
        // These loops rerun on the retry path below (`forKeyword` only grows
        // and a cell's own query is stable within one run), so a cell already
        // paged once pages the same names again and adds none of them the
        // second time: nothing here can be credited twice.
        for (const cell of publisherCells.pinned) pinnedSupplied += (await pagePublisherCell(cell)).length
        for (const cell of publisherCells.rotated) {
          const fresh = await pagePublisherCell(cell)
          rotatedSupplied += fresh.length
          // Outcome entry (design doc §3): a rotated cell that supplied a name
          // nothing else had can earn a pinned spot, so the next run probes it
          // directly instead of waiting for rotation to return. Whether it
          // does is `earnsPin`'s call (pure, `publisher-state.ts`), which
          // reads the names this cell supplied and the change feed's carriers
          // (design 2026-10-20, section 4.1). Supply above is still measured
          // over every new name, carriers included, as it always was.
          if (cell.maintainer !== undefined && earnsPin(fresh, carried)) earned.push(cell.maintainer)
        }
      }
    }
    /**
     * Judge the keyword, once every keyword's `search` has run (design
     * 2026-10-20, section 3.2): credit across keywords, run the feed step,
     * measure the union against the keyword's total, re-page once on a
     * shortfall, then report and check.
     */
    const finish = async (): Promise<void> => {
      creditAcross()
      await runFeedStep()
      // The API has no complement operator, so a partition's coverage is
      // measured rather than assumed: `min` of the totals before and after
      // absorbs a package published or unpublished during the run, and a
      // genuine partition gap is hundreds of names and still throws. An
      // unpartitioned keyword gets the same floor AND the same re-probe: a
      // stale `total` reused as `after` gives `required = total` exactly, so
      // it could absorb no churn at all — an ordinary unpublish between the
      // probe and the page landing then looked identical to a truncated
      // harvest. The re-probe costs one extra size=1 request per top-level
      // keyword; it also catches a mid-stream empty page: the `||` that ends
      // pageCell above returns on ANY empty page, even one arriving before the
      // cell's own total says the cell is exhausted.
      let required = Math.min(total, await probe({ keywords: [keyword] }))
      if (forKeyword.size < required) {
        // ONE re-page before the throw. The floor is exact, and the anomaly
        // that motivated it does not survive it: npm served a 249-object page
        // of a 600-name result set, `from` advances by PAGE_SIZE, so the object
        // npm omitted is never re-requested and that keyword enumerates 599 of
        // 600. Same for a `total` npm overstates by one. One registry hiccup
        // would freeze the shelf for the day with no catalog published. A
        // second full pass separates a transient omission from a genuine
        // partition gap — the distinction both messages below already claim to
        // draw — and it is bounded at one, so a registry really serving short
        // still fails the build rather than looping. It UNIONS into the same
        // set, because pass two may omit a different object than pass one did,
        // and the floor takes the minimum across every total observed, so churn
        // during the retry is tolerated exactly as churn during the first pass.
        //
        // Credited across keywords again after the re-page, in the order
        // design 2026-10-20 section 3.2 gives, so the union stays closed under
        // the rule whatever the retry paged. A name the retry serves can count
        // for a keyword judged after this one, never for one already judged.
        // That errs toward under-crediting, which can redden a build but
        // never hide a missing name.
        await search()
        creditAcross()
        await runFeedStep()
        required = Math.min(required, await probe({ keywords: [keyword] }))
      }
      const shortfall = required - forKeyword.size
      // Computed and reported UNCONDITIONALLY, before the early `return`: the
      // productivity signal this axis selects on cannot exist before a keyword
      // crosses the window (under it `selectPublisherCells` is never called), so
      // seeding is the only thing to report for a whole keyword, and it would
      // never be reported at all if this sat after the guard below.
      // Merged with `earned` rather than reported alongside it: the caller
      // persists one pinned set per keyword and does not need to know which
      // entry path (design doc §2 seeding or §3 outcome) put a given owner in
      // it.
      //
      // Measured against the refinements that actually REACH a name this run,
      // not against PARTITION_KEYWORDS wholesale. A refinement whose own cell is
      // `oversized` is paged with 'stop' — truncated at SEARCH_WINDOW exactly as
      // the bare keyword is — so a name carrying only that refinement is
      // reachable by nothing past its rank, and scoring it safe because the
      // refinement is "in the list" hides precisely the population this axis
      // exists for. `keywords:deepseek-harness,dsh` crossing its own window is
      // not hypothetical: `partitionKeyword`'s comment records it costing the
      // catalog 24 packages between 2026-09-11 and 2026-09-14. Only a
      // two-keyword cell counts — a deeper `[K, R, S]` split reaches a name only
      // if it also carries S, so it does not make R alone sufficient.
      //
      // Under the window there is no partition and nothing has been measured, so
      // the full list is the right forecast: the question there is which names
      // WILL be stranded when the keyword crosses, and every refinement still
      // has its own window to spend.
      const reachable = partitioned
        ? cells.flatMap(cell => (cell.keywords.length === 2 && cell.keywords[1] !== undefined ? [cell.keywords[1]] : []))
        : PARTITION_KEYWORDS
      // Only the names the change feed does not carry (design 2026-10-20,
      // section 4.1). The feed credits a carrier whenever no search cell serves
      // it, so a pin for its owner buys nothing the feed does not already give:
      // the set had filled with those owners until it refused the ones only a
      // pin can reach. The owners below and the report's count both read this
      // one list, so the line's figure is the population `seeded` came from.
      const seedable = seedableNames(harvested, carried)
      const seeded = [...new Set([...atRiskOwners(seedable, keyword, reachable), ...earned])]
        .sort(compareStrings)
      // Read through `harvested`, which every page that served these names
      // filled, so a pin is judged on the same records seeding just read. A
      // name it lacks counts as one with no keywords, which `judgedPins`
      // refuses as evidence.
      const read = (names: Iterable<string>): HarvestedName[] =>
        [...names].map(name => harvested.get(name) ?? { keywords: [], maintainers: [] })
      const observations = [...pinSeen].map(([maintainer, seen]): PinObservation => {
        switch (seen.cell) {
          case 'skipped':
            // `servedAtEnd` is what the window and refinement cells have
            // served the owner now that this keyword's last pass, a retry
            // included, has run. Publisher cells do not write `servedFor`, so
            // a name of hers that only another owner's cell served is not
            // counted: where her `maintainer:` count and that name's
            // `maintainers` array disagree, the pin can be judged without it
            // (PR #108 review). That costs no pin that matters. Seeding names
            // every maintainer of an at-risk name, from `harvested`, which
            // every publisher cell fills, so she is seeded again and kept; a
            // name not at risk has a refinement cell to reach it.
            return {
              maintainer,
              cell: 'skipped',
              total: seen.total,
              servedWhenSkipped: seen.names.size,
              servedAtEnd: servedFor.get(maintainer)?.size ?? 0,
              names: read(seen.names),
            }
          case 'paged':
            return { maintainer, cell: 'paged', passes: seen.passes, names: read(seen.names) }
          default:
            return { maintainer, cell: seen.cell }
        }
      })
      onPublisherAxis({
        keyword,
        partitioned,
        seedingComplete: countedWholeInsideWindow(partitioned, shortfall, required),
        vocabulary: publishers.length,
        pinnedSet: (publisherState.pinned?.[keyword] ?? []).length,
        pinnedProbed,
        pinnedSupplied,
        cursor: cursorFor(publisherState, keyword),
        rotatedProbed,
        rotatedSupplied,
        stepped,
        seeded,
        evicted,
        judged: judgedPins(observations),
        overLimit,
        atRiskNames: atRiskNameCount(seedable, keyword, reachable),
      })
      // The feed step's line waits for the keyword's final count and sets its
      // credits beside it (spec section 4.7), the cross-keyword credits with
      // them (design 2026-10-20, section 3.3): a keyword the credits close
      // reads whole, and only the counts say how much of that was credited
      // rather than served. The step's throw waits for the line, so a run that
      // throws still logs it; a search request failing on the retry pass
      // above throws first, as it would with no feed.
      if (feedStep !== undefined) {
        feed.onCoverage?.({ ...feedStep, acrossKeywords: across.size, enumerated: forKeyword.size, required })
        if (feedStep.disagreed.length > FEED_MAX_DISAGREEMENTS) {
          throw new Error(`the change feed holds ${feedStep.disagreed.length} name(s) carrying ${keywordQuery([keyword])} that two complete pagings of a current owner's search cell did not serve, past the ${FEED_MAX_DISAGREEMENTS} one run may absorb: its membership rule no longer describes npm search, and crediting through it would cancel missing names one for one`)
        }
      }
      if (shortfall <= 0) return // whole, even when the keyword is past the window
      // Every refinement cell this keyword PAGED, the oversized ones included.
      // `cells.length` alone understates the partition in both messages below,
      // and those messages are read to decide which half failed.
      const pagedCells = cells.length + oversized.length
      // The shortfall splits into the two faults it can carry, and the split
      // holds as an identity on the union alone:
      //
      //   shortfall === windowShortfall + tailShortfall
      //
      // START FROM WHAT IS OBSERVABLE, because the obvious reading is not.
      // A cell answers with names and no ranks, so a name a cell supplied and
      // the window sweep did not CANNOT be placed on either side of the
      // boundary: a sweep serving 5,246 of 5,250 while the cells return 157
      // names produces the same union whether those 157 are all tail (window
      // missed 4) or 4 in-window plus 153 tail (partition missed 4). The two
      // are indistinguishable, and every attempt to tell them apart is a
      // choice about which one to charge.
      //
      // `recovered` charges every ambiguous name to the WINDOW, by measuring
      // against what the window can ADDRESS rather than against `windowNames`,
      // the sweep's own contribution. That is the safe direction: it can only
      // understate tail recovery, never overstate it, so the rate floor and the
      // residual cap can never be paid with window noise. Subtracting the sweep
      // instead credits the cells for in-window names the sweep missed — a
      // window serving 5,247 of 5,250 while the cells reach 26 of a 30-name
      // tail then reports 29 of 30 (96.7%) and publishes, where the true 86.7%
      // is under the floor.
      //
      // The cost of that choice, stated so it is not rediscovered as a bug: an
      // in-window miss the cells happened to cover is charged to the tail term.
      // This conservative allocation is still subject to one aggregate noise
      // allowance; only a union that does not fill one window's worth is a
      // definite window deficit for the diagnostic split.
      // A window-bound error also reports `windowNames.size`, so the sweep's
      // observed contribution remains available for diagnosis.
      const unreachable = Math.max(0, required - SEARCH_WINDOW)
      const recovered = Math.max(0, forKeyword.size - SEARCH_WINDOW)
      // What the cells failed to reach past the window, and what the union
      // failed to reach inside it. Neither is inferred from the other.
      const tailShortfall = unreachable - recovered
      const windowShortfall = shortfall - tailShortfall
      // Inside the window every rank is addressable in one query, so a name
      // definitely missing from here is the registry serving short — never a
      // partition that stopped covering the tail. Gated on the UNION, not on
      // the sweep: a sweep that came up short while a cell supplied the same
      // names left nothing missing, and nothing missing is not a reason to
      // fail a build. Gating on the sweep threw on a complete harvest.
      if (windowShortfall > MAX_SEARCH_SHORTFALL) {
        if (!partitioned) {
          throw new CoverageCheckError(`npm search for ${keywordQuery([keyword])} enumerated ${forKeyword.size} of ${required} names, and a second full pass found no more; the search ended before reaching the answered total, so the harvest would be silently short`)
        }
        // Branching on `partitioned` and not on `unreachable`: a keyword that
        // partitioned on its first probe and then re-probed back to or below
        // the window still HAS a window sweep and cells, and blaming neither
        // is how the message stopped naming the failing half.
        throw new CoverageCheckError(`npm search for ${keywordQuery([keyword])} reached only ${Math.min(required, SEARCH_WINDOW) - windowShortfall} of the ${Math.min(required, SEARCH_WINDOW)} names its own window can address (its window sweep served ${windowNames.size}, beside ${pagedCells} refinement cell(s)), and a second full pass found no more; that is inside the reachable range, so no partition can explain it`)
      }
      // One noise allowance covers the WHOLE keyword. An overstated total of
      // 5251 can still pass with 5250 names, but three window misses plus three
      // tail misses are six missing names, not two independent noise events.
      // Beyond the aggregate allowance, require tail recovery even if the tail
      // term alone is small. An in-window-only gap has already thrown above,
      // so `unreachable` is positive here.
      if (shortfall > MAX_SEARCH_SHORTFALL) {
        const rate = recovered / unreachable
        if (rate < MIN_UNREACHABLE_RECOVERY) {
          throw new CoverageCheckError(`npm search for ${keywordQuery([keyword])} reaches ${Math.min(required, SEARCH_WINDOW)} of ${required} names in one query and the combined searches recovered ${recovered} of ${unreachable} beyond it across ${pagedCells} cell(s) — under the ${MIN_UNREACHABLE_RECOVERY} floor, so the refinement coverage needs to improve`)
        }
        // A healthy rate can still leave too many names missing. At this point
        // the union exceeds one window, so windowShortfall is zero and the tail
        // deficit equals the aggregate. Crossing the cap requires better
        // coverage, not a larger allowance.
        if (tailShortfall > MAX_UNREACHABLE_RESIDUAL) {
          throw new CoverageCheckError(`npm search for ${keywordQuery([keyword])} enumerated ${forKeyword.size} of ${required} names, recovering ${recovered} of ${unreachable} reported beyond one window — a tail shortfall of ${tailShortfall}, past the ${MAX_UNREACHABLE_RESIDUAL} names a build may publish short`)
        }
      }
      onShortfall({ keyword, enumerated: forKeyword.size, required, unreachable, recovered, windowShortfall, tailShortfall })
    }
    return { search, finish }
  }
  // The two phases (design 2026-10-20, section 3.2), each in HARVEST_KEYWORDS'
  // order. Every keyword's search cells are paged before any keyword is
  // judged, so the keyword judged first can be credited from the pages of
  // the one paged after it. The price is a red run's: the later keyword is
  // paged even when the earlier one then fails its checks.
  //
  // And finished, too, since 2026-10-22: a coverage check's failure is held
  // until every keyword has finished, so each has reported its publisher
  // axis and a red run can commit it (design 2026-10-22, section 3.1). The
  // later keyword's lines now print on such a run, where before an earlier
  // keyword's throw hid them. Any other failure still leaves at once: a run
  // that could not finish measuring a keyword has no axis to commit.
  const runs = partitions.map(keywordRun)
  for (const r of runs) await r.search()
  const failed: CoverageCheckError[] = []
  for (const r of runs) {
    try {
      await r.finish()
    } catch (error) {
      if (error instanceof CoverageCheckError) {
        failed.push(error)
        continue
      }
      // Thrown at once, but a coverage failure already held still says what
      // it found: before the hold, the run stopped on it and the log named it.
      if (failed.length === 0) throw error
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`${message}; and before it, ${failed.map(held => held.message).join('; and ')}`, { cause: error })
    }
  }
  const [first] = failed
  if (first !== undefined) {
    throw failed.length === 1 ? first : new CoverageCheckError(failed.map(error => error.message).join('; and '))
  }
  return [...seen].sort()
}

/**
 * What fetching one packument came to, before anyone words it. Two callers
 * publish it to different readers in different sentences — {@link
 * fetchCandidate} as a `fetch-failed` detail, {@link readDeparture} as the
 * reason in an `npm-gone` row — so the fact travels as data and each caller
 * words its own. One reader, so the two cannot drift on what happened: they
 * were twins once, and the copy had already inherited a stale comment.
 */
type PackumentResult =
  | { readonly kind: 'packument'; readonly body: unknown }
  /** A non-OK status the primary answered: one under 500, such as a 404 or an
   * exhausted 429, which the failover never re-asks a mirror, or its own 5xx
   * when no backup is configured. A 404 here is npm's answer about the
   * package. */
  | { readonly kind: 'status'; readonly status: number }
  /** Our deadline fired, before the headers or mid-body. */
  | { readonly kind: 'timeout' }
  /** The primary answered this 5xx and a configured backup failed as well. */
  | { readonly kind: 'primary-status'; readonly status: number }
  /** The request threw, for the reason the message gives. */
  | { readonly kind: 'transport'; readonly message: string }
  /** The body was past {@link MAX_PACKUMENT_BYTES} and was refused unparsed. */
  | { readonly kind: 'too-large' }
  /** The body is not JSON, or its stream failed after the headers. */
  | { readonly kind: 'unreadable' }

/**
 * Fetch one package's packument through the failover, deadline and byte cap
 * every packument read here shares, and say what came of it.
 *
 * Not npm-feed.ts's `readPackument`, which reads the change feed's
 * confirmations with no failover and its own cap, and reaches different
 * verdicts on purpose.
 * @param name - the package name.
 * @param fetchImpl - the fetch implementation, injected for testing.
 * @param sleep - the delay implementation, injected so tests do not wait.
 * @param token - an optional read-only npm token; see {@link fetchWithRetry}.
 * @param backupRegistry - see {@link fetchWithFailover}.
 * @param timeoutMs - the per-attempt deadline; see {@link withTimeout}.
 * @returns the parsed body, the status the registry answered instead, or why
 *   neither arrived. NEVER throws.
 */
async function fetchPackument(
  name: string,
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void>,
  token: string | undefined,
  backupRegistry: string | undefined,
  timeoutMs: number,
): Promise<PackumentResult> {
  let response: Response
  try {
    response = await fetchWithFailover(encodeURIComponent(name), fetchImpl, sleep, token, backupRegistry, timeoutMs)
  } catch (error) {
    // One unreachable packument must never abort a harvest of thousands.
    // CLAUDE.md: "a package that cannot be fetched becomes a fetch-failed
    // rejection in the build report. Nothing disappears without a reason
    // attached to its name." Before this catch that held only for HTTP-status
    // failures: one ECONNRESET or one 30s stall rejected the whole harvest.
    //
    // A PrimaryStatusError means the primary DID answer — with a 5xx — and a
    // configured backup then also failed. It comes back as that status, not as
    // a transport failure, so a caller can word it exactly as it words the
    // same status answered with no backup configured.
    if (error instanceof FetchTimeoutError) return { kind: 'timeout' }
    if (error instanceof PrimaryStatusError) return { kind: 'primary-status', status: error.status }
    return { kind: 'transport', message: error instanceof Error ? error.message : String(error) }
  }
  if (!response.ok) return { kind: 'status', status: response.status }
  try {
    const read = await readJsonCapped(response, MAX_PACKUMENT_BYTES)
    // A result, not a throw: nothing disappears without a reason attached to
    // its name, and one oversized packument is not a broken harvest.
    if (!read.ok) return read.reason === 'too-large' ? { kind: 'too-large' } : { kind: 'unreadable' }
    return { kind: 'packument', body: read.value }
  } catch (error) {
    // A body that is not JSON never reaches this catch: readJsonCapped answers
    // it as `not-json`, above. What does is a body whose STREAM failed after
    // the headers — a connection reset mid-body, a corrupt content-encoding —
    // or our own deadline landing mid-body, and the two must not be confused.
    // `fetch` resolves on the headers, and {@link withTimeout} leaves its timer
    // armed past that point precisely so a stalled body still aborts — with
    // the FetchTimeoutError itself as the abort reason, so this catch can tell
    // them apart. Publishing "response body was unreadable" for our own 30s
    // stall tells the author npm sent something malformed and sends them
    // looking at a package that is fine. The header phase above already
    // reports it as the deadline, and readSearchBody in this module rethrows
    // it with a comment saying a deadline is not a malformed body; this was
    // the site that missed. Same cause, same result — never a rethrow,
    // because this function never throws. A failed stream is an unreadable
    // body, recorded like any other unusable response.
    return error instanceof FetchTimeoutError ? { kind: 'timeout' } : { kind: 'unreadable' }
  }
}

/**
 * The outcome of fetching one package: either a usable candidate, or the
 * reason none could be produced. Distinguishing the two lets a caller record
 * a transient fetch failure as its own audited rejection rather than
 * conflating it with a package that simply carries no `dsh.catalog`.
 */
export type CandidateResult =
  | { ok: true; candidate: Candidate }
  | { ok: false; detail: string }

/**
 * Fetch one package's full packument and project it into a candidate.
 * @param name - the package name.
 * @param fetchImpl - the fetch implementation, injected for testing.
 * @param sleep - the delay implementation, injected so tests do not wait.
 * @param token - an optional read-only npm token; see {@link fetchWithRetry}.
 * @returns the candidate, or the reason none could be produced. NEVER throws:
 *   a 429 is retried a bounded number of times, a transport failure (network
 *   error, stall, or an exhausted failover) becomes a rejection whose detail
 *   names that cause, and {@link toCandidate} answers `null` for any body it
 *   cannot project rather than dereferencing it — one dead packument out of
 *   thousands must not take the daily catalog down with it. That last clause
 *   is the one this branch had to add twice: the catches in {@link
 *   fetchPackument} wrap the transport and the JSON parse, NOT the
 *   projection, so a `null` body (legal JSON, parsed without complaint) threw
 *   straight past all of them.
 */
export async function fetchCandidate(
  name: string,
  fetchImpl: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = defaultSleep,
  token: string | undefined = undefined,
  backupRegistry: string | undefined = undefined,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<CandidateResult> {
  const read = await fetchPackument(name, fetchImpl, sleep, token, backupRegistry, timeoutMs)
  if (read.kind !== 'packument') return { ok: false, detail: fetchFailedDetail(name, read, timeoutMs) }
  const candidate = toCandidate(read.body)
  if (candidate === null) return { ok: false, detail: `${name}: packument names no usable latest version` }
  // The packument has to BE the package we asked for. Nothing compared the
  // two, and {@link fetchWithFailover} serves a NPM_BACKUP_REGISTRY answer
  // whenever the primary throws, stalls, or 5xxs — to any URL an operator
  // sets, registry.npmmirror.com by default. `name`, `version`, `integrity`,
  // `publishedAt` and `publisher` are then taken verbatim into plugins.json,
  // manifest.lock, the committed-and-pushed first-seen.yml and the published
  // report. The integrity hash — the design's stated reason a mirror answer is
  // interchangeable — pins the TARBALL a reader installs; it says nothing
  // about which package that tarball is filed under. One string comparison,
  // at the only boundary where both strings are in scope.
  if (candidate.name !== name) {
    return { ok: false, detail: `${name}: the registry answered with the packument for ${candidate.name}` }
  }
  return { ok: true, candidate }
}

/**
 * The `fetch-failed` detail for a packument {@link fetchCandidate} could not
 * read. It names the TRUE cause, because an author reads it to find out why
 * their package is missing.
 */
function fetchFailedDetail(name: string, read: Exclude<PackumentResult, { kind: 'packument' }>, timeoutMs: number): string {
  switch (read.kind) {
    case 'timeout':
      return `${name}: the npm registry did not answer within ${timeoutMs}ms`
    // A primary 5xx whose backup also failed is the same fact a caller with
    // no backup (or a healthy one) sees as the answered status, so it gets
    // identical phrasing instead of being wrapped as a second,
    // invented-sounding transport failure.
    case 'primary-status':
    case 'status':
      return `npm registry returned ${read.status} fetching ${name}`
    case 'transport':
      return `${name}: could not reach the npm registry (${read.message})`
    case 'too-large':
      return `${name}: the registry answered a packument larger than ${MAX_PACKUMENT_BYTES} bytes, so it was discarded without being parsed`
    case 'unreadable':
      return `${name}: response body was unreadable`
  }
}

export const HARVEST_CONCURRENCY = 8

/**
 * Call `fn` on every item through a sliding pool of `concurrency` workers,
 * and hand each result back at its item's index. The harvest's packument
 * reads run through it, and so do the departure reads.
 *
 * A sliding pool, not a batch barrier. Awaiting `Promise.all` over each slice
 * of eight made every batch cost its SLOWEST member: one packument stalling
 * to the full 30s deadline idled the other seven slots for those 30 seconds,
 * and the harvest runs ~5,650 names deep. Each worker claims the next index
 * and starts on it the moment its own item is done, so a stall costs one slot
 * rather than eight.
 *
 * Results are written back at the CLAIMED INDEX and collected in input order
 * afterwards, never pushed as they land. With a pool, completion order is
 * whatever the network did that morning: pushing would reorder `harvest.json`
 * — which classify.ts writes and build.ts reads — on every run, and reorder
 * the `fetch-failed` rows for no reason anyone chose. The index is claimed
 * synchronously, before the first await, so no two workers can read the same
 * one.
 *
 * `fn` must never reject. One rejected call takes down the `Promise.all` and
 * the whole harvest with it, and there is no outer catch above: build.ts and
 * classify.ts both reach this at module scope.
 * @returns one slot per item, in input order. A hole in `items` is skipped
 *   and leaves its slot `undefined`.
 */
async function mapPooled<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<(R | undefined)[]> {
  const results: (R | undefined)[] = items.map(() => undefined)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) return
      const item = items[index]
      // `noUncheckedIndexedAccess`: an index below `length` can still be a
      // hole in a sparse array. Nothing here produces one — both callers pass
      // a sorted list of names — and a hole is nothing to call `fn` on, so it
      // leaves an empty slot the caller's collection skips rather than a
      // rejection row naming `undefined` in the published report.
      if (item === undefined) continue
      results[index] = await fn(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
  return results
}

/**
 * Fetch every name into a candidate, turning un-fetchable names into
 * `fetch-failed` rejections rather than dropping them (build.ts rationale).
 * The reads run through {@link mapPooled}, which says why a sliding pool and
 * why the results come back in input order.
 */
export async function fetchCandidates(
  names: string[],
  fetchImpl: typeof fetch = fetch,
  token: string | undefined = undefined,
  backupRegistry: string | undefined = undefined,
  sleep: (ms: number) => Promise<void> = defaultSleep,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<{ candidates: Candidate[]; rejections: Rejection[] }> {
  // `fetchCandidate` never throws — transport, parse AND projection — so no
  // read can reject the pool: every name lands as a candidate or as a
  // rejection carrying its reason.
  const results = await mapPooled(names, HARVEST_CONCURRENCY, name => fetchCandidate(name, fetchImpl, sleep, token, backupRegistry, timeoutMs))
  const candidates: Candidate[] = []
  const rejections: Rejection[] = []
  names.forEach((name, index) => {
    const result = results[index]
    if (result === undefined) return
    if (result.ok) candidates.push(result.candidate)
    else rejections.push({ name, code: 'fetch-failed', detail: result.detail })
  })
  return { candidates, rejections }
}

/**
 * Read one departed name's packument for the departure classifier (design
 * 2026-09-26-market-borrowings §8.2), through {@link fetchPackument}: the
 * same failover, deadline and byte cap as {@link fetchCandidate}. Never
 * throws: a 404 is npm's answer and comes back as such, and anything else
 * that is not a packument comes back as a reason the published row can quote.
 */
export async function readDeparture(
  name: string,
  fetchImpl: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = defaultSleep,
  token: string | undefined = undefined,
  backupRegistry: string | undefined = undefined,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<DepartureAnswer> {
  const read = await fetchPackument(name, fetchImpl, sleep, token, backupRegistry, timeoutMs)
  switch (read.kind) {
    case 'packument':
      return { kind: 'packument', body: read.body }
    // Only the primary's own answer arrives as a status. When the primary
    // fails and a backup answers 404, the failover reports the primary's
    // failure instead, so a mirror can never tell the published report that
    // npm no longer has a package.
    case 'status':
      return read.status === 404 ? { kind: 'missing' } : { kind: 'failed', reason: `npm registry returned ${read.status}` }
    case 'primary-status':
      return { kind: 'failed', reason: `npm registry returned ${read.status}` }
    case 'timeout':
      return { kind: 'failed', reason: `the npm registry did not answer within ${timeoutMs}ms` }
    case 'transport':
      return { kind: 'failed', reason: `could not reach the npm registry (${read.message})` }
    case 'too-large':
      return { kind: 'failed', reason: `the registry answered a packument larger than ${MAX_PACKUMENT_BYTES} bytes` }
    case 'unreadable':
      return { kind: 'failed', reason: 'the response body was unreadable' }
  }
}

/** What the departure step adds to a harvest (design 2026-09-26-market-borrowings §8.2). */
export interface DepartureRun {
  /** The harvest's candidates and the carried ones, sorted by name. */
  readonly candidates: Candidate[]
  /** The harvest's rejections, then one row per departure that is not carried. */
  readonly rejections: Rejection[]
  readonly summary: DepartureSummary
}

/**
 * Compare the last published catalog with this harvest and account for every
 * npm name it lost: carry the ones that still qualify, row the rest.
 *
 * Runs where the harvest runs, right after {@link fetchCandidates}: in
 * `classify.ts` on the daily workflow and in `build.ts` when it harvests
 * itself, so the classifier sees a carried package as live and keeps its
 * `categories.yml` row. A carried candidate is counted in no keyword's
 * coverage, so carrying can neither hide a harvest that stopped working nor
 * cancel a genuinely missing name.
 * @param lockText - the committed `registry/snapshots/manifest.lock`, or null
 *   when there is none (the first build), which departs nothing.
 * @param harvest - what `fetchCandidates` produced.
 */
export async function accountForDepartures(
  lockText: string | null,
  harvest: { readonly candidates: readonly Candidate[]; readonly rejections: readonly Rejection[] },
  options: {
    readonly fetchImpl?: typeof fetch
    readonly sleep?: (ms: number) => Promise<void>
    readonly token?: string
    readonly backupRegistry?: string
    readonly timeoutMs?: number
    readonly harvestKeywords?: readonly string[]
  } = {},
): Promise<DepartureRun> {
  const keywords = options.harvestKeywords ?? HARVEST_KEYWORDS
  const listed = lockText === null ? [] : lockNpmNames(lockText)
  const harvested = new Set([...harvest.candidates.map(candidate => candidate.name), ...harvest.rejections.map(rejection => rejection.name)])
  const names = departedNames(listed, harvested)
  // The harvest's own pool, for the reasons {@link mapPooled} gives: one
  // stalled packument costs one slot, and answers land at the claimed index.
  // `readDeparture` never throws, so no read can reject it.
  const answers = await mapPooled(names, HARVEST_CONCURRENCY, name => readDeparture(
    name, options.fetchImpl ?? fetch, options.sleep ?? defaultSleep, options.token, options.backupRegistry,
    options.timeoutMs ?? REQUEST_TIMEOUT_MS,
  ))
  const carried: Candidate[] = []
  const rows: Rejection[] = []
  const outcomes: DepartureOutcome[] = []
  names.forEach((name, index) => {
    const answer = answers[index]
    if (answer === undefined) return
    let outcome = classifyDeparture(name, answer, keywords)
    if (outcome.kind === 'carried') {
      // 'carried' is answered only for a packument naming this package with
      // an object at its latest version, which is every precondition of
      // toCandidate, so the projection cannot be null here and its name is
      // the packument's. The fallback row exists for the type, not for a
      // case; no test can reach it, and none pretends to.
      const candidate = answer.kind === 'packument' ? toCandidate(answer.body) : null
      if (candidate !== null) carried.push(candidate)
      else outcome = { kind: 'unanswered', name, reason: 'the registry answered a packument with no usable latest version' }
    }
    if (outcome.kind !== 'carried') rows.push(departureRejection(outcome, keywords))
    outcomes.push(outcome)
  })
  return {
    candidates: [...harvest.candidates, ...carried].sort((a, b) => compareStrings(a.name, b.name)),
    rejections: [...harvest.rejections, ...rows],
    summary: summarizeDepartures(outcomes),
  }
}
