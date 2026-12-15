const MINUTE = 60000;
const DAY_MINUTES = 24 * 60;
const SLOT_WIDTH = 90;
const DAY = DAY_MINUTES * MINUTE;
const MAX_WAKE_MINUTES = 12 * 60;
const WEEKDAY_WEIGHTS = [1, 3, 6];
const RECENCY_WEIGHTS = [4, 1, 2, 8];
const MISSED_EVENT_COST = 90;

function dayStart(date, offset = 0) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + offset);
  return day;
}

function calendarDayNumber(time) {
  const date = new Date(time);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
}

function birthDayNumber(birthDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate ?? "")) return null;
  const time = Date.parse(birthDate);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== birthDate) return null;
  return time / DAY;
}

function timestamp(value) {
  return value == null ? NaN : new Date(value).getTime();
}

function clockMinute(time) {
  const date = new Date(time);
  return date.getHours() * 60 + date.getMinutes();
}

function weightedMedian(samples, field) {
  const sorted = [...samples].sort((a, b) => a[field] - b[field]);
  let remaining = sorted.reduce((sum, sample) => sum + sample.weight, 0) / 2;
  return sorted.find(sample => (remaining -= sample.weight) <= 0)[field];
}

function historySamples(monthlyFeedings, monthlySleep, now) {
  const oldest = +dayStart(now, -29);
  const today = +dayStart(now);
  const samples = [
    ...monthlyFeedings.map(entry => ({ ...entry, kind: "feeding" })),
    ...monthlySleep.map(entry => ({ ...entry, kind: entry.nap ? "nap" : "sleep" })),
  ].flatMap(entry => {
    const start = timestamp(entry.start);
    const end = entry.kind === "feeding" ? start : timestamp(entry.end);
    if (!(start >= oldest && start < today && end <= now && end >= start)) return [];
    if (entry.kind !== "feeding" && end === start) return [];
    return [{ kind: entry.kind, day: +dayStart(start), minute: clockMinute(start), start, end, duration: (end - start) / MINUTE }];
  }).sort((a, b) => a.start - b.start || a.end - b.end || a.kind.localeCompare(b.kind));

  let previousSleepEnd = null;
  return samples.map(sample => {
    if (sample.kind === "feeding") return sample;
    const wake = previousSleepEnd == null ? null : (sample.start - previousSleepEnd) / MINUTE;
    previousSleepEnd = Math.max(previousSleepEnd ?? sample.end, sample.end);
    return { ...sample, wake: wake > 0 && wake <= MAX_WAKE_MINUTES ? wake : null };
  });
}

