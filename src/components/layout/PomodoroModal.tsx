import { useEffect, useId, useState } from 'react'
import {
  X,
  Play,
  Pause,
  Square,
  Settings2,
  Timer as TimerIcon,
  Sprout,
  Leaf,
  Trees,
  Flower2,
  AlertTriangle,
} from 'lucide-react'
import useTimerStore, {
  clampTimerDurationMs,
  formatTime,
  plantStageLabel,
  type PlantState,
  type TimerMode,
} from '../../stores/useTimerStore'

const TIMER_MODES: readonly TimerMode[] = ['pomodoro', 'shortBreak', 'longBreak']

function PlantStageVisual({ state, focusLost }: { state: PlantState; focusLost: boolean }) {
  const color = focusLost ? 'var(--color-error)' : 'var(--color-success)'
  const props = { size: 36, style: { color }, 'aria-hidden': true as const }
  switch (state) {
    case 'sprout':
      return <Leaf {...props} />
    case 'plant':
      return <Trees {...props} />
    case 'flower':
      return <Flower2 {...props} />
    case 'dead':
      return <AlertTriangle {...props} />
    default:
      return <Sprout {...props} />
  }
}

export interface PomodoroModalProps {
  onClose: () => void
}

export default function PomodoroModal({ onClose }: PomodoroModalProps) {
  const {
    mode,
    setMode,
    status,
    timeLeft,
    durations,
    setDuration,
    start,
    pause,
    resume,
    stop,
    isStrictMode,
    setStrictMode,
    taskName,
    setTaskName,
    plantState,
    focusLost,
    addTime,
  } = useTimerStore()

  const titleId = useId()
  const pomoInputId = useId()
  const shortInputId = useId()
  const longInputId = useId()
  const strictInputId = useId()

  const [isEditingSettings, setIsEditingSettings] = useState(false)
  const [tempDurations, setTempDurations] = useState({
    pomodoro: Math.max(1, Math.round((durations.pomodoro || 25 * 60000) / 60000)),
    shortBreak: Math.max(1, Math.round((durations.shortBreak || 5 * 60000) / 60000)),
    longBreak: Math.max(1, Math.round((durations.longBreak || 15 * 60000) / 60000)),
  })

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const handleSaveSettings = () => {
    setDuration('pomodoro', clampTimerDurationMs(tempDurations.pomodoro * 60000, 25 * 60000))
    setDuration('shortBreak', clampTimerDurationMs(tempDurations.shortBreak * 60000, 5 * 60000))
    setDuration('longBreak', clampTimerDurationMs(tempDurations.longBreak * 60000, 15 * 60000))
    setIsEditingSettings(false)
    if (status === 'idle') {
      setMode(mode)
    }
  }

  const totalMs = clampTimerDurationMs(durations[mode], 25 * 60000)
  const safeTimeLeft = Number.isFinite(timeLeft) ? Math.max(0, timeLeft) : totalMs
  const progress =
    status === 'finished' ? 1 : Math.min(1, Math.max(0, 1 - safeTimeLeft / totalMs))
  const radius = 60
  const circumference = 2 * Math.PI * radius
  const strokeDashoffset = circumference - progress * circumference

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      style={{
        zIndex: 9999,
        backdropFilter: 'blur(12px)',
        backgroundColor: 'rgba(0, 0, 0, 0.45)',
      }}
    >
      <div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 400, width: '100%', position: 'relative' }}
      >
        <div
          className="modal-header"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 'var(--space-4)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <TimerIcon size={20} style={{ color: 'var(--color-primary)' }} />
            <h2 id={titleId} style={{ fontSize: 'var(--text-lg)', fontWeight: 600, margin: 0 }}>
              Pomodoro Timer
            </h2>
          </div>
          <button type="button" className="btn btn-ghost p-1" onClick={onClose} aria-label="Close Pomodoro">
            <X size={20} />
          </button>
        </div>

        {isEditingSettings ? (
          <div className="settings-view">
            <h3 style={{ marginBottom: 'var(--space-4)', fontWeight: 600 }}>Timer Settings</h3>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
                marginBottom: 'var(--space-6)',
              }}
            >
              <div>
                <label
                  htmlFor={pomoInputId}
                  style={{
                    display: 'block',
                    fontSize: 'var(--text-sm)',
                    marginBottom: 'var(--space-1)',
                  }}
                >
                  Pomodoro (minutes)
                </label>
                <input
                  id={pomoInputId}
                  type="number"
                  min={1}
                  max={180}
                  className="input"
                  value={tempDurations.pomodoro}
                  onChange={(e) =>
                    setTempDurations({
                      ...tempDurations,
                      pomodoro: Math.max(1, Math.min(180, Number(e.target.value) || 1)),
                    })
                  }
                  style={{
                    width: '100%',
                    padding: 'var(--space-2)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-surface)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor={shortInputId}
                  style={{
                    display: 'block',
                    fontSize: 'var(--text-sm)',
                    marginBottom: 'var(--space-1)',
                  }}
                >
                  Short Break (minutes)
                </label>
                <input
                  id={shortInputId}
                  type="number"
                  min={1}
                  max={180}
                  className="input"
                  value={tempDurations.shortBreak}
                  onChange={(e) =>
                    setTempDurations({
                      ...tempDurations,
                      shortBreak: Math.max(1, Math.min(180, Number(e.target.value) || 1)),
                    })
                  }
                  style={{
                    width: '100%',
                    padding: 'var(--space-2)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-surface)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor={longInputId}
                  style={{
                    display: 'block',
                    fontSize: 'var(--text-sm)',
                    marginBottom: 'var(--space-1)',
                  }}
                >
                  Long Break (minutes)
                </label>
                <input
                  id={longInputId}
                  type="number"
                  min={1}
                  max={180}
                  className="input"
                  value={tempDurations.longBreak}
                  onChange={(e) =>
                    setTempDurations({
                      ...tempDurations,
                      longBreak: Math.max(1, Math.min(180, Number(e.target.value) || 1)),
                    })
                  }
                  style={{
                    width: '100%',
                    padding: 'var(--space-2)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-surface)',
                    color: 'var(--color-text)',
                  }}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginTop: 'var(--space-2)',
                }}
              >
                <label htmlFor={strictInputId} style={{ cursor: 'pointer' }}>
                  <div style={{ fontWeight: 500 }}>Strict Mode</div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)' }}>
                    Resets focus plant if you switch tabs
                  </div>
                </label>
                <input
                  id={strictInputId}
                  type="checkbox"
                  checked={isStrictMode}
                  onChange={(e) => setStrictMode(e.target.checked)}
                  style={{ width: 20, height: 20 }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn btn-ghost" onClick={() => setIsEditingSettings(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={handleSaveSettings}>
                Save
              </button>
            </div>
          </div>
        ) : (
          <div
            className="timer-view"
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}
          >
            <div style={{ display: 'flex', gap: '8px', marginBottom: 'var(--space-6)' }}>
              {TIMER_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`btn ${mode === m ? 'btn-primary' : 'btn-ghost'}`}
                  style={{ padding: 'var(--space-1) var(--space-3)', fontSize: 'var(--text-sm)' }}
                  onClick={() => setMode(m)}
                  disabled={status === 'running' || status === 'paused'}
                >
                  {m === 'pomodoro' ? 'Pomodoro' : m === 'shortBreak' ? 'Short Break' : 'Long Break'}
                </button>
              ))}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '16px',
                marginBottom: 'var(--space-4)',
              }}
            >
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => addTime(-5 * 60000)}
                aria-label="Subtract 5 minutes"
                style={{
                  padding: '8px',
                  borderRadius: '50%',
                  color: 'var(--color-text-secondary)',
                }}
                title="Subtract 5 minutes"
              >
                -5m
              </button>

              <div style={{ position: 'relative', width: 200, height: 200 }}>
                <svg
                  width="200"
                  height="200"
                  viewBox="0 0 140 140"
                  style={{ transform: 'rotate(-90deg)' }}
                >
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    stroke="var(--color-border)"
                    strokeWidth="8"
                    fill="none"
                  />
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    stroke={mode === 'pomodoro' ? 'var(--color-primary)' : 'var(--color-success)'}
                    strokeWidth="8"
                    fill="none"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeDashoffset}
                    style={{ transition: 'stroke-dashoffset 1s linear' }}
                  />
                </svg>
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 4,
                      marginBottom: 'var(--space-2)',
                    }}
                  >
                    <PlantStageVisual state={plantState} focusLost={focusLost} />
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        color: focusLost ? 'var(--color-error)' : 'var(--color-text-secondary)',
                      }}
                    >
                      {plantStageLabel(plantState)}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: '2rem',
                      fontWeight: 700,
                      fontFamily: 'var(--font-mono)',
                      color: focusLost ? 'var(--color-error)' : 'var(--color-text)',
                      lineHeight: 1,
                    }}
                  >
                    {formatTime(safeTimeLeft)}
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => addTime(5 * 60000)}
                aria-label="Add 5 minutes"
                style={{
                  padding: '8px',
                  borderRadius: '50%',
                  color: 'var(--color-text-secondary)',
                }}
                title="Add 5 minutes"
              >
                +5m
              </button>
            </div>

            <div style={{ width: '100%', marginBottom: 'var(--space-6)' }}>
              <input
                type="text"
                aria-label="Focus task name"
                placeholder="What are you working on?"
                value={taskName}
                onChange={(e) => setTaskName(e.target.value)}
                disabled={status === 'running' || status === 'paused'}
                style={{
                  width: '100%',
                  padding: 'var(--space-2)',
                  textAlign: 'center',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: '1px dashed var(--color-border)',
                  color: 'var(--color-text)',
                  outline: 'none',
                  fontSize: 'var(--text-md)',
                }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              {status === 'idle' && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={start}
                  aria-label="Start timer"
                  style={{ borderRadius: 'var(--radius-full)', padding: 'var(--space-3)' }}
                >
                  <Play fill="currentColor" size={24} />
                </button>
              )}
              {status === 'running' && (
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={pause}
                  aria-label="Pause timer"
                  style={{ borderRadius: 'var(--radius-full)', padding: 'var(--space-3)' }}
                >
                  <Pause fill="currentColor" size={24} />
                </button>
              )}
              {status === 'paused' && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={resume}
                  aria-label="Resume timer"
                  style={{ borderRadius: 'var(--radius-full)', padding: 'var(--space-3)' }}
                >
                  <Play fill="currentColor" size={24} />
                </button>
              )}
              {(status === 'running' || status === 'paused' || status === 'finished') && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={stop}
                  aria-label="Stop and reset timer"
                  style={{ borderRadius: 'var(--radius-full)', padding: 'var(--space-3)' }}
                >
                  <Square fill="currentColor" size={24} />
                </button>
              )}

              {status === 'idle' && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setIsEditingSettings(true)}
                  aria-label="Timer settings"
                  style={{
                    position: 'absolute',
                    right: 'var(--space-6)',
                    bottom: 'var(--space-6)',
                  }}
                >
                  <Settings2 size={20} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
