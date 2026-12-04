import { useMemo } from 'react'
import { Flame } from 'lucide-react'

export interface StudySessionDay {
  date: string
  count: number
}

/** Parses YYYY-MM-DD string into local midnight Date. */
function parseLocalMidnight(dateStr: string): Date {
  const parts = dateStr.split('-')
  const y = Number(parts[0] || 1970)
  const m = Number(parts[1] || 1)
  const d = Number(parts[2] || 1)
  return new Date(y, m - 1, d)
}

/** Returns local midnight for an existing Date so DST transitions never skew day steps. */
function toLocalMidnight(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** Steps by exact calendar days anchored to local midnight. */
function addCalendarDays(localMidnight: Date, deltaDays: number): Date {
  return new Date(
    localMidnight.getFullYear(),
    localMidnight.getMonth(),
    localMidnight.getDate() + deltaDays,
  )
}

/** Formats local Date object into YYYY-MM-DD. */
function formatDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function getColor(count: number): string {
  if (count === 0) return 'var(--color-surface-low)'
  if (count <= 5) return 'color-mix(in srgb, var(--color-ok) 35%, var(--color-surface-low))'
  if (count <= 15) return 'color-mix(in srgb, var(--color-ok) 68%, var(--color-surface-low))'
  return 'var(--color-ok)'
}

export interface StudyHeatmapProps {
  sessions?: ReadonlyArray<StudySessionDay>
  todayDate?: Date
}

export default function StudyHeatmap({ sessions = [], todayDate }: StudyHeatmapProps) {
  const { weeks, currentStreak, maxStreak, totalReviews } = useMemo(() => {
    const sessionMap: Record<string, number> = {}
    let total = 0
    sessions.forEach((s) => {
      sessionMap[s.date] = s.count
      total += s.count
    })

    const end = toLocalMidnight(todayDate ?? new Date())
    const todayStr = formatDate(end)
    const yesterday = addCalendarDays(end, -1)

    let cStreak = 0
    let checkDate = sessionMap[todayStr] ? end : yesterday
    while ((sessionMap[formatDate(checkDate)] ?? 0) > 0) {
      cStreak++
      checkDate = addCalendarDays(checkDate, -1)
    }

    let mStreak = 0
    const allDates = new Set(Object.keys(sessionMap))
    for (const date of allDates) {
      if ((sessionMap[date] ?? 0) <= 0) continue
      let run = 1
      let d = addCalendarDays(parseLocalMidnight(date), -1)
      while ((sessionMap[formatDate(d)] ?? 0) > 0) {
        run++
        d = addCalendarDays(d, -1)
      }
      if (run > mStreak) mStreak = run
    }

    // Generate 365-day Sunday-aligned grid using local midnight steps (DST-safe)
    const windowStart = addCalendarDays(end, -364)
    const start = addCalendarDays(windowStart, -windowStart.getDay())

    const gridWeeks: Array<Array<StudySessionDay | null>> = []
    let currentWeek: Array<StudySessionDay | null> = []
    let curr = start
    const endTime = end.getTime()

    while (curr.getTime() <= endTime) {
      const dStr = formatDate(curr)
      currentWeek.push({
        date: dStr,
        count: sessionMap[dStr] || 0,
      })
      if (currentWeek.length === 7) {
        gridWeeks.push(currentWeek)
        currentWeek = []
      }
      curr = addCalendarDays(curr, 1)
    }

    if (currentWeek.length > 0) {
      while (currentWeek.length < 7) {
        currentWeek.push(null)
      }
      gridWeeks.push(currentWeek)
    }

    return { weeks: gridWeeks, currentStreak: cStreak, maxStreak: mStreak, totalReviews: total }
  }, [sessions, todayDate])

  return (
    <div className="bg-surface-container-low rounded-xl p-4 sm:p-6 border border-outline-variant mb-8">
      <div className="flex justify-between items-start mb-4 flex-wrap gap-4">
        <div>
          <h3 className="font-serif text-lg font-normal text-on-surface">Study Activity</h3>
          <p className="text-sm text-on-surface-variant tabular-nums">
            {totalReviews} reviews in the last year
          </p>
        </div>
        <div className="flex gap-6">
          <div>
            <div className="text-xs text-on-surface-variant uppercase tracking-wider">Current Streak</div>
            <div className="font-mono text-xl font-semibold text-on-surface tabular-nums">
              {currentStreak} <span className="text-sm font-sans font-normal text-on-surface-variant">days</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-on-surface-variant uppercase tracking-wider">Max Streak</div>
            <div className="font-mono text-xl font-semibold text-on-surface tabular-nums">
              {maxStreak} <span className="text-sm font-sans font-normal text-on-surface-variant">days</span>
            </div>
          </div>
        </div>
      </div>

      {totalReviews === 0 && (
        <div
          id="study-heatmap-empty-tip"
          className="mb-4 px-3 py-2 bg-surface-container rounded-lg text-xs text-on-surface-variant flex items-center gap-2 border border-outline-variant"
        >
          <Flame size={14} className="shrink-0 text-[var(--color-brand)]" aria-hidden="true" />
          <span>
            <strong className="text-on-surface">First time here?</strong> Complete one review to start tracking your study streak.
          </span>
        </div>
      )}

      <div className="overflow-x-auto pb-2">
        <div className="flex gap-1 w-max">
          {weeks.map((week, i) => (
            <div key={i} className="flex flex-col gap-1">
              {week.map((day, j) => {
                if (!day) return <div key={j} style={{ width: 12, height: 12 }} />
                return (
                  <div
                    key={day.date}
                    title={`${day.count} reviews on ${day.date}`}
                    data-date={day.date}
                    style={{
                      width: 12,
                      height: 12,
                      backgroundColor: getColor(day.count),
                      borderRadius: 2,
                    }}
                  />
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