function learnedSlots(history, kind, day, { recentWeight, weekdayWeight = 1, birthDay = null }) {
  const recent = +dayStart(day, -7);
  const targetDay = calendarDayNumber(day);
  const targetWeekday = new Date(day).getDay();
  const ageInDays = birthDay == null ? null : targetDay - birthDay;
  // Routines change faster early on. Keep older observations useful when logs are sparse.
  const ageHalfLife = ageInDays > 0 ? Math.max(14, Math.min(60, ageInDays / 4)) : Infinity;
  let samples = history.map(sample => {
    const sampleDay = calendarDayNumber(sample.day);
    const ageWeight = 2 ** (-(targetDay - sampleDay) / ageHalfLife);
    const sameWeekday = new Date(sample.day).getDay() === targetWeekday;
    const weight = (sample.day >= recent ? recentWeight : 1) * ageWeight * (sameWeekday ? weekdayWeight : 1);
    return { ...sample, weight };
  });
  const days = new Map(samples.map(sample => [sample.day, sample.weight]));
  const minimumWeight = [...days.values()].reduce((sum, weight) => sum + weight, 0) * 0.3;
  const slots = [];

  // Find recurring clusters on a circular clock. Each day contributes at most one vote per slot.
  while (samples.length >= 3) {
    let best = null;
    const ordered = [...samples].sort((a, b) => a.minute - b.minute);
    const circular = ordered.concat(ordered.filter(sample => sample.minute <= SLOT_WIDTH).map(sample => ({
      ...sample, minute: sample.minute + DAY_MINUTES,
    })));
    for (let index = 0; index < ordered.length; index++) {
      const { minute } = ordered[index];
      if (minute === ordered[index - 1]?.minute) continue;
      const distinctDays = new Map();
      const center = minute + SLOT_WIDTH / 2;
      for (let next = index; next < circular.length && circular[next].minute <= minute + SLOT_WIDTH; next++) {
        const sample = circular[next];
        const previous = distinctDays.get(sample.day);
        if (!previous || Math.abs(sample.minute - center) < Math.abs(previous.minute - center)) {
          distinctDays.set(sample.day, sample);
        }
      }
      const group = [...distinctDays.values()];
      const weight = group.reduce((sum, sample) => sum + sample.weight, 0);
      const isBetter = !best || weight > best.weight || (weight === best.weight && minute < best.minute);
      if (group.length >= 3 && weight >= minimumWeight && isBetter) {
        best = { minute, weight, group };
      }
    }
    if (!best) break;
    const wakeSamples = best.group.filter(sample => sample.wake != null);
    slots.push({
      kind,
      minute: weightedMedian(best.group, "minute") % DAY_MINUTES,
      duration: kind === "feeding" ? 0 : weightedMedian(best.group, "duration"),
      wake: wakeSamples.length >= 3 ? weightedMedian(wakeSamples, "wake") : null,
    });
    samples = samples.filter(sample => (sample.minute - best.minute + DAY_MINUTES) % DAY_MINUTES > SLOT_WIDTH);
  }
  return slots;
}

function dayForecastCost(slots, actual) {
  // Match events in time order. Charging for both missed and extra events avoids
  // rewarding a forecast that only predicts the easiest slot or predicts every hour.
  const byTime = (a, b) => a.minute - b.minute;
  const predicted = [...slots].sort(byTime);
  const observed = [...actual].sort(byTime);
  let costs = Array.from({ length: observed.length + 1 }, (_, index) => index * MISSED_EVENT_COST);
  predicted.forEach((slot, index) => {
    const next = [(index + 1) * MISSED_EVENT_COST];
    observed.forEach((event, position) => {
      const clockDifference = Math.abs(slot.minute - event.minute);
      const startError = Math.min(clockDifference, DAY_MINUTES - clockDifference);
      const durationError = Math.min(MISSED_EVENT_COST, Math.abs(slot.duration - event.duration) / 3);
      next.push(Math.min(
        next[position] + MISSED_EVENT_COST,
        costs[position + 1] + MISSED_EVENT_COST,
        costs[position] + startError + durationError,
      ));
    });
    costs = next;
  });
  return costs.at(-1);
}

function fitKind(samples, kind, today, birthDay) {
  const folds = [];
  for (let offset = -7; offset < 0; offset++) {
    const day = +dayStart(today, offset);
    const actual = samples.filter(sample => sample.day === day);
    const history = samples.filter(sample => sample.day < day && sample.end <= day);
    if (actual.length && new Set(history.map(sample => sample.day)).size >= 7) {
      folds.push({ day, actual, history });
    }
  }
  const options = { recentWeight: RECENCY_WEIGHTS[0], weekdayWeight: 1, birthDay };
  const weekdayWeights = kind === "feeding" ? [1] : WEEKDAY_WEIGHTS;
  if (folds.length >= 4) {
    let bestCost = Infinity;
    for (const weekdayWeight of weekdayWeights) {
      for (const recentWeight of RECENCY_WEIGHTS) {
        const candidate = { recentWeight, weekdayWeight, birthDay };
        const cost = folds.reduce((total, { day, actual, history }) => (
          total + dayForecastCost(learnedSlots(history, kind, day, candidate), actual)
        ), 0);
        if (cost < bestCost) {
          Object.assign(options, candidate);
          bestCost = cost;
        }
      }
    }
  }
  const slots = learnedSlots(samples, kind, today, options);
  if (kind === "feeding") return { ...options, slots };

  const slotsByDay = Object.fromEntries([-1, 0, 1, 2].map(offset => {
    const day = +dayStart(today, offset);
    return [day, day === today ? slots : learnedSlots(samples, kind, day, options)];
  }));
  return { ...options, slots, slotsByDay };
}

