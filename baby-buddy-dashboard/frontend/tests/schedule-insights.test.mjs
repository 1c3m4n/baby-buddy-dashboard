import assert from "node:assert/strict";
import { createScheduleTrainer, estimateSchedule } from "../src/utils/scheduleInsights.js";
import { scheduleDays } from "../src/utils/scheduleCalendar.js";
import { getMockData } from "../src/utils/mockData.js";

process.env.TZ = "Europe/Amsterdam";
const minute = 60000;
const date = (day, hour, min = 0) => new Date(2026, 11, day, hour, min);
const feeding = (day, hour, min) => ({ start: date(day, hour, min).toISOString() });
const sleep = (day, hour, min, duration, nap) => {
  const start = date(day, hour, min);
  return { start: start.toISOString(), end: new Date(+start + duration * minute).toISOString(), nap };
};
const now = +date(1, 10);
const monthlyFeedings = Array.from({ length: 28 }, (_, index) => {
  const day = -index;
  const recent = index < 7;
  return [feeding(day, 8), feeding(day, recent ? 12 : 11), feeding(day, 17)];
}).flat();
const monthlySleep = Array.from({ length: 28 }, (_, index) => [
  sleep(-index, 13, 0, 90, true), sleep(-index, 20, 0, 660, false),
]).flat();
const base = { now, monthlyFeedings, monthlySleep };
const ofType = (result, kind) => result.rows.filter(row => row.kind === kind);

assert.deepEqual(estimateSchedule({ now }), { hasPattern: false, previous: null, rows: [] });
assert.equal(estimateSchedule({ now, monthlyFeedings: Array(4).fill(feeding(0, 12)) }).hasPattern, false,
  "duplicates on one day do not form a daily pattern");
assert.equal(estimateSchedule({ now, monthlyFeedings: [feeding(-35, 12), feeding(-36, 12), feeding(-37, 12)] }).hasPattern, false);
assert.equal(estimateSchedule({ now, monthlyFeedings: [feeding(1, 12), feeding(-1, 12), feeding(-2, 12)] }).hasPattern, false,
  "today and future entries do not train the historical pattern");

const baseline = estimateSchedule(base);
assert.equal(ofType(baseline, "feeding")[0].start, +date(1, 12), "the past week outweighs an older pattern");
assert.equal(ofType(baseline, "nap")[0].start, +date(1, 13));
assert.equal(ofType(baseline, "sleep")[0].end, +date(2, 7));
assert.ok(ofType(baseline, "awake").some(row => row.start === +date(1, 14, 30) && row.end === +date(1, 20)));
assert.ok(baseline.rows.every(row => row.start <= now + 24 * 60 * minute));
assert.deepEqual(estimateSchedule({ ...base, monthlyFeedings: [...monthlyFeedings].reverse(), monthlySleep: [...monthlySleep].reverse() }), baseline);

assert.deepEqual(baseline.previous, { kind: "feeding", start: +date(1, 8), end: +date(1, 8) });
const beforeNap = estimateSchedule({ ...base, now: +date(1, 12, 59) });
const afterNap = estimateSchedule({ ...base, now: +date(1, 13, 1) });
assert.deepEqual(afterNap.previous, ofType(beforeNap, "nap")[0],
  "the latest prediction keeps the same times as it moves out of the upcoming schedule");
assert.ok(ofType(afterNap, "nap").every(row => row.start >= +date(1, 13, 1)));
const loggedNap = estimateSchedule({
  ...base, now: +date(1, 14, 45), recentSleep: [sleep(1, 13, 5, 95, true)],
});
assert.deepEqual(loggedNap.previous, afterNap.previous,
  "saving the actual nap preserves its predicted time until the next estimate passes");
const overnightEstimate = estimateSchedule({ ...base, now: +date(2, 0, 5) });
assert.deepEqual(overnightEstimate.previous, { kind: "sleep", start: +date(1, 20), end: +date(2, 7) },
  "the most recent estimate stays available across local midnight");

