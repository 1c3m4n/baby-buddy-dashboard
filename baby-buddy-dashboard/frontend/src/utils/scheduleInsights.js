const MINUTE = 60000;
const DAY_MINUTES = 24 * 60;
const SLOT_WIDTH = 90;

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

function learnedSlots(entries, kind, now) {
  const today = +dayStart(now);
  const oldest = +dayStart(now, -29);
  const recent = +dayStart(now, -7);
  let samples = entries.flatMap(entry => {
    const start = timestamp(entry.start);
    const end = timestamp(entry.end);
    if (!(start >= oldest && start < today)) return [];
    if (kind !== "feeding" && !(end > start && end <= now)) return [];
    const day = +dayStart(start);
    return [{ day, minute: clockMinute(start), duration: (end - start) / MINUTE, weight: day >= recent ? 4 : 1 }];
  });
  const days = new Map(samples.map(sample => [sample.day, sample.weight]));
  const minimumWeight = [...days.values()].reduce((sum, weight) => sum + weight, 0) * 0.3;
  const slots = [];

  // Find recurring clusters on a circular clock. Each day contributes at most one vote per slot.
  while (samples.length >= 3) {
    let best = null;
    for (const { minute } of samples) {
      const distinctDays = new Map();
      const center = minute + SLOT_WIDTH / 2;
      for (const sample of samples) {
        const offset = (sample.minute - minute + DAY_MINUTES) % DAY_MINUTES;
        if (offset > SLOT_WIDTH) continue;
        const previous = distinctDays.get(sample.day);
        const unwrapped = minute + offset;
        if (!previous || Math.abs(unwrapped - center) < Math.abs(previous.minute - center)) {
          distinctDays.set(sample.day, { ...sample, minute: unwrapped });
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
} = {}) {
  const feedSlots = expandSlots(learnedSlots(monthlyFeedings, "feeding", now), now);
  const sleepSlots = expandSlots([
    ...learnedSlots(monthlySleep.filter(entry => entry.nap), "nap", now),
    ...learnedSlots(monthlySleep.filter(entry => !entry.nap), "sleep", now),
  ], now);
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
