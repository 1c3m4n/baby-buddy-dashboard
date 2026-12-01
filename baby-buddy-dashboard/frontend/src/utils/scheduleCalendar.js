const HOUR = 3600000;
const PIXELS_PER_HOUR = 70;
const MIN_BLOCK_HEIGHT = 48;

function layoutDay(rows, dayStart, rangeStart, rangeEnd, now) {
  const blocks = rows.flatMap(row => {
    const displayEnd = row.end ?? (row.active ? now : row.start);
    if (row.start >= rangeEnd || (displayEnd > row.start ? displayEnd <= rangeStart : row.start < rangeStart)) return [];
    return [{
      ...row,
      visibleStart: Math.max(row.start, rangeStart),
      displayEnd: Math.min(displayEnd, rangeEnd),
    }];
  }).sort((a, b) => a.visibleStart - b.visibleStart || b.displayEnd - a.displayEnd);
  if (!blocks.length) return { dayStart, blocks, hours: [], height: 0 };

  const firstTime = rangeStart > dayStart ? rangeStart : blocks[0].visibleStart;
  const gridStart = dayStart + Math.floor((firstTime - dayStart) / HOUR) * HOUR;
  const y = time => (time - gridStart) / HOUR * PIXELS_PER_HOUR;
  const hours = [];
  const lastTime = Math.max(...blocks.map(block => block.displayEnd), rangeStart);
  for (let time = gridStart; time <= lastTime && time < rangeEnd; time += HOUR) {
    hours.push({ time, top: y(time) });
  }

  // Assign columns to connected sets of overlapping blocks. Minimum display
  // heights count as overlaps too, so near-simultaneous labels stay readable.
  const clusters = [];
  let clusterEnd = -Infinity;
  let laneEnds = [];
  for (const block of blocks) {
    block.top = y(block.visibleStart);
    block.height = Math.max(MIN_BLOCK_HEIGHT, y(block.displayEnd) - block.top);
    if (block.top >= clusterEnd) {
      clusters.push([]);
      laneEnds = [];
      clusterEnd = 0;
    }
    let lane = laneEnds.findIndex(end => end <= block.top);
    if (lane === -1) lane = laneEnds.length;
    block.lane = lane;
    laneEnds[lane] = block.top + block.height;
    clusterEnd = Math.max(clusterEnd, laneEnds[lane]);
    const cluster = clusters.at(-1);
    cluster.push(block);
  }
  for (const cluster of clusters) {
    const columns = Math.max(...cluster.map(block => block.lane)) + 1;
    for (const block of cluster) block.columns = columns;
  }
  const height = Math.max(...blocks.map(block => block.top + block.height), hours.at(-1)?.top ?? 0) + 12;
  const nowTop = now >= gridStart && now < rangeEnd && y(now) < height ? y(now) : null;
  return { dayStart, blocks, hours, height, nowTop };
}

export function scheduleDays(rows, now) {
  const horizon = now + 24 * HOUR;
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  const activeStarts = rows.filter(row => row.start < now && (row.active || row.end > now)).map(row => row.start);
  const earliest = Math.min(now, ...activeStarts);
  const days = [];
  while (+date < horizon) {
    const dayStart = +date;
    date.setDate(date.getDate() + 1);
    const start = Math.max(dayStart, earliest);
    const end = Math.min(+date, horizon);
    days.push(layoutDay(rows, dayStart, start, end, now));
  }
  return days;
}