const adjustedFeeding = estimateSchedule({ ...base, recentFeedings: [feeding(1, 8, 50)] });
assert.ok(ofType(adjustedFeeding, "feeding")[0].start > +date(1, 12));
assert.equal(ofType(adjustedFeeding, "feeding").at(-1).start, +date(2, 8), "today's drift tapers back to the routine");
const earlyFeeding = estimateSchedule({ ...base, now: +date(1, 11, 45), recentFeedings: [feeding(1, 11, 40)] });
assert.ok(ofType(earlyFeeding, "feeding")[0].start > +date(1, 15), "an early log covers its matching upcoming slot");

const laterWake = sleep(0, 20, 0, 720, false);
const adjustedSleep = estimateSchedule({ ...base, recentSleep: [laterWake] });
assert.equal(ofType(adjustedSleep, "awake")[0].start, +date(1, 8));
assert.equal(+date(1, 13, 41) + 15000, ofType(adjustedSleep, "nap")[0].start,
  "the learned wake interval and the clock routine both influence the next nap after a late wake");
const missedBedtime = estimateSchedule({ ...base, now: +date(1, 21), recentSleep: [sleep(1, 13, 0, 90, true)] });
assert.ok(!ofType(missedBedtime, "awake").some(row => row.start === +date(1, 14, 30)),
  "a missing bedtime log does not extend an afternoon wake window overnight");
const napping = estimateSchedule({ ...base, now: +date(1, 13, 10), sleepTimer: date(1, 12, 45) });
assert.ok(napping.rows.some(row => row.kind === "nap" && row.active && row.end === +date(1, 14, 15)));
assert.ok(napping.rows.some(row => row.kind === "awake" && row.start === +date(1, 14, 15)));
assert.equal(ofType(napping, "nap").filter(row => !row.active).length, 1, "the active nap does not appear twice today");
const completed = estimateSchedule({ ...base, now: +date(1, 14, 30), sleepTimer: date(1, 13), recentSleep: [sleep(1, 13, 0, 75, true)] });
assert.ok(!completed.rows.some(row => row.active), "a saved record retires its lingering timer");
const timerOnly = estimateSchedule({ now, feedingTimer: date(1, 9, 30) });
assert.ok(timerOnly.rows[0].active);
assert.equal(timerOnly.hasPattern, false);

const midnight = estimateSchedule({ now: +date(1, 22), monthlySleep: [
  sleep(0, 23, 45, 600, false), sleep(-1, 0, 10, 600, false), sleep(-3, 0, 5, 600, false),
] });
assert.equal(ofType(midnight, "sleep").length, 1);
assert.equal(ofType(midnight, "sleep")[0].start, +date(2, 0, 5), "a pattern can span midnight");

const dst = estimateSchedule({ now: +new Date(2026, 9, 25, 3), monthlyFeedings: [22, 23, 24].map(day => (
  { start: new Date(2026, 9, day, 8).toISOString() }
)) });
assert.equal(ofType(dst, "feeding")[0].start, +new Date(2026, 9, 25, 8), "DST preserves local schedule times");
const train = createScheduleTrainer();
const changingFeeds = Array.from({ length: 28 }, (_, index) => feeding(-index, 9, index < 6 ? 55 : 0));
const learning = { ...base, monthlyFeedings: changingFeeds };
const trained = train(learning);
assert.equal(trained.feeding.recentWeight, 8, "the newest routine performed better in rolling validation");
assert.equal(trained.nap.recentWeight, 4, "the stable nap routine keeps the default weight on a tie");
assert.equal(ofType(estimateSchedule({ ...learning, now: +date(1, 8), model: trained }), "feeding")[0].start, +date(1, 9, 55));
assert.equal(train({ ...learning, now: now + minute, monthlyFeedings: [...changingFeeds].reverse() }), trained,
  "unchanged polls and forecast ticks reuse the same fit");
assert.equal(train({ ...learning, monthlyFeedings: [...changingFeeds, feeding(1, 7)] }), trained,
  "a partial day can anchor the forecast without entering training");
