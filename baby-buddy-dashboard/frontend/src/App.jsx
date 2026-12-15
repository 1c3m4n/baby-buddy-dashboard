import { useRef, useState } from "react";
import { useBabyData } from "./hooks/useBabyData";
import { useTimers } from "./hooks/useTimers";
import { UnitContext } from "./utils/units";
import { Icons } from "./components/Icons";
import { colors } from "./utils/colors";
import { getAge, formatElapsed } from "./utils/formatters";
import { getCommonFeeding } from "./utils/feedingInsights";
import OverviewTab from "./tabs/OverviewTab";
import GrowthTab from "./tabs/GrowthTab";
import NotesTab from "./tabs/NotesTab";
import FeedingForm from "./components/forms/FeedingForm";
import SleepForm from "./components/forms/SleepForm";
import DiaperForm from "./components/forms/DiaperForm";
import TemperatureForm from "./components/forms/TemperatureForm";
import TummyTimeForm from "./components/forms/TummyTimeForm";
import PumpingForm from "./components/forms/PumpingForm";
import MedicationForm from "./components/forms/MedicationForm";
import NoteForm from "./components/forms/NoteForm";
import WeightForm from "./components/forms/WeightForm";
import HeightForm from "./components/forms/HeightForm";
import TimerButton from "./components/TimerButton";
import "./styles.css";

const TABS = [
  { id: "overview", label: "Overview", icon: <Icons.Activity /> },
  { id: "growth", label: "Growth", icon: <Icons.TrendUp /> },
  { id: "notes", label: "Notes", icon: <Icons.StickyNote /> },
];

const ACTION_GROUPS = [
  {
    label: "Track",
    actions: [
      { id: "feeding", label: "Feeding", icon: <Icons.Bottle />, color: colors.feeding },
      { id: "pumping", label: "Pumping", icon: <Icons.Pump />, color: colors.pumping },
      { id: "sleep", label: "Sleep", icon: <Icons.Moon />, color: colors.sleep },
      { id: "diaper", label: "Diaper", icon: <Icons.Droplet />, color: colors.diaper },
      { id: "tummy", label: "Tummy", icon: <Icons.Sun />, color: colors.tummy },
    ],
  },
  {
    label: "Measure",
    actions: [
      { id: "temp", label: "Temp", icon: <Icons.Temp />, color: colors.temp },
      { id: "vitamins", label: "Vitamins", icon: <Icons.Temp />, color: colors.temp },
      { id: "weight", label: "Weight", icon: <Icons.Weight />, color: colors.growth },
      { id: "height", label: "Height", icon: <Icons.Ruler />, color: colors.height },
    ],
  },
  {
    label: "Note",
    actions: [
      { id: "note", label: "Note", icon: <Icons.StickyNote />, color: colors.note },
    ],
  },
];

const TIMER_TYPES = [
  { id: "feeding", label: "Feeding", icon: <Icons.Bottle />, color: colors.feeding },
  { id: "pumping", label: "Pumping", icon: <Icons.Pump />, color: colors.pumping },
  { id: "sleep", label: "Sleep", icon: <Icons.Moon />, color: colors.sleep },
  { id: "tummy", label: "Tummy Time", icon: <Icons.Sun />, color: colors.tummy },
];

const TIMER_SHORTCUTS = TIMER_TYPES.filter(({ id }) => id === "feeding" || id === "sleep");

