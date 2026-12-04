import { useMemo } from 'react'
import { ArrowLeft, BarChart2, Brain, ShieldAlert, Award } from 'lucide-react'
import { computeFsrsRetrievabilityPct } from '../../../shared/srs/fsrsCore.ts'
import { ForgettingCurve } from '../ui'
import type { FlashcardItem } from './FlashcardView'

export interface StatsDashboardDeck {
  id: string
  name: string
  cards?: ReadonlyArray<FlashcardItem>
}

export interface StatsDashboardProps {
  deck: StatsDashboardDeck
  onBack: () => void
}

export default function StatsDashboard({ deck, onBack }: StatsDashboardProps) {
  const stats = useMemo(() => {
    const cards = deck.cards || []
    const total = cards.length
    const nowMs = Date.now()

    const newCount = cards.filter((c) => (c.state || 0) === 0).length
    const learnCount = cards.filter((c) => c.state === 1 || c.state === 3).length
    const reviewCount = cards.filter((c) => c.state === 2).length

    // Mature under FSRS-6: stability >= 21 days (or legacy interval >= 21d)
    const matureCount = cards.filter(
      (c) =>
        c.state === 2 &&
        ((typeof c.stability === 'number' && c.stability >= 21) || (c.interval || 0) >= 21),
    ).length
    const masteryPercentage = total > 0 ? Math.round((matureCount / total) * 100) : 0

    let stabilitySum = 0
    let stabilityCount = 0
    let diffSum = 0
    let diffCount = 0
    let rSum = 0
    let rCount = 0
    let totalLapses = 0

    const memoryBuckets = {
      fragile: 0,
      consolidating: 0,
      strong: 0,
    }

    const intervalBuckets = {
      new: newCount,
      learn: learnCount,
      days_1: 0,
      days_2_6: 0,
      days_7_14: 0,
      days_15_30: 0,
      days_30_plus: 0,
    }

    cards.forEach((c) => {
      totalLapses += c.lapses || 0
      const hasS = typeof c.stability === 'number' && c.stability > 0
      const s = hasS ? c.stability! : c.state === 2 ? Math.max(0.5, c.interval || 1) : null
      if (s !== null) {
        stabilitySum += s
        stabilityCount++
      }
      if (typeof c.difficulty === 'number' && c.difficulty > 0) {
        diffSum += c.difficulty
        diffCount++
      }
      const rPct = computeFsrsRetrievabilityPct(c, nowMs)
      if (rPct !== null) {
        rSum += rPct
        rCount++
      }

      if ((c.state || 0) !== 0) {
        if (c.state === 3 || (rPct !== null && rPct < 70) || ((c.lapses || 0) >= 2 && (s ?? 0) < 10)) {
          memoryBuckets.fragile++
        } else if ((s ?? 0) >= 21) {
          memoryBuckets.strong++
        } else {
          memoryBuckets.consolidating++
        }
      }

      if (c.state === 2) {
        const iv = c.interval || 0
        if (iv <= 1) intervalBuckets.days_1++
        else if (iv <= 6) intervalBuckets.days_2_6++
        else if (iv <= 14) intervalBuckets.days_7_14++
        else if (iv <= 30) intervalBuckets.days_15_30++
        else intervalBuckets.days_30_plus++
      }
    })

    const avgStabilityNum = stabilityCount > 0 ? stabilitySum / stabilityCount : 0
    const avgStabilityLabel = stabilityCount > 0 ? `${avgStabilityNum.toFixed(1)}d` : '-'
    const avgDifficultyLabel = diffCount > 0 ? `${(diffSum / diffCount).toFixed(1)}/10` : '-'
    const avgRetrievabilityLabel = rCount > 0 ? `${Math.round(rSum / rCount)}%` : '-'

    return {
      total,
      newCount,
      learnCount,
      reviewCount,
      matureCount,
      masteryPercentage,
      avgStabilityNum,
      avgStabilityLabel,
      avgDifficultyLabel,
      avgRetrievabilityLabel,
      totalLapses,
      memoryBuckets,
      intervalBuckets,
    }
  }, [deck.cards])

  const maxIntervalCount = Math.max(...Object.values(stats.intervalBuckets), 1)
  const maxMemoryCount = Math.max(
    stats.memoryBuckets.fragile,
    stats.memoryBuckets.consolidating,
    stats.memoryBuckets.strong,
    1,
  )

  return (
    <div className="p-4 sm:p-6 md:px-8" id="stats-dashboard">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <button type="button" className="btn btn-ghost btn-sm min-h-[44px]" onClick={onBack}>
          <ArrowLeft size={14} />
          {deck.name}
        </button>
        <h2 className="font-serif text-lg font-normal text-on-surface">Deck Statistics</h2>
        <div className="hidden sm:block w-20" />
      </div>

      {/* Summary Cards Grid */}
      <div
        className="grid gap-4 mb-8"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}
      >
        <div className="card p-4 flex gap-3 items-center">
          <div className="p-2 rounded-md bg-surface-container-high text-on-surface-variant border border-outline-variant">
            <BarChart2 size={20} />
          </div>
          <div>
            <div className="text-xs text-on-surface-variant">Total Cards</div>
            <div className="font-mono text-xl font-semibold tabular-nums text-on-surface">{stats.total}</div>
          </div>
        </div>

        <div className="card p-4 flex gap-3 items-center">
          <div className="p-2 rounded-md bg-surface-container-high border border-outline-variant" style={{ color: 'var(--color-ok)' }}>
            <Award size={20} />
          </div>
          <div>
            <div className="text-xs text-on-surface-variant">Mature Cards (S ≥ 21d)</div>
            <div className="font-mono text-xl font-semibold tabular-nums text-on-surface">
              {stats.matureCount}{' '}
              <span className="text-xs font-normal text-on-surface-variant">
                ({stats.masteryPercentage}%)
              </span>
            </div>
          </div>
        </div>

        <div className="card p-4 flex gap-3 items-center">
          <div className="p-2 rounded-md bg-surface-container-high text-[var(--color-brand)] border border-outline-variant">
            <Brain size={20} />
          </div>
          <div>
            <div className="text-xs text-on-surface-variant">Avg FSRS-6 Stability · R</div>
            <div className="font-mono text-xl font-semibold tabular-nums text-on-surface">
              {stats.avgStabilityLabel}{' '}
              <span className="text-xs font-normal text-on-surface-variant">
                · R {stats.avgRetrievabilityLabel} · D {stats.avgDifficultyLabel}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Card Types Stacked Progress Bar */}
      <div className="card p-5 mb-6">
        <h3 className="text-sm font-semibold text-on-surface mb-4">Card State Breakdown</h3>
        <div className="h-4 rounded-full overflow-hidden flex bg-surface-container-high">
          {stats.newCount > 0 && (
            <div
              style={{ width: `${(stats.newCount / stats.total) * 100}%`, background: 'var(--color-ink-faint)' }}
              className="h-full"
              title={`New: ${stats.newCount}`}
            />
          )}
          {stats.learnCount > 0 && (
            <div
              style={{ width: `${(stats.learnCount / stats.total) * 100}%`, background: 'var(--color-warn)' }}
              className="h-full"
              title={`Learning: ${stats.learnCount}`}
            />
          )}
          {stats.reviewCount > 0 && (
            <div
              style={{ width: `${(stats.reviewCount / stats.total) * 100}%`, background: 'var(--color-ok)' }}
              className="h-full"
              title={`Review: ${stats.reviewCount}`}
            />
          )}
        </div>
        <div className="flex gap-5 mt-4 flex-wrap text-xs text-on-surface-variant tabular-nums">
          <div className="flex items-center gap-1.5">
            <div className="w-2.5 h-2.5 rounded-sm" style={{ background: 'var(--color-ink-faint)' }} />
            <span>
              New: <strong className="text-on-surface">{stats.newCount}</strong> ({(stats.total > 0 ? (stats.newCount / stats.total) * 100 : 0).toFixed(0)}%)
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="w-2.5 h-2.5 rounded-sm" style={{ background: 'var(--color-warn)' }} />
            <span>
              Learning: <strong className="text-on-surface">{stats.learnCount}</strong> ({(stats.total > 0 ? (stats.learnCount / stats.total) * 100 : 0).toFixed(0)}%)
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="w-2.5 h-2.5 rounded-sm" style={{ background: 'var(--color-ok)' }} />
            <span>
              Review: <strong className="text-on-surface">{stats.reviewCount}</strong> ({(stats.total > 0 ? (stats.reviewCount / stats.total) * 100 : 0).toFixed(0)}%)
            </span>
          </div>
        </div>
      </div>

      <div
        className="grid gap-6"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))' }}
      >
        {/* Interval Distribution Chart */}
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-on-surface mb-5">Interval Distribution</h3>
          <div className="flex flex-col gap-3">
            {[
              { label: 'New', count: stats.intervalBuckets.new, color: 'var(--color-ink-faint)' },
              { label: 'Learn', count: stats.intervalBuckets.learn, color: 'var(--color-warn)' },
              { label: '1 day', count: stats.intervalBuckets.days_1, color: 'color-mix(in srgb, var(--color-ok) 45%, var(--color-surface-low))' },
              { label: '2-6 days', count: stats.intervalBuckets.days_2_6, color: 'color-mix(in srgb, var(--color-ok) 62%, var(--color-surface-low))' },
              { label: '7-14 days', count: stats.intervalBuckets.days_7_14, color: 'color-mix(in srgb, var(--color-ok) 78%, var(--color-surface-low))' },
              { label: '15-30 days', count: stats.intervalBuckets.days_15_30, color: 'color-mix(in srgb, var(--color-ok) 90%, var(--color-surface-low))' },
              { label: '31+ days', count: stats.intervalBuckets.days_30_plus, color: 'var(--color-ok)' },
            ].map((b) => {
              const pct = stats.total > 0 ? (b.count / maxIntervalCount) * 100 : 0
              return (
                <div key={b.label} className="flex items-center gap-3 tabular-nums">
                  <div className="w-20 text-xs text-on-surface-variant text-right">{b.label}</div>
                  <div className="flex-1 h-3 bg-surface-container-high rounded-full overflow-hidden">
                    <div style={{ width: `${pct}%`, background: b.color }} className="h-full rounded-full transition-all" />
                  </div>
                  <div className="w-8 font-mono text-xs font-semibold text-on-surface">{b.count}</div>
                </div>
              )
            })}
          </div>
        </div>

        {/* FSRS-6 Memory Health & Forgetting Curve */}
        <div className="card p-5 flex flex-col gap-5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-4">
              <h3 className="text-sm font-semibold text-on-surface">FSRS-6 Memory Stability</h3>
              <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                {stats.totalLapses} lapses
              </span>
            </div>
            <div className="flex flex-col gap-3">
              {[
                { label: 'Fragile (R < 70%)', count: stats.memoryBuckets.fragile, color: 'var(--color-bad)' },
                { label: 'Building (S < 21d)', count: stats.memoryBuckets.consolidating, color: 'var(--color-warn)' },
                { label: 'Mastered (S ≥ 21d)', count: stats.memoryBuckets.strong, color: 'var(--color-ok)' },
              ].map((b) => {
                const pct = stats.total > 0 ? (b.count / maxMemoryCount) * 100 : 0
                return (
                  <div key={b.label} className="flex items-center gap-3 tabular-nums">
                    <div className="w-32 text-xs text-on-surface-variant text-right">{b.label}</div>
                    <div className="flex-1 h-3 bg-surface-container-high rounded-full overflow-hidden">
                      <div style={{ width: `${pct}%`, background: b.color }} className="h-full rounded-full transition-all" />
                    </div>
                    <div className="w-8 font-mono text-xs font-semibold text-on-surface">{b.count}</div>
                  </div>
                )
              })}
            </div>
          </div>

          {stats.avgStabilityNum > 0 && (
            <div className="border-t border-outline-variant pt-4">
              <ForgettingCurve stabilityDays={Math.max(1, stats.avgStabilityNum)} horizonDays={60} />
            </div>
          )}

          {stats.memoryBuckets.fragile > 0 && (
            <div className="flex gap-3 p-3 rounded-lg bg-surface-container-low border border-outline-variant text-xs text-on-surface-variant">
              <ShieldAlert size={16} className="shrink-0" style={{ color: 'var(--color-bad)' }} />
              <div>
                <strong className="text-on-surface">Fragile recall:</strong> {stats.memoryBuckets.fragile} card(s) dropped below 70% retrievability or need relearning. Review soon to rebuild stability.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
