import { useEffect, useState } from 'react'
import { Save, RotateCcw } from 'lucide-react'
import Modal from '../shared/Modal'
import { HelpHint, ScrubberSlider } from '../ui'

export interface DeckSchedulerSettings {
  new_limit: number
  review_limit: number
  steps: string
  lapse_steps: string
  desired_retention: number
  easy_bonus?: number
}

export interface DeckOptionsTarget {
  id: string
  name: string
  settings?: Partial<DeckSchedulerSettings>
}

export interface DeckOptionsModalProps {
  open: boolean
  onClose: () => void
  deck: DeckOptionsTarget | null
  onSave: (settings: DeckSchedulerSettings) => void
}

export const DEFAULT_DECK_SETTINGS: DeckSchedulerSettings = {
  new_limit: 20,
  review_limit: 200,
  steps: '1m 10m',
  lapse_steps: '10m',
  desired_retention: 0.9,
}

function clampRetention(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0.9
  return Math.min(0.97, Math.max(0.75, Math.round(raw * 100) / 100))
}

export default function DeckOptionsModal({
  open,
  onClose,
  deck,
  onSave,
}: DeckOptionsModalProps) {
  const settings = { ...DEFAULT_DECK_SETTINGS, ...(deck?.settings || {}) }

  const [newLimit, setNewLimit] = useState<string>(String(settings.new_limit))
  const [reviewLimit, setReviewLimit] = useState<string>(String(settings.review_limit))
  const [steps, setSteps] = useState<string>(settings.steps)
  const [lapseSteps, setLapseSteps] = useState<string>(settings.lapse_steps)
  const [desiredRetention, setDesiredRetention] = useState<number>(
    clampRetention(settings.desired_retention),
  )

  useEffect(() => {
    const next = { ...DEFAULT_DECK_SETTINGS, ...(deck?.settings || {}) }
    setNewLimit(String(next.new_limit))
    setReviewLimit(String(next.review_limit))
    setSteps(next.steps)
    setLapseSteps(next.lapse_steps)
    setDesiredRetention(clampRetention(next.desired_retention))
  }, [deck?.id, deck?.settings, open])

  const handleReset = () => {
    setNewLimit(String(DEFAULT_DECK_SETTINGS.new_limit))
    setReviewLimit(String(DEFAULT_DECK_SETTINGS.review_limit))
    setSteps(DEFAULT_DECK_SETTINGS.steps)
    setLapseSteps(DEFAULT_DECK_SETTINGS.lapse_steps)
    setDesiredRetention(DEFAULT_DECK_SETTINGS.desired_retention)
  }

  const handleSave = () => {
    const parsedNew = Number.parseInt(newLimit, 10)
    const parsedReview = Number.parseInt(reviewLimit, 10)
    onSave({
      new_limit: Number.isNaN(parsedNew) ? DEFAULT_DECK_SETTINGS.new_limit : Math.max(0, parsedNew),
      review_limit: Number.isNaN(parsedReview)
        ? DEFAULT_DECK_SETTINGS.review_limit
        : Math.max(0, parsedReview),
      steps: steps.trim() || DEFAULT_DECK_SETTINGS.steps,
      lapse_steps: lapseSteps.trim() || DEFAULT_DECK_SETTINGS.lapse_steps,
      desired_retention: clampRetention(desiredRetention),
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Options: ${deck?.name ?? ''}`}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <button
            type="button"
            className="btn btn-ghost min-h-[44px] gap-1.5"
            onClick={handleReset}
          >
            <RotateCcw size={14} />
            Reset Defaults
          </button>
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost min-h-[44px]" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary min-h-[44px] gap-1.5"
              onClick={handleSave}
            >
              <Save size={14} />
              Save
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="settings-field">
          <label className="settings-label font-semibold">Daily Limits</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
            <div>
              <label
                htmlFor="deck-opt-new-limit"
                className="text-xs text-on-surface-variant mb-1 block"
              >
                New cards / day
              </label>
              <input
                id="deck-opt-new-limit"
                type="number"
                className="input"
                min="0"
                value={newLimit}
                onChange={(e) => setNewLimit(e.target.value)}
              />
            </div>
            <div>
              <label
                htmlFor="deck-opt-review-limit"
                className="text-xs text-on-surface-variant mb-1 block"
              >
                Maximum reviews / day
              </label>
              <input
                id="deck-opt-review-limit"
                type="number"
                className="input"
                min="0"
                value={reviewLimit}
                onChange={(e) => setReviewLimit(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="settings-field">
          <label className="settings-label font-semibold">Learning Steps</label>
          <p className="text-xs text-on-surface-variant mb-2">
            Space-separated intervals using m, h, or s (e.g. 1m 10m).
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="deck-opt-steps"
                className="text-xs text-on-surface-variant mb-1 block"
              >
                New card steps
              </label>
              <input
                id="deck-opt-steps"
                type="text"
                className="input"
                placeholder="1m 10m"
                value={steps}
                onChange={(e) => setSteps(e.target.value)}
              />
            </div>
            <div>
              <label
                htmlFor="deck-opt-lapse-steps"
                className="text-xs text-on-surface-variant mb-1 block"
              >
                Lapse relearning steps
              </label>
              <input
                id="deck-opt-lapse-steps"
                type="text"
                className="input"
                placeholder="10m"
                value={lapseSteps}
                onChange={(e) => setLapseSteps(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="settings-field">
          <div className="flex items-center gap-1.5 mb-2">
            <span className="settings-label font-semibold">FSRS-6 Target Retention</span>
            <HelpHint text="Higher target retention shortens intervals to reduce forgetting; 90% balances recall and workload." />
          </div>
          <ScrubberSlider
            label="Desired Retention"
            value={desiredRetention}
            min={0.75}
            max={0.97}
            step={0.01}
            ticks={[0.8, 0.85, 0.9, 0.95]}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(next) => setDesiredRetention(clampRetention(next))}
          />
        </div>
      </div>
    </Modal>
  )
}