function fitSchedule(samples, today, birthDay) {
  return Object.fromEntries(["feeding", "nap", "sleep"].map(kind => [
    kind, fitKind(samples.filter(sample => sample.kind === kind), kind, today, kind === "feeding" ? null : birthDay),
  ]));
}

// Keep one in-memory fit per mounted card. Polling frequently returns the same
// history; a changed sample or a new calendar day invalidates the fit.
export function createScheduleTrainer() {
  let key;
  let model;
  return ({ monthlyFeedings = [], monthlySleep = [], birthDate, now = Date.now() } = {}) => {
    const today = +dayStart(now);
    const samples = historySamples(monthlyFeedings, monthlySleep, now);
    const birthDay = birthDayNumber(birthDate);
    const nextKey = JSON.stringify([today, birthDay, samples]);
    if (key !== nextKey) {
      model = fitSchedule(samples, today, birthDay);
      key = nextKey;
    }
    return model;
  };
}

function expandSlots(model, now) {
  return [-1, 0, 1, 2].flatMap(offset => {
    const day = +dayStart(now, offset);
    const slots = model.slotsByDay?.[day] ?? model.slots;
    return slots.map(slot => {
      const date = new Date(day);
      date.setMinutes(slot.minute);
      return { kind: slot.kind, start: +date, end: +date + slot.duration * MINUTE, wake: slot.wake };
    });
  }).sort((a, b) => a.start - b.start);
}

function latestEntry(entries, now, requireEnd = false) {
  return entries.reduce((latest, entry) => {
    const start = timestamp(entry.start);
    const end = timestamp(entry.end);
    const time = requireEnd ? end : start;
    if (!(start <= now && time <= now && time > (latest?.time ?? -Infinity))) return latest;
    if (requireEnd && end <= start) return latest;
    return { start, end, time, kind: entry.nap ? "nap" : "sleep" };
  }, null);
}

function closestSlot(events, actual, kind) {
  if (!actual) return null;
  const distance = event => Math.abs(event.start - actual.start);
  return events.reduce((closest, event) => {
    if ((kind && event.kind !== kind) || distance(event) > SLOT_WIDTH * MINUTE) return closest;
    return !closest || distance(event) < distance(closest) ? event : closest;
  }, null);
}

function forecastTimeline(events, matched, actualTime, earliest, limit) {
  const expectedTime = matched?.kind === "feeding" ? matched.start : matched?.end;
  const offset = matched ? Math.max(-60, Math.min(60, (actualTime - expectedTime) / MINUTE)) : 0;
  const shifted = [];
  for (const event of events) {
    if (matched && event.start <= matched.start) continue;
    // Let logged deviations influence the next few hours, then return to the usual clock times.
    const influence = Math.max(0, 1 - Math.max(0, event.start - actualTime) / (8 * 60 * MINUTE));
    let adjustment = matched ? offset * influence * MINUTE : 0;
    // Use observed wake-to-sleep intervals for the immediate transition when
    // they agree with the clock pattern. A missed session must not extend it.
    if (matched && matched.kind !== "feeding" && shifted.length === 0 && event.wake != null) {
      const wakeBasedStart = actualTime + event.wake * MINUTE;
      if (Math.abs(wakeBasedStart - event.start) <= SLOT_WIDTH * MINUTE) {
        adjustment = (adjustment + wakeBasedStart - event.start) / 2;
      }
    }
    const start = event.start + adjustment;
    if (start < earliest || start > limit || start < (shifted.at(-1)?.end ?? -Infinity)) continue;
    shifted.push({ kind: event.kind, start, end: event.end + adjustment });
  }
  return shifted;
}

