/**
 * @fileoverview Pomodoro Timer State Machine and Store
 * Manages the global state of the Pomodoro timer, including durations, modes, and progress.
 * Integrates with a "plant" growth metaphor to incentivize studying.
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type TimerMode = 'pomodoro' | 'shortBreak' | 'longBreak'
export type TimerStatus = 'idle' | 'running' | 'paused' | 'finished'
export type PlantState = 'seed' | 'sprout' | 'plant' | 'flower' | 'dead'

export const MIN_TIMER_DURATION_MS = 60_000
export const MAX_TIMER_DURATION_MS = 180 * 60_000

const PLANT_LABELS: Record<PlantState, string> = {
  seed: 'Seed',
  sprout: 'Sprout',
  plant: 'Growing',
  flower: 'Blooming',
  dead: 'Wilted',
}

/** Human-readable focus plant growth stage (replaces raw emoji badges). */
export const plantStageLabel = (state: PlantState): string => PLANT_LABELS[state] ?? 'Seed'

/** Clamp a timer duration cleanly to [1m, 180m] so corrupted values cannot produce 0/NaN. */
export function clampTimerDurationMs(ms: number, fallbackMs: number): number {
  if (!Number.isFinite(ms)) return fallbackMs
  return Math.min(MAX_TIMER_DURATION_MS, Math.max(MIN_TIMER_DURATION_MS, Math.round(ms)))
}

/** 90_000 → "01:30". */
export function formatTime(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0
  const totalSec = Math.floor(safeMs / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
}

export type TimerDurations = Record<TimerMode, number>

const POMODORO_DURATIONS: TimerDurations = {
  pomodoro: 25 * 60 * 1000,
  shortBreak: 5 * 60 * 1000,
  longBreak: 15 * 60 * 1000,
}

export interface TimerStoreState {
  durations: TimerDurations
  setDuration: (mode: TimerMode, ms: number) => void

  isStrictMode: boolean
  setStrictMode: (isStrict: boolean) => void

  mode: TimerMode
  status: TimerStatus
  timeLeft: number
  endTime: number | null
  focusLost: boolean
  plantState: PlantState
  taskName: string

  setTaskName: (name: string) => void
  start: () => void
  pause: () => void
  resume: () => void
  stop: () => void
  addTime: (ms: number) => void
  setMode: (newMode: TimerMode) => void
  tick: () => void
  killPlant: () => void
  reset: () => void
}

const useTimerStore = create<TimerStoreState>()(
  persist(
    (set, get) => ({
      durations: POMODORO_DURATIONS,
      setDuration: (mode, ms) =>
        set((state) => ({
          durations: {
            ...state.durations,
            [mode]: clampTimerDurationMs(ms, POMODORO_DURATIONS[mode]),
          },
        })),

      isStrictMode: true,
      setStrictMode: (isStrict) => set({ isStrictMode: isStrict }),

      mode: 'pomodoro',
      status: 'idle',
      timeLeft: POMODORO_DURATIONS.pomodoro,
      endTime: null,
      focusLost: false,
      plantState: 'seed',
      taskName: '',

      setTaskName: (name) => set({ taskName: name }),

      start: () => {
        const { timeLeft, mode, durations } = get()
        const safeTimeLeft =
          Number.isFinite(timeLeft) && timeLeft > 0
            ? timeLeft
            : clampTimerDurationMs(durations[mode], POMODORO_DURATIONS[mode])
        set({
          status: 'running',
          timeLeft: safeTimeLeft,
          endTime: Date.now() + safeTimeLeft,
          focusLost: false,
          plantState: mode === 'pomodoro' ? 'seed' : 'flower',
        })
      },

      pause: () => {
        const { endTime } = get()
        if (!endTime) return
        const remaining = Math.max(0, endTime - Date.now())
        set({ status: 'paused', timeLeft: remaining, endTime: null })
      },

      resume: () => {
        const { timeLeft } = get()
        const safeTimeLeft = Number.isFinite(timeLeft) ? Math.max(0, timeLeft) : 0
        set({ status: 'running', endTime: Date.now() + safeTimeLeft })
      },

      stop: () => {
        const { mode, durations } = get()
        const nextDuration = clampTimerDurationMs(durations[mode], POMODORO_DURATIONS[mode])
        set({
          status: 'idle',
          timeLeft: nextDuration,
          endTime: null,
          focusLost: false,
          plantState: mode === 'pomodoro' ? 'seed' : 'flower',
        })
      },

      addTime: (ms) => {
        const { status, timeLeft, endTime } = get()
        const delta = Number.isFinite(ms) ? ms : 0
        const baseTimeLeft = Number.isFinite(timeLeft) ? timeLeft : 0
        const newTimeLeft = Math.max(0, baseTimeLeft + delta)

        if (status === 'running') {
          set({
            timeLeft: newTimeLeft,
            endTime: endTime ? Math.max(Date.now(), endTime + delta) : Date.now() + newTimeLeft,
          })
        } else {
          set({ timeLeft: newTimeLeft })
        }
      },

      setMode: (newMode) => {
        const { durations } = get()
        const nextDuration = clampTimerDurationMs(durations[newMode], POMODORO_DURATIONS[newMode])
        set({
          mode: newMode,
          status: 'idle',
          timeLeft: nextDuration,
          endTime: null,
          focusLost: false,
          plantState: newMode === 'pomodoro' ? 'seed' : 'flower',
        })
      },

      tick: () => {
        const { status, endTime, mode, durations } = get()
        if (status !== 'running' || !endTime) return

        const remaining = Math.max(0, endTime - Date.now())

        if (remaining === 0) {
          set({
            status: 'finished',
            timeLeft: 0,
            endTime: null,
            plantState: 'flower',
          })
        } else if (mode === 'pomodoro') {
          const durationMs = clampTimerDurationMs(durations.pomodoro, POMODORO_DURATIONS.pomodoro)
          const progress = Math.min(1, Math.max(0, 1 - remaining / durationMs))
          let newPlantState: PlantState = 'seed'
          if (progress > 0.75) newPlantState = 'flower'
          else if (progress > 0.5) newPlantState = 'plant'
          else if (progress > 0.25) newPlantState = 'sprout'

          set({ timeLeft: remaining, plantState: newPlantState })
        } else {
          set({ timeLeft: remaining })
        }
      },

      killPlant: () => {
        set({
          focusLost: true,
          plantState: 'dead',
          status: 'paused',
          endTime: null,
        })
      },

      reset: () => {
        set({
          durations: POMODORO_DURATIONS,
          isStrictMode: true,
          mode: 'pomodoro',
          status: 'idle',
          timeLeft: POMODORO_DURATIONS.pomodoro,
          endTime: null,
          focusLost: false,
          plantState: 'seed',
          taskName: '',
        })
      },
    }),
    {
      name: 'toolbox_timer_settings',
      partialize: (state) => ({
        durations: state.durations,
        isStrictMode: state.isStrictMode,
        taskName: state.taskName,
      }),
    },
  ),
)

export default useTimerStore
