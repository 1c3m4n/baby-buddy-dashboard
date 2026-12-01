import { useEffect, useMemo, useState } from "react";
import SectionCard from "./SectionCard";
import { Icons } from "./Icons";
import { colors } from "../utils/colors";
import { formatTime } from "../utils/formatters";
import { formatHoursMinutes } from "../utils/overviewInsights";
import { createScheduleTrainer, estimateSchedule } from "../utils/scheduleInsights";

const PREVIEW_COUNT = 5;
const ROW_LABELS = {
  awake: "Wake window",
  nap: "Nap",
  sleep: "Sleep",
  feeding: "Feeding",
};

function scheduleTime(time, now) {
  const date = new Date(Math.round(time / 300000) * 300000);
  return date.toDateString() === new Date(now).toDateString()
    ? formatTime(date)
    : `${date.toLocaleDateString([], { weekday: "short" })} ${formatTime(date)}`;
}

export default function EstimatedSchedule({ monthlyFeedings, monthlySleep, recentFeedings, recentSleep, sleepTimer, feedingTimer }) {
  const [now, setNow] = useState(Date.now);
  const [expanded, setExpanded] = useState(false);
  const [trainSchedule] = useState(createScheduleTrainer);
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(interval);
  }, []);
  const { rows, hasPattern, referenceTime } = useMemo(() => {
    const referenceTime = Math.max(now, Date.now());
    const model = trainSchedule({ monthlyFeedings, monthlySleep, now: referenceTime });
    return {
      ...estimateSchedule({ monthlyFeedings, monthlySleep, recentFeedings, recentSleep, sleepTimer, feedingTimer, now: referenceTime, model }),
      referenceTime,
    };
  }, [monthlyFeedings, monthlySleep, recentFeedings, recentSleep, sleepTimer, feedingTimer, now, trainSchedule]);
  const visibleRows = expanded ? rows : rows.slice(0, PREVIEW_COUNT);

  return (
    <SectionCard title="Estimated Schedule" icon={<Icons.Clock />} color={colors.sleep}>
      <p className="schedule-caption">
        Next 24 hours · learns from the past 30 days
      </p>
      {visibleRows.length > 0 && (
        <ol className="schedule-list">
          {visibleRows.map(({ kind, start, end, active }) => (
            <li className="schedule-row" key={`${kind}-${start}`}>
              <span className="schedule-label" style={{
                color: kind === "feeding" ? colors.feeding : kind === "awake" ? "var(--text)" : colors.sleep,
              }}>
                {active ? `${ROW_LABELS[kind]} in progress` : ROW_LABELS[kind]}
                {kind === "awake" && <small>{formatHoursMinutes((end - start) / 3600000)}</small>}
              </span>
              <span className="schedule-time">
                {active ? (end ? `Until about ${scheduleTime(end, referenceTime)}` : `Since ${formatTime(start)}`) : (
                  <>
                    {scheduleTime(start, referenceTime)}
                    {end > start && <> – {scheduleTime(end, referenceTime)}</>}
                  </>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      {!hasPattern && <p className="schedule-caption">Waiting for a recurring pattern in the logs.</p>}
      {hasPattern && rows.length === 0 && <p className="schedule-caption">No upcoming times to estimate.</p>}
      {rows.length > PREVIEW_COUNT && (
        <button type="button" className="schedule-toggle" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          {expanded ? "Show less" : "Show full forecast"}
        </button>
      )}
    </SectionCard>
  );
}