export function estimateSchedule({
  monthlyFeedings = [], monthlySleep = [], recentFeedings = [], recentSleep = [],
  sleepTimer, feedingTimer, birthDate, now = Date.now(),
  model = fitSchedule(historySamples(monthlyFeedings, monthlySleep, now), +dayStart(now), birthDayNumber(birthDate)),
} = {}) {
  const feedSlots = expandSlots(model.feeding, now);
  const sleepSlots = [...expandSlots(model.nap, now), ...expandSlots(model.sleep, now)].sort((a, b) => a.start - b.start);
  const lastFeed = latestEntry([...recentFeedings, ...monthlyFeedings], now);
  const lastSleep = latestEntry([...recentSleep, ...monthlySleep], now, true);
  const feedingStart = timestamp(feedingTimer);
  const sleepStart = timestamp(sleepTimer);
  const feedingActive = feedingStart <= now && feedingStart >= (lastFeed?.end || lastFeed?.start || -Infinity);
  const sleeping = sleepStart <= now && sleepStart >= (lastSleep?.end ?? -Infinity);
  const feedAnchor = feedingActive ? { start: feedingStart } : lastFeed;
  const sleepAnchor = sleeping ? { start: sleepStart } : lastSleep;
  const matchedFeed = closestSlot(feedSlots, feedAnchor);
  const matchedSleep = closestSlot(sleepSlots, sleepAnchor, sleeping ? undefined : lastSleep?.kind);
  const projectedWake = sleeping && matchedSleep ? sleepStart + matchedSleep.end - matchedSleep.start : null;
  const wakeTime = sleeping ? projectedWake : lastSleep?.end;
  const limit = now + DAY;
  const earliest = now - DAY;
  const feedTimeline = forecastTimeline(feedSlots, matchedFeed, feedAnchor?.start, earliest, limit);
  const sleepTimeline = forecastTimeline(sleepSlots, matchedSleep, wakeTime, wakeTime ?? earliest, limit);
  // A new log or timer supersedes its matching estimate in the upcoming
  // schedule. Its estimated time can still be the most recent past forecast.
  const previous = [
    ...feedTimeline,
    ...sleepTimeline,
    ...feedSlots.filter(slot => slot.start <= matchedFeed?.start),
    ...sleepSlots.filter(slot => slot.start <= matchedSleep?.start),
  ].reduce((latest, { kind, start, end }) => {
    if (start < earliest || start >= now || start <= (latest?.start ?? -Infinity)) return latest;
    return { kind, start, end };
  }, null);
  const feeds = feedTimeline.filter(event => event.start >= now);
  const sleeps = sleepTimeline.filter(event => event.start >= now);
  const rows = [...feeds, ...sleeps];

  if (feedingActive) rows.push({ kind: "feeding", start: feedingStart, active: true });
  if (sleeping) rows.push({
    kind: matchedSleep?.kind ?? "sleep", start: sleepStart, end: projectedWake > now ? projectedWake : null, active: true,
  });

  let wakeStart = sleeping ? (projectedWake > now ? projectedWake : null) : wakeTime;
  // An unlogged expected sleep breaks the current wake window. Its actual end is unknown.
  if (sleepTimeline.some(event => event.start < now)) wakeStart = null;
  for (const sleep of sleeps) {
    if (wakeStart != null && wakeStart < sleep.start && wakeStart >= now - MAX_WAKE_MINUTES * MINUTE) {
      rows.push({ kind: "awake", start: wakeStart, end: sleep.start });
    }
    wakeStart = sleep.end;
  }
  return {
    hasPattern: feedSlots.length > 0 || sleepSlots.length > 0,
    previous,
    rows: rows.sort((a, b) => a.start - b.start),
  };
}