function toLocalDatetime(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function timerNameToType(name) {
  if (!name) return "feeding";
  const n = name.toLowerCase();
  if (n.includes("sleep")) return "sleep";
  if (n.includes("tummy")) return "tummy";
  if (n.includes("pump")) return "pumping";
  return "feeding";
}

export default function App() {
  const data = useBabyData();
  const timer = useTimers(data.timers, data.child?.id);
  const [activeTab, setActiveTab] = useState("overview");
  const [modal, setModal] = useState(null);
  const [showActions, setShowActions] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState("Track");
  const [showTimerPicker, setShowTimerPicker] = useState(false);
  const [editingTimerId, setEditingTimerId] = useState(null);

  const startingTimers = useRef(new Set());
  const [starting, setStarting] = useState([]);
  const [timerError, setTimerError] = useState("");

  const startTimer = async (type) => {
    const key = `${data.child?.id}:${type}`;
    if (!data.child || startingTimers.current.has(key)) return;
    startingTimers.current.add(key);
    setStarting([...startingTimers.current]);
    setTimerError("");
    try {
      await timer.startTimer(type);
    } catch {
      setTimerError(`Could not start the ${type.replace("tummy", "tummy time")} timer. Try again.`);
    } finally {
      startingTimers.current.delete(key);
      setStarting([...startingTimers.current]);
    }
  };

  const openTimerForm = (active) => {
    setModal({ type: timerNameToType(active.name), timerId: active.id });
  };

  const timerStartInput = (t) => (
    <input
      type="datetime-local"
      aria-label="Timer start time"
      className="timer-edit-input"
      defaultValue={toLocalDatetime(t.start)}
      autoFocus
      onBlur={(e) => {
        if (e.target.value) {
          timer.editTimer(t.id, `${e.target.value}:00`);
        }
        setEditingTimerId(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.target.blur();
        if (e.key === "Escape") setEditingTimerId(null);
      }}
    />
  );

  const closeModal = () => setModal(null);
  const handleFormDone = () => {
    if (modal?.timerId != null) timer.stopTimer(modal.timerId);
    closeModal();
    data.refetch();
  };

  if (data.loading) {
    return (
      <div className="app-loading">
        <div className="loading-spinner" />
        <span style={{ color: "var(--text-muted)", fontSize: 14 }}>Loading...</span>
      </div>
    );
  }

  const childTimers = timer.activeTimers.filter(t => t.child === data.child?.id);
  const shortcutTimers = Object.fromEntries(TIMER_SHORTCUTS.map(({ id }) => [
    id, childTimers.find(t => t.name.trim().toLowerCase() === id),
  ]));

  return (
    <UnitContext.Provider value={data.unitSystem}>
    <div className="app">
      {/* Header */}
      <header className="app-header fade-in">
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div className="avatar">
            {data.child?.picture ? (
              <img src={data.child.picture} alt={data.child.first_name} className="avatar-img" />
            ) : (
              <Icons.Baby />
            )}
          </div>
          <div>
            <h1 className="baby-name">
              {data.child?.first_name || "Baby"}
            </h1>
            {data.child?.birth_date && (
              <span className="baby-age">{getAge(data.child.birth_date)}</span>
            )}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {data.error && (
            <span className="sync-error">Connection error</span>
          )}
          {data.lastSync && !data.error && (
            <span className="sync-time">
              {data.lastSync.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
          <button className="refresh-btn" onClick={data.refetch} title="Refresh">
            <Icons.Activity />
          </button>
        </div>
      </header>

      {/* Child Switcher (only when 2+ children) */}
      {data.children.length >= 2 && (
        <div className="child-switcher fade-in">
          {data.children.map((c) => (
            <button
              key={c.id}
              className={`child-chip${c.id === data.child?.id ? " child-chip-active" : ""}`}
              onClick={() => data.selectChild(c.id)}
            >
              {c.first_name}
            </button>
          ))}
        </div>
      )}

      <div className="timer-shortcuts fade-in" role="group" aria-label="Timer shortcuts">
        {TIMER_SHORTCUTS.map(({ id, label, icon, color }) => {
          const active = shortcutTimers[id];
          const pending = starting.includes(`${data.child?.id}:${id}`);
          const action = pending ? "Starting" : active ? "End" : "Start";
          return (
            <div key={id} className="timer-shortcut-item" style={{ "--timer-accent": color }}>
              <button
                type="button"
                className="timer-shortcut"
                data-running={Boolean(active)}
                disabled={!data.child || pending}
                aria-label={`${action} ${label.toLowerCase()} timer`}
                onClick={() => active ? openTimerForm(active) : startTimer(id)}
              >
                <span className="timer-shortcut-icon" aria-hidden="true">{icon}</span>
                <span className="timer-shortcut-label">{action} {label.toLowerCase()}</span>
                {active && <span className="timer-shortcut-elapsed" role="timer">
                  {formatElapsed(Math.max(0, timer.elapsedMap[active.id] || 0))}
                </span>}
              </button>
              {active && <div className="timer-shortcut-tools">
                {editingTimerId === active.id ? timerStartInput(active) : (
                  <button type="button" aria-label={`Edit ${id} timer start`} onClick={() => setEditingTimerId(active.id)}>
                    Edit start
                  </button>
                )}
                <button type="button" aria-label={`Discard ${id} timer`} onClick={() => timer.discardTimer(active.id)}>
                  Discard
                </button>
              </div>}
            </div>
          );
        })}
      </div>
      {timerError && <p className="timer-shortcut-error" role="alert">{timerError}</p>}

      {/* Active Timer Bars */}
      {timer.activeTimers.filter(t => shortcutTimers[t.name.trim().toLowerCase()]?.id !== t.id).map((t) => (
        <div key={t.id} className="timer-bar fade-in">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="timer-pulse" />
            <Icons.Timer />
            <span style={{ fontSize: 13, fontWeight: 500 }}>
              {t.name}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {editingTimerId === t.id ? (
              timerStartInput(t)
            ) : (
              <span
                className="timer-elapsed"
                style={{ cursor: "pointer" }}
                title="Click to edit start time"
                onClick={() => setEditingTimerId(t.id)}
              >
                {formatElapsed(timer.elapsedMap[t.id] || 0)}
              </span>
            )}
            <button
              className="timer-save-btn"
              onClick={() => openTimerForm(t)}
            >
              Save
            </button>
            <button
              className="timer-discard-btn"
              onClick={() => timer.discardTimer(t.id)}
            >
              <Icons.X />
            </button>
          </div>
        </div>
      ))}

      {/* Tab Navigation */}
      <nav className="tab-nav fade-in">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            className={`tab-btn ${activeTab === tab.id ? "tab-active" : ""}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Tab Content */}
      <main className="tab-content">
        {activeTab === "overview" && (
          <OverviewTab
            feedings={data.feedings}
            recentFeedings={data.recentFeedings}
            weeklyFeedings={data.weeklyFeedings}
            pumpings={data.pumpings}
            weeklyPumpings={data.weeklyPumpings}
            medication={data.medication}
            recentSleep={data.recentSleep}
            recentChanges={data.recentChanges}
            sleepEntries={data.sleepEntries}
            weeklySleep={data.weeklySleep}
            monthlyFeedings={data.monthlyFeedings}
            monthlySleep={data.monthlySleep}
            sleepTimer={shortcutTimers.sleep?.start}
            feedingTimer={shortcutTimers.feeding?.start}
            birthDate={data.child?.birth_date}
            changes={data.changes}
            tummyTimes={data.tummyTimes}
            weeklyTummyTimes={data.weeklyTummyTimes}
            weights={data.weights}
            onEditEntry={(type, entry) => setModal({ type, entry })}
            onLogVitamins={(defaultName) => setModal({ type: "vitamins", defaultName })}
          />
        )}
        {activeTab === "growth" && (
          <GrowthTab
            weights={data.weights}
            heights={data.heights}
            monthlyFeedings={data.monthlyFeedings}
            monthlySleep={data.monthlySleep}
            onEditEntry={(type, entry) => setModal({ type, entry })}
          />
        )}
        {activeTab === "notes" && (
          <NotesTab
            notes={data.notes}
            onEditEntry={(type, entry) => setModal({ type, entry })}
          />
        )}
      </main>

      {/* Quick Action FAB */}
      <div className="fab-container">
        {showActions && (
          <div className="fab-menu fade-in">
            {ACTION_GROUPS.map((group) => {
              const isOpen = expandedGroup === group.label;
              return (
                <div key={group.label} className="fab-group">
                  <button
                    className={`fab-group-label${isOpen ? " fab-group-label-active" : ""}`}
                    onClick={() => setExpandedGroup(isOpen ? null : group.label)}
                  >
                    {group.label}
                  </button>
                  {isOpen && (
                    <div className="fab-group-items">
                      {group.actions.map((action) => (
                        <button
                          key={action.id}
                          className="fab-action"
                          onClick={() => {
                            setModal({ type: action.id });
                            setShowActions(false);
                          }}
                        >
                          <span
                            className="fab-action-icon"
                            style={{ background: `${action.color}18`, color: action.color }}
                          >
                            {action.icon}
                          </span>
                          <span className="fab-action-label">{action.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {showTimerPicker && (
          <div className="fab-menu fade-in" style={{ right: 76 }}>
            {TIMER_TYPES.map((t) => (
              <button
                key={t.id}
                className="fab-action"
                disabled={Boolean(shortcutTimers[t.id]) || starting.includes(`${data.child?.id}:${t.id}`)}
                onClick={() => {
                  startTimer(t.id);
                  setShowTimerPicker(false);
                }}
              >
                <span
                  className="fab-action-icon"
                  style={{ background: `${t.color}18`, color: t.color }}
                >
                  {t.icon}
                </span>
                <span className="fab-action-label">{t.label}</span>
              </button>
            ))}
          </div>
        )}
        <TimerButton
          label="Timer"
          icon={<Icons.Timer />}
          color={colors.feeding}
          active={false}
          onClick={() => {
            setShowTimerPicker(!showTimerPicker);
            setShowActions(false);
          }}
        />
        <button
          className="fab-btn"
          style={{ background: showActions ? "var(--text-muted)" : colors.feeding }}
          onClick={() => { setShowActions(!showActions); setShowTimerPicker(false); setExpandedGroup("Track"); }}
        >
          <span style={{ transform: showActions ? "rotate(45deg)" : "none", transition: "transform 0.2s", display: "flex" }}>
            <Icons.Plus />
          </span>
        </button>
      </div>

      {/* Modals */}
      {modal?.type === "feeding" && (
        <FeedingForm
          childId={data.child?.id}
          timerId={modal.timerId}
          entry={modal.entry}
          defaultFeeding={modal.timerId
            ? getCommonFeeding(data.weeklyFeedings) ?? getCommonFeeding(data.recentFeedings)
            : null}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
      {modal?.type === "sleep" && (
        <SleepForm
          childId={data.child?.id}
          timerId={modal.timerId}
          entry={modal.entry}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
      {modal?.type === "diaper" && (
        <DiaperForm
          childId={data.child?.id}
          entry={modal.entry}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
      {modal?.type === "temp" && (
        <TemperatureForm
          childId={data.child?.id}
          entry={modal.entry}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
      {modal?.type === "vitamins" && (
        <MedicationForm
          childId={data.child?.id}
          entry={modal.entry}
          defaultName={modal.defaultName}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
      {modal?.type === "tummy" && (
        <TummyTimeForm
          childId={data.child?.id}
          timerId={modal.timerId}
          entry={modal.entry}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
      {modal?.type === "pumping" && (
        <PumpingForm
          childId={data.child?.id}
          timerId={modal.timerId}
          entry={modal.entry}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
      {modal?.type === "weight" && (
        <WeightForm
          childId={data.child?.id}
          entry={modal.entry}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
      {modal?.type === "height" && (
        <HeightForm
          childId={data.child?.id}
          entry={modal.entry}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
      {modal?.type === "note" && (
        <NoteForm
          childId={data.child?.id}
          entry={modal.entry}
          onDone={handleFormDone}
          onClose={closeModal}
        />
      )}
    </div>
    </UnitContext.Provider>
  );
}