const corrected = train({ ...learning, monthlyFeedings: [feeding(0, 9), ...changingFeeds.slice(1)] });
assert.notEqual(corrected, trained, "historical corrections invalidate the model");
assert.equal(train({ ...learning, now: +date(2, 8), monthlyFeedings: [...changingFeeds, feeding(1, 9, 55)] }).feeding.slots[0].minute, 595,
  "the fit carries forward when another day of verified logs becomes available");
assert.equal(train({ now, monthlyFeedings: changingFeeds.slice(0, 3) }).feeding.recentWeight, 4,
  "sparse history falls back to the existing model");

const saturday = +date(12, 8);
const napHistory = (getHour) => Array.from({ length: 28 }, (_, index) => {
  const day = 11 - index;
  return sleep(day, getHour(date(day, 0), index), 0, 60, true);
});
const weekendNaps = napHistory((day) => [0, 6].includes(day.getDay()) ? 14 : 13);
const weekendFit = train({ now: saturday, monthlySleep: weekendNaps });
assert.ok(weekendFit.nap.weekdayWeight > 1, "weekday weighting wins on held-out weekend naps");
assert.equal(weekendFit.nap.slotsByDay[+date(12, 0)][0].minute, 14 * 60);
assert.equal(weekendFit.nap.slotsByDay[+date(13, 0)][0].minute, 14 * 60);
assert.equal(weekendFit.nap.slotsByDay[+date(14, 0)][0].minute, 13 * 60,
  "future dates use their own weekday");
const shiftingNaps = { now: saturday, monthlySleep: napHistory((_, index) => index < 5 ? 14 : 13) };
assert.equal(train({ ...shiftingNaps, birthDate: "2026-10-01" }).nap.slots[0].minute, 14 * 60,
  "a younger child's forecast follows recent changes sooner");
assert.equal(train({ ...shiftingNaps, birthDate: "2025-01-01" }).nap.slots[0].minute, 13 * 60);
const noBirthDate = train(shiftingNaps);
assert.equal(train({ ...shiftingNaps, birthDate: "2026-11-31" }), noBirthDate,
  "an invalid birth date uses the age-independent fit");

for (const child of [1, 2]) {
  const result = estimateSchedule(getMockData(child));
  assert.ok(result.hasPattern);
  assert.ok(ofType(result, "feeding").length && ofType(result, "nap").length && ofType(result, "sleep").length);
}
const calendar = scheduleDays([
  { kind: "awake", start: +date(1, 9), end: +date(1, 13) },
  { kind: "feeding", start: +date(1, 11) },
  { kind: "feeding", start: +date(1, 11, 5) },
  { kind: "sleep", start: +date(1, 22), end: +date(2, 7) },
  { kind: "feeding", start: +date(2, 11) },
], now);
assert.equal(calendar.length, 2);
assert.deepEqual(calendar[0].blocks.map(({ lane, columns }) => [lane, columns]), [[0, 3], [1, 3], [2, 3], [0, 1]],
  "overlapping ranges and markers get separate lanes, and later events recover the whole width");
assert.equal(calendar[0].blocks.at(-1).displayEnd, +date(2, 0));
assert.equal(calendar[1].blocks.length, 1, "the next-day calendar observes the 24-hour limit");
assert.equal(calendar[1].blocks[0].visibleStart, +date(2, 0));
assert.equal(calendar[1].blocks[0].displayEnd, +date(2, 7));
assert.equal(calendar[0].nowTop, 70);
const running = scheduleDays([{ kind: "sleep", start: +date(0, 22), active: true }], now);
assert.equal(running[0].blocks[0].visibleStart, +date(1, 0));
assert.equal(running[0].blocks[0].displayEnd, now, "running timers with unknown ends extend to now across midnight");
assert.equal(running[1].blocks.length, 0);
const dstStart = +new Date(2026, 9, 25, 0);
const dstCalendar = scheduleDays([{ kind: "awake", start: dstStart, end: +new Date(2026, 9, 25, 4) }], dstStart);
assert.equal(dstCalendar[0].blocks[0].height, 5 * 70, "fall-back hours retain their elapsed spacing");
assert.deepEqual(dstCalendar[0].hours.map(item => new Date(item.time).getHours()), [0, 1, 2, 2, 3, 4]);
console.log("estimated schedule checks passed");
