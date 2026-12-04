import type { MouseEvent } from 'react'
import { Timer as TimerIcon, Play, Pause, Sprout, Leaf, Trees, Flower2, AlertTriangle } from 'lucide-react'
import useTimerStore, { formatTime, plantStageLabel, type PlantState } from '../../stores/useTimerStore'
import useAppStore from '../../stores/appStore'
import { Kbd } from '../ui/Controls'
import { isMacPlatform } from '../shared/KeyboardShortcutsModal'

function PlantStageIcon({ state, size = 12 }: { state: PlantState; size?: number }) {
  switch (state) {
    case 'sprout':
      return <Leaf size={size} aria-hidden="true" />
    case 'plant':
      return <Trees size={size} aria-hidden="true" />
    case 'flower':
      return <Flower2 size={size} aria-hidden="true" />
    case 'dead':
      return <AlertTriangle size={size} aria-hidden="true" />
    default:
      return <Sprout size={size} aria-hidden="true" />
  }
}

export default function PomodoroWidget() {
  const collapsed = useAppStore((s) => s.sidebarCollapsed)
  const setPomodoroModalOpen = useAppStore((s) => s.setPomodoroModalOpen)
  const { timeLeft, status, plantState, focusLost, start, pause, resume, mode } = useTimerStore()

  const handleAction = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (status === 'idle') start()
    else if (status === 'running') pause()
    else if (status === 'paused') resume()
  }

  const isActive = status === 'running' || status === 'paused'
  const isMac = isMacPlatform()
  const shortcutLabel = isMac ? '⌘9' : 'Ctrl+9'

  return (
    <div
      className={`sidebar-link ${isActive ? 'active' : ''}`}
      style={{ position: 'relative' }}
    >
      <button
        type="button"
        onClick={() => setPomodoroModalOpen(true)}
        className="flex flex-1 min-w-0 items-center gap-2.5 bg-transparent border-0 p-0 text-left text-inherit cursor-pointer"
        title={`Pomodoro Timer (${shortcutLabel})`}
        aria-label={collapsed ? 'Pomodoro Timer' : undefined}
      >
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <TimerIcon
            className="sidebar-link-icon"
            style={{ color: isActive ? 'var(--color-accent)' : 'inherit' }}
          />
          {collapsed && isActive && (
            <span
              title={plantStageLabel(plantState)}
              style={{
                position: 'absolute',
                bottom: -5,
                right: -5,
                color: focusLost ? 'var(--color-error)' : 'var(--color-success)',
              }}
            >
              <PlantStageIcon state={plantState} size={10} />
            </span>
          )}
        </div>

        <span
          className="sidebar-link-label"
          style={{
            color: isActive ? 'var(--color-accent)' : 'inherit',
            display: 'flex',
            flexDirection: 'column',
            lineHeight: 1.2,
          }}
        >
          {isActive ? (mode === 'pomodoro' ? 'Focusing...' : 'Break Time') : 'Pomodoro'}
          {isActive && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: '10px',
                fontWeight: 600,
                color: focusLost ? 'var(--color-error)' : 'var(--color-text-secondary)',
                fontFamily: 'var(--font-mono)',
                marginTop: '2px',
              }}
            >
              <PlantStageIcon state={plantState} size={10} />
              <span>{formatTime(timeLeft)}</span>
            </span>
          )}
        </span>
      </button>

      {!collapsed && !isActive && (
        <Kbd className="ml-auto hide-on-mobile">{shortcutLabel}</Kbd>
      )}

      {!collapsed && isActive && (
        <button
          type="button"
          onClick={handleAction}
          className="btn btn-ghost"
          aria-label={status === 'running' ? 'Pause Pomodoro timer' : 'Resume Pomodoro timer'}
          style={{
            padding: '2px',
            minHeight: 0,
            borderRadius: 'var(--radius-full)',
            marginLeft: 'auto',
          }}
        >
          {status === 'running' ? <Pause size={14} /> : <Play size={14} />}
        </button>
      )}
    </div>
  )
}
