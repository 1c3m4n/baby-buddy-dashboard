import { useEffect, useMemo, useState } from "react";
import SectionCard from "./SectionCard";
import { Icons } from "./Icons";
import { colors } from "../utils/colors";
import { scheduleDays } from "../utils/scheduleCalendar";
import { createScheduleTrainer, estimateSchedule } from "../utils/scheduleInsights";

const ACTIVITIES = {
  awake: { label: "Wake window", color: colors.pumping },
  nap: { label: "Nap", color: colors.sleep },
  sleep: { label: "Sleep", color: colors.sleep },
  feeding: { label: "Feeding", color: colors.feeding },
};
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const calendarDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });

function estimatedTime(time) {
  return clock.format(Math.round(time / 300000) * 300000);
}

function PreviousEstimate({ estimate, now }) {
  const { kind, start, end } = estimate;
  const { label, color } = ACTIVITIES[kind];
  const differentDay = new Date(start).toDateString() !== new Date(now).toDateString();
  const endsNextDay = end > start && new Date(end).toDateString() !== new Date(start).toDateString();
  return (
    <div className="schedule-previous">
      <span className="schedule-previous-label">Last estimate</span>
      <span style={{ color }}>{label}</span>
      <span className="schedule-block-time">
        {differentDay && <>{calendarDate.format(start)} · </>}
        {estimatedTime(start)}
        {end > start && <>–{estimatedTime(end)}{endsNextDay && " next day"}</>}
      </span>
    </div>
  );
}

function ScheduleDay({ day }) {
  if (!day.blocks.length) return <p className="schedule-empty">No upcoming estimates for this day.</p>;

  return (
    <div className="schedule-day" style={{ height: day.height }}>
      <div aria-hidden="true">
        {day.hours.map(({ time, top }) => (
          <div className="schedule-hour" key={time} style={{ top }}><span>{clock.format(time)}</span></div>
        ))}
      </div>
      {day.nowTop != null && <div className="schedule-now" style={{ top: day.nowTop }}><span>Now</span></div>}
      <ol className="schedule-events" aria-label="Estimated events">
        {day.blocks.map(block => {
          const { kind, start, end, visibleStart, active, top, height, lane, columns } = block;
          const { label, color } = ACTIVITIES[kind];
          const hasEnd = end > start;
          const nextDay = hasEnd && new Date(end).toDateString() !== new Date(visibleStart).toDateString();
          const time = active && !hasEnd ? `Since ${clock.format(start)}` : estimatedTime(visibleStart);
          return (
            <li className="schedule-block" key={`${kind}-${start}`} style={{
              "--schedule-accent": color, top, height, left: `${lane * 100 / columns}%`, width: `${100 / columns}%`,
            }}>
              <div className="schedule-block-content">
                <div className="schedule-block-title">{label}{active && <span className="schedule-live"> · In progress</span>}</div>
                <div className="schedule-block-time">
                  {time}{hasEnd && <>–<wbr />{estimatedTime(end)}{nextDay && " next day"}</>}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export default function EstimatedSchedule({ monthlyFeedings, monthlySleep, recentFeedings, recentSleep, sleepTimer, feedingTimer, birthDate }) {
  const [now, setNow] = useState(Date.now);
  const [selectedDate, setSelectedDate] = useState(null);
  const [trainSchedule] = useState(createScheduleTrainer);
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(interval);
  }, []);
  const { rows, previous, hasPattern, referenceTime } = useMemo(() => {
    const referenceTime = Math.max(now, Date.now());
    const model = trainSchedule({ monthlyFeedings, monthlySleep, birthDate, now: referenceTime });
    return {
      ...estimateSchedule({ monthlyFeedings, monthlySleep, recentFeedings, recentSleep, sleepTimer, feedingTimer, birthDate, now: referenceTime, model }),
      referenceTime,
    };
  }, [monthlyFeedings, monthlySleep, recentFeedings, recentSleep, sleepTimer, feedingTimer, birthDate, now, trainSchedule]);
  const days = scheduleDays(rows, referenceTime);
  const selected = days.find(day => day.dayStart === selectedDate)
    ?? days.find(day => day.blocks.length)
    ?? days[0];

  return (
    <SectionCard title="Estimated Schedule" icon={<Icons.Clock />} color={colors.sleep}>
      <p className="schedule-caption">
        Next 24 hours · learns from the past 30 days
      </p>
      {previous && <PreviousEstimate estimate={previous} now={referenceTime} />}
      {rows.length ? (
        <>
          {days.length > 1 && (
            <div className="schedule-dates" role="group" aria-label="Forecast day">
              {days.map((day, index) => (
                <button key={day.dayStart} type="button" aria-pressed={selected === day} onClick={() => setSelectedDate(day.dayStart)}>
                  {index === 0 ? "Today" : index === 1 ? "Tomorrow" : weekday.format(day.dayStart)}
                  <span>{calendarDate.format(day.dayStart)}</span>
                </button>
              ))}
            </div>
          )}
          <ScheduleDay day={selected} />
        </>
      ) : (
        <p className="schedule-empty">{hasPattern ? "No upcoming times to estimate." : "Waiting for a recurring pattern in the logs."}</p>
      )}
    </SectionCard>
  );
}
