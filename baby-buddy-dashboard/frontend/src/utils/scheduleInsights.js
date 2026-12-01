const MINUTE = 60000;
const DAY_MINUTES = 24 * 60;
const SLOT_WIDTH = 90;
const RECENCY_WEIGHTS = [4, 1, 2, 8];
const MISSED_EVENT_COST = 90;

function dayStart(date, offset = 0) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + offset);
  return day;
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
  return [
    ...monthlyFeedings.map(entry => ({ ...entry, kind: "feeding" })),
    ...monthlySleep.map(entry => ({ ...entry, kind: entry.nap ? "nap" : "sleep" })),
  ].flatMap(entry => {
    const start = timestamp(entry.start);
    const end = entry.kind === "feeding" ? start : timestamp(entry.end);
    if (!(start >= oldest && start < today && end <= now && end >= start)) return [];
    if (entry.kind !== "feeding" && end === start) return [];
    return [{ kind: entry.kind, day: +dayStart(start), minute: clockMinute(start), end, duration: (end - start) / MINUTE }];
  }).sort((a, b) => a.day - b.day || a.minute - b.minute || a.end - b.end || a.kind.localeCompare(b.kind));
}

function learnedSlots(history, kind, day, recentWeight) {
  const recent = +dayStart(day, -7);
  let samples = history.map(sample => ({ ...sample, weight: sample.day >= recent ? recentWeight : 1 }));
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
    slots.push({
      kind,
      minute: weightedMedian(best.group, "minute") % DAY_MINUTES,
      duration: kind === "feeding" ? 0 : weightedMedian(best.group, "duration"),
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

function fitKind(samples, kind, today) {
  const folds = [];
  for (let offset = -7; offset < 0; offset++) {
    const day = +dayStart(today, offset);
    const actual = samples.filter(sample => sample.day === day);
    const history = samples.filter(sample => sample.day < day && sample.end <= day);
    if (actual.length && new Set(history.map(sample => sample.day)).size >= 7) {
      folds.push({ day, actual, history });
    }
  }
  let recentWeight = RECENCY_WEIGHTS[0];
  let bestCost = Infinity;
  if (folds.length >= 4) {
    for (const weight of RECENCY_WEIGHTS) {
      const cost = folds.reduce((total, { day, actual, history }) => (
        total + dayForecastCost(learnedSlots(history, kind, day, weight), actual)
      ), 0);
      if (cost < bestCost) {
        recentWeight = weight;
        bestCost = cost;
      }
    }
  }
  return { slots: learnedSlots(samples, kind, today, recentWeight), recentWeight };
}

function fitSchedule(samples, today) {
  return Object.fromEntries(["feeding", "nap", "sleep"].map(kind => [
    kind, fitKind(samples.filter(sample => sample.kind === kind), kind, today),
  ]));
}

// Keep one in-memory fit per mounted card. Polling frequently returns the same
// history; a changed sample or a new calendar day invalidates the fit.
export function createScheduleTrainer() {
  let key;
  let model;
  return ({ monthlyFeedings = [], monthlySleep = [], now = Date.now() } = {}) => {
    const today = +dayStart(now);
    const samples = historySamples(monthlyFeedings, monthlySleep, now);
    const nextKey = JSON.stringify([today, samples]);
    if (key !== nextKey) {
      model = fitSchedule(samples, today);
      key = nextKey;
    }
    return model;
  };
}

function expandSlots(slots, now) {
  return [-1, 0, 1, 2].flatMap(offset => slots.map(slot => {
    const date = dayStart(now, offset);
    date.setMinutes(slot.minute);
    return { kind: slot.kind, start: +date, end: +date + slot.duration * MINUTE };
  })).sort((a, b) => a.start - b.start);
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

function upcoming(events, matched, actualTime, now, limit, earliest = now) {
  const expectedTime = matched?.kind === "feeding" ? matched.start : matched?.end;
  const offset = matched ? Math.max(-60, Math.min(60, (actualTime - expectedTime) / MINUTE)) : 0;
  const shifted = [];
  for (const event of events) {
    if (matched && event.start <= matched.start) continue;
    // Let logged deviations influence the next few hours, then return to the usual clock times.
    const influence = Math.max(0, 1 - Math.max(0, event.start - actualTime) / (8 * 60 * MINUTE));
    const adjustment = matched ? offset * influence * MINUTE : 0;
    const start = event.start + adjustment;
    if (start < earliest || start > limit || start < (shifted.at(-1)?.end ?? -Infinity)) continue;
    shifted.push({ ...event, start, end: event.end + adjustment });
  }
  return shifted;
}

export function estimateSchedule({
  monthlyFeedings = [], monthlySleep = [], recentFeedings = [], recentSleep = [],
  sleepTimer, feedingTimer, now = Date.now(),
  model = fitSchedule(historySamples(monthlyFeedings, monthlySleep, now), +dayStart(now)),
} = {}) {
  const feedSlots = expandSlots(model.feeding.slots, now);
  const sleepSlots = expandSlots([...model.nap.slots, ...model.sleep.slots], now);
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
  const limit = now + DAY_MINUTES * MINUTE;
  const feeds = upcoming(feedSlots, matchedFeed, feedAnchor?.start, now, limit);
  const sleepTimeline = upcoming(sleepSlots, matchedSleep, wakeTime, now, limit, wakeTime ?? now);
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
    if (wakeStart != null && wakeStart < sleep.start && wakeStart >= now - 12 * 60 * MINUTE) {
      rows.push({ kind: "awake", start: wakeStart, end: sleep.start });
    }
    wakeStart = sleep.end;
  }
  return {
    hasPattern: feedSlots.length > 0 || sleepSlots.length > 0,
    rows: rows.sort((a, b) => a.start - b.start),
  };
}
