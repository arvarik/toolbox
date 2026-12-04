import { Clock, Brain, Target, ArrowLeft } from 'lucide-react'
import { KitLogo } from '../ui'

export interface StudySessionStats {
  totalCards: number
  correctCards: number
  totalTimeMs: number
  ratings?: Record<number, number>
}

export interface StudySessionSummaryProps {
  stats: StudySessionStats
  onBack?: () => void
  onStudyAgain: () => void
}

/**
 * Calm editorial sheet displayed after finishing a study or review session.
 */
export default function StudySessionSummary({
  stats,
  onBack,
  onStudyAgain,
}: StudySessionSummaryProps) {
  const { totalCards, correctCards, totalTimeMs, ratings } = stats
  const accuracy = totalCards > 0 ? Math.round((correctCards / totalCards) * 100) : 0
  const avgTimePerCard = totalCards > 0 ? Math.round(totalTimeMs / totalCards / 1000) : 0
  const totalTimeSec = Math.round(totalTimeMs / 1000)
  const minutes = Math.floor(totalTimeSec / 60)
  const seconds = totalTimeSec % 60

  const ratingItems = [
    { q: 0, label: 'Again', color: 'var(--color-bad)' },
    { q: 3, label: 'Hard', color: 'var(--color-warn)' },
    { q: 4, label: 'Good', color: 'var(--color-ok)' },
    { q: 5, label: 'Easy', color: 'var(--color-brand)' },
  ]
  const countFor = (q: number) =>
    q === 0 ? (ratings?.[0] || 0) + (ratings?.[1] || 0) : ratings?.[q] || 0
  const maxRatingCount = Math.max(...ratingItems.map((r) => countFor(r.q)), 1)

  return (
    <div
      className="notebook-sheet mx-auto max-w-xl rounded-2xl p-6 sm:p-8 border border-outline-variant bg-surface-container-low"
      id="study-session-summary"
    >
      {/* Calm Header */}
      <div className="text-center mb-6">
        <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full border border-outline-variant bg-surface-container">
          <KitLogo size={30} state="done" />
        </div>
        <h2 className="font-serif text-2xl font-normal text-on-surface">
          Session complete
        </h2>
        <p className="text-sm text-on-surface-variant mt-1">
          FSRS-6 scheduled your next intervals across memory stability curves.
        </p>
      </div>

      {/* Tabular Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {[
          { icon: Brain, label: 'Cards', value: String(totalCards) },
          { icon: Target, label: 'Accuracy', value: `${accuracy}%` },
          {
            icon: Clock,
            label: 'Total Time',
            value: minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`,
          },
          { icon: Clock, label: 'Avg / Card', value: `${avgTimePerCard}s` },
        ].map((item) => {
          const Icon = item.icon
          return (
            <div
              key={item.label}
              className="rounded-xl border border-outline-variant bg-surface-container-lowest p-3 text-center"
            >
              <div className="inline-flex items-center justify-center mb-1.5 text-on-surface-variant">
                <Icon size={15} aria-hidden="true" />
              </div>
              <div className="font-mono text-lg font-semibold text-on-surface tabular-nums">
                {item.value}
              </div>
              <div className="text-xs text-on-surface-variant">{item.label}</div>
            </div>
          )
        })}
      </div>

      {/* Rating Distribution */}
      {ratings && Object.keys(ratings).length > 0 && (
        <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-4 mb-6">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant mb-3">
            Rating Distribution
          </h3>
          <div className="flex gap-3 items-end h-16">
            {ratingItems.map((item) => {
              const count = countFor(item.q)
              const height = totalCards > 0 ? Math.max((count / maxRatingCount) * 48, 4) : 4
              return (
                <div
                  key={item.q}
                  className="flex flex-col items-center flex-1 gap-1 tabular-nums"
                >
                  <span className="font-mono text-xs text-on-surface-variant">{count}</span>
                  <div
                    className="w-full rounded-sm transition-all"
                    style={{ height, background: item.color }}
                  />
                  <span className="text-xs text-on-surface-variant">{item.label}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-3 justify-center">
        {onBack && (
          <button type="button" className="btn btn-secondary min-h-[44px]" onClick={onBack}>
            <ArrowLeft size={14} />
            Back to Decks
          </button>
        )}
        <button type="button" className="btn btn-primary min-h-[44px]" onClick={onStudyAgain}>
          <Brain size={14} />
          Study Again
        </button>
      </div>
    </div>
  )
}
