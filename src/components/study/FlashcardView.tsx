import {
  useState,
  useRef,
  useEffect,
  useCallback,
  type TouchEvent as ReactTouchEvent,
} from 'react'
import {
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Shuffle,
  ArrowLeft,
  Clock,
  Keyboard,
  BookOpen,
  Wrench,
  MessageSquare,
  Layers,
  Loader2,
  PenLine,
} from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { flashcardsApi, chatApi } from '../../utils/api'
import { SYSTEM_DESIGN_KIT_SKELETON } from '../../../shared/kits/systemDesignKit'
import { computeFsrsRetrievabilityPct } from '../../../shared/srs/fsrsCore.ts'
import StudySessionSummary, { type StudySessionStats } from './StudySessionSummary'
import MarkdownRenderer from '../shared/MarkdownRenderer'
import { AnkiCardStack, Kbd, KitAvatar, type AnkiGrade } from '../ui'
import useAppStore from '../../stores/appStore'
import { useActiveKit, useKitRoutePrefix } from '../../stores/useKitStore'

export interface SrsPreviews {
  again: string
  hard: string
  good: string
  easy: string
}

export interface FlashcardItem {
  id: string
  deck_id?: string
  deckName?: string
  node_id?: string | null
  front: string
  back: string
  state?: number
  learning_step?: number
  ease_factor?: number
  interval?: number
  repetitions?: number
  stability?: number | null
  difficulty?: number | null
  lapses?: number
  last_reviewed?: string | null
  next_review?: string | null
  position?: number
  prerequisite_id?: string | null
  srs_previews?: SrsPreviews
  source_pillar_id?: string | null
  source_topic_id?: string | null
  source_section_id?: string | null
  is_reverse?: number
  reverse_of_id?: string | null
  is_remediation?: number
  remediation_node?: string | null
  remediation_reason?: string | null
}

interface ReviewCardResponse extends Partial<FlashcardItem> {
  remediation?: Array<{ nodeName?: string }>
  implicit_credit_count?: number
}

interface GuideLinkInfo {
  url: string
  sectionName: string
}

const GRADE_TO_QUALITY: Record<AnkiGrade, 1 | 3 | 4 | 5> = {
  again: 1,
  hard: 3,
  good: 4,
  easy: 5,
}

export interface FlashcardViewProps {
  cards?: ReadonlyArray<FlashcardItem>
  onBack?: () => void
  deckName?: string
  deckId?: string
  reviewMode?: boolean
  initialCardId?: string
}

function resolveWhyInterceptorRate(): number {
  if (typeof window === 'undefined') return 0.1
  const override = (window as unknown as { __toolboxWhyInterceptorRate?: unknown })
    .__toolboxWhyInterceptorRate
  if (typeof override === 'number' && Number.isFinite(override)) {
    return Math.min(1, Math.max(0, override))
  }
  return 0.1
}

function renderCardTelemetry(card: FlashcardItem | undefined) {
  if (!card) return null
  if (typeof card.stability === 'number' && card.stability > 0) {
    const rPct = computeFsrsRetrievabilityPct(card)
    return (
      <span
        data-testid="flashcard-fsrs-telemetry"
        className="text-xs font-mono tabular-nums text-on-surface-variant inline-flex items-center gap-2"
      >
        <span>S={card.stability.toFixed(1)}d</span>
        {typeof card.difficulty === 'number' && card.difficulty > 0 && (
          <span>D={card.difficulty.toFixed(1)}</span>
        )}
        {rPct !== null && (
          <span className={rPct < 70 ? 'text-error font-semibold' : 'text-on-surface font-semibold'}>
            R={rPct}%
          </span>
        )}
      </span>
    )
  }
  if ((card.interval ?? 0) > 0) {
    return (
      <span className="text-xs font-mono tabular-nums text-on-surface-variant">
        Interval: {card.interval}d
      </span>
    )
  }
  return (
    <span className="text-xs font-mono tabular-nums text-on-surface-variant">
      New Card (FSRS-6)
    </span>
  )
}

export default function FlashcardView({
  cards = [],
  onBack,
  deckName,
  deckId,
  reviewMode = false,
  initialCardId,
}: FlashcardViewProps) {
  const navigate = useNavigate()
  const { skeleton, capabilities, sectionsByPillar } = useActiveKit()
  const prefix = useKitRoutePrefix()

  const [sessionQueue, setSessionQueue] = useState<FlashcardItem[]>([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [typeAnswerOpen, setTypeAnswerOpen] = useState(false)
  const [isReviewing, setIsReviewing] = useState(false)
  const [reviewedCount, setReviewedCount] = useState(0)
  const [sessionStats, setSessionStats] = useState<StudySessionStats | null>(null)
  const [showHotkeysGuide, setShowHotkeysGuide] = useState(false)
  const [interceptorActive, setInterceptorActive] = useState(false)
  const [interceptorQuality, setInterceptorQuality] = useState<number | null>(null)
  const [interceptorInput, setInterceptorInput] = useState('')
  const [interceptorLoading, setInterceptorLoading] = useState(false)
  const [interceptorFeedback, setInterceptorFeedback] = useState<string | null>(null)
  const [guideLink, setGuideLink] = useState<GuideLinkInfo | null>(null)

  const startTimeRef = useRef<number>(0)
  const ratingsRef = useRef<Record<number, number>>({})
  const correctCountRef = useRef<number>(0)
  const guideLinkTimerRef = useRef<number | null>(null)
  const nextCardTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (guideLinkTimerRef.current !== null) {
        window.clearTimeout(guideLinkTimerRef.current)
      }
      if (nextCardTimerRef.current !== null) {
        window.clearTimeout(nextCardTimerRef.current)
      }
    }
  }, [])

  // Load cards into the dynamic session queue and honor optional deep-link cardId
  useEffect(() => {
    if (cards.length > 0) {
      const nextQueue = [...cards]
      const targetIdx = initialCardId
        ? Math.max(0, nextQueue.findIndex((c) => c.id === initialCardId))
        : 0
      setSessionQueue(nextQueue)
      setCurrentIndex(targetIdx)
      setFlipped(false)
      setIsReviewing(false)
      setReviewedCount(0)
      setSessionStats(null)
      startTimeRef.current = Date.now()
      ratingsRef.current = {}
      correctCountRef.current = 0
      setInterceptorActive(false)
      setInterceptorQuality(null)
      setInterceptorInput('')
      setInterceptorFeedback(null)
    } else {
      setSessionQueue([])
    }
  }, [cards, initialCardId])

  const currentCard = sessionQueue[currentIndex]
  const isDone = reviewMode && sessionStats !== null

  const remainingCards = sessionQueue.slice(currentIndex)
  const newCount = remainingCards.filter((c) => (c.state || 0) === 0).length
  const learnCount = remainingCards.filter((c) => c.state === 1 || c.state === 3).length
  const dueCount = remainingCards.filter((c) => c.state === 2).length

  const touchStartX = useRef<number | null>(null)
  const touchEndX = useRef<number | null>(null)

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (reviewMode) return
    const touch = e.targetTouches[0]
    if (touch) touchStartX.current = touch.clientX
  }

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (reviewMode || touchStartX.current === null) return
    const touch = e.targetTouches[0]
    if (touch) touchEndX.current = touch.clientX
  }

  const handleFlip = () => {
    if (!isReviewing && !reviewMode) {
      setFlipped(!flipped)
    }
  }

  const handlePrev = useCallback(() => {
    if (reviewMode) return
    setFlipped(false)
    setCurrentIndex((i) => Math.max(0, i - 1))
  }, [reviewMode])

  const handleNext = useCallback(() => {
    setFlipped(false)
    setCurrentIndex((i) => Math.min(Math.max(0, sessionQueue.length - 1), i + 1))
  }, [sessionQueue.length])

  const handleTouchEnd = () => {
    if (reviewMode || touchStartX.current === null || touchEndX.current === null) return
    const diff = touchStartX.current - touchEndX.current
    if (Math.abs(diff) > 50) {
      if (diff > 0) {
        handleNext()
      } else {
        handlePrev()
      }
    }
    touchStartX.current = null
    touchEndX.current = null
  }

  const handleShuffle = () => {
    setFlipped(false)
    setCurrentIndex(0)
    setSessionQueue((prev) => {
      const next = [...prev]
      for (let i = next.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[next[i], next[j]] = [next[j], next[i]]
      }
      return next
    })
  }

  const handleReset = () => {
    setFlipped(false)
    setCurrentIndex(0)
    setReviewedCount(0)
  }

  const handleRate = useCallback(
    async (quality: number, skipInterceptor = false) => {
      // The "Why?" Interceptor
      if (
        !skipInterceptor &&
        reviewMode &&
        (quality === 4 || quality === 5) &&
        Math.random() < resolveWhyInterceptorRate()
      ) {
        setInterceptorActive(true)
        setInterceptorQuality(quality)
        setInterceptorInput('')
        setInterceptorFeedback(null)
        return
      }

      const targetDeckId = currentCard?.deck_id || deckId
      if (!currentCard || !targetDeckId || isReviewing) return
      setIsReviewing(true)
      try {
        const updatedCardData = (await flashcardsApi.review(
          targetDeckId,
          currentCard.id,
          quality,
          'medium',
        )) as ReviewCardResponse

        const store = useAppStore.getState()
        store.bumpSrsVersion()

        const fireCount = updatedCardData?.implicit_credit_count ?? 0
        if (fireCount > 0) {
          store.addToast({
            type: 'success',
            message: `FIRe Credit: +${fireCount} prerequisite ${fireCount === 1 ? 'card' : 'cards'} gained FSRS-6 stability.`,
          })
        }

        if (updatedCardData?.remediation && updatedCardData.remediation.length > 0) {
          const names = updatedCardData.remediation
            .map((r) => r.nodeName)
            .filter((name): name is string => Boolean(name))
          store.addToast({
            type: 'info',
            message: `Foundation checkup queued: ${updatedCardData.remediation.length} prerequisite card${updatedCardData.remediation.length === 1 ? '' : 's'}${names.length > 0 ? ` (${[...new Set(names)].join(', ')})` : ''} added to your next session`,
          })
        }

        if (quality === 5 && !skipInterceptor) {
          store.triggerAhaMoment()
        }

        const newReviewedCount = reviewedCount + 1
        setReviewedCount(newReviewedCount)

        ratingsRef.current[quality] = (ratingsRef.current[quality] || 0) + 1
        if (quality >= 3) correctCountRef.current += 1

        if (quality === 1 && currentCard.source_pillar_id && currentCard.source_topic_id) {
          const sectionId = currentCard.source_section_id
          const pillarId = currentCard.source_pillar_id
          const activePillarSections =
            sectionsByPillar[pillarId] ||
            SYSTEM_DESIGN_KIT_SKELETON.pillars.find((p) => p.id === pillarId)?.sections ||
            []
          const sectionDef = activePillarSections.find((s) => s.id === sectionId)
          const sectionName = sectionDef?.name || 'this section'
          const url = `${prefix}/guide/${currentCard.source_pillar_id}/${currentCard.source_topic_id}${sectionId ? `#blueprint-${sectionId}` : ''}`
          setGuideLink({ url, sectionName })
          if (guideLinkTimerRef.current !== null) {
            window.clearTimeout(guideLinkTimerRef.current)
          }
          guideLinkTimerRef.current = window.setTimeout(() => {
            guideLinkTimerRef.current = null
            setGuideLink(null)
          }, 4000)
        } else {
          setGuideLink(null)
        }

        const isStillLearning = updatedCardData?.state === 1 || updatedCardData?.state === 3
        const nextIdx = currentIndex + 1

        if (isStillLearning) {
          setSessionQueue((prev) => {
            const newQueue = [...prev]
            const insertPos = Math.min(newQueue.length, currentIndex + 4)
            newQueue.splice(insertPos, 0, { ...currentCard, ...updatedCardData })
            return newQueue
          })
        }

        if (nextIdx >= sessionQueue.length + (isStillLearning ? 1 : 0)) {
          setSessionStats({
            totalCards: newReviewedCount,
            correctCards: correctCountRef.current,
            totalTimeMs: Date.now() - (startTimeRef.current || Date.now()),
            ratings: { ...ratingsRef.current },
          })
          setIsReviewing(false)
        } else {
          if (nextCardTimerRef.current !== null) {
            window.clearTimeout(nextCardTimerRef.current)
          }
          nextCardTimerRef.current = window.setTimeout(() => {
            nextCardTimerRef.current = null
            setCurrentIndex(nextIdx)
            setIsReviewing(false)
          }, 150)
        }
      } catch (err) {
        useAppStore.getState().addToast({
          type: 'error',
          message:
            err instanceof Error && err.message ? err.message : 'Failed to save review',
        })
        setIsReviewing(false)
      }
    },
    [
      currentCard,
      currentIndex,
      deckId,
      isReviewing,
      prefix,
      reviewMode,
      reviewedCount,
      sectionsByPillar,
      sessionQueue.length,
    ],
  )

  // Keyboard shortcuts (`?` toggle in reviewMode; Space/Arrow navigation in study mode)
  useEffect(() => {
    if (isDone || !currentCard || isReviewing || interceptorActive) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target
      if (target instanceof Element) {
        const tag = target.tagName.toLowerCase()
        if (
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          (target instanceof HTMLElement && target.isContentEditable)
        ) {
          return
        }
      }

      if (e.key === '?' && reviewMode) {
        e.preventDefault()
        setShowHotkeysGuide((v) => !v)
        return
      }

      if (!reviewMode) {
        if (e.key === ' ' || e.code === 'Space') {
          if (target instanceof Element && target.closest('a, button, [role="button"], summary')) {
            return
          }
          e.preventDefault()
          setFlipped((prev) => !prev)
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault()
          handlePrev()
        } else if (e.key === 'ArrowRight') {
          e.preventDefault()
          handleNext()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    flipped,
    currentCard,
    reviewMode,
    isDone,
    isReviewing,
    interceptorActive,
    handlePrev,
    handleNext,
  ])

  const submitInterceptor = async () => {
    if (!interceptorInput.trim() || interceptorLoading || interceptorQuality === null) return
    setInterceptorLoading(true)

    try {
      const evaluation = await chatApi.evaluateInterceptor({
        explanation: interceptorInput,
        front: currentCard?.front,
        back: currentCard?.back,
        model: useAppStore.getState().model || undefined,
      })

      if (evaluation.pass) {
        setInterceptorActive(false)
        useAppStore.getState().triggerAhaMoment()
        void handleRate(interceptorQuality, true)
      } else {
        setInterceptorFeedback(
          evaluation.feedback ||
            'Your explanation was incorrect or incomplete. Please review the material.',
        )
      }
    } catch (err) {
      useAppStore.getState().addToast({
        type: 'info',
        message:
          err instanceof Error && err.message
            ? `Check skipped: ${err.message}`
            : 'Explanation check unavailable — saving review.',
      })
      setInterceptorActive(false)
      useAppStore.getState().triggerAhaMoment()
      void handleRate(interceptorQuality, true)
    } finally {
      setInterceptorLoading(false)
    }
  }

  const handleFailAcknowledge = () => {
    setInterceptorActive(false)
    void handleRate(1, true)
  }

  if (sessionQueue.length === 0) {
    return (
      <div className="flashcard-viewer">
        <div className="text-center space-y-4">
          {reviewMode && (
            <div className="flex justify-center">
              <KitAvatar size={32} state="done" />
            </div>
          )}
          <p className="text-sm text-on-surface-variant">
            {reviewMode ? 'No cards due for review.' : 'No cards in this deck yet.'}
          </p>
          <button type="button" className="btn btn-secondary min-h-[44px]" onClick={onBack}>
            <ArrowLeft size={14} />
            Back to Decks
          </button>
        </div>
      </div>
    )
  }

  if (isDone && sessionStats) {
    return (
      <div className="flashcard-viewer" id="flashcard-viewer">
        <StudySessionSummary
          stats={sessionStats}
          onBack={onBack}
          onStudyAgain={() => {
            setSessionQueue([...cards])
            setCurrentIndex(0)
            setReviewedCount(0)
            startTimeRef.current = Date.now()
            ratingsRef.current = {}
            correctCountRef.current = 0
            setSessionStats(null)
            setFlipped(false)
          }}
        />
      </div>
    )
  }

  const previews = currentCard?.srs_previews || {
    again: '1m',
    hard: '5m',
    good: '10m',
    easy: '4d',
  }

  const canvasCapability = capabilities?.canvas ?? 'architecture'
  const canvasRoute = `${prefix}/${canvasCapability === 'concept' ? 'canvas' : 'builder'}`
  const canvasLabel = canvasCapability === 'concept' ? 'Concept Canvas' : 'Architecture Canvas'
  const domainLabel =
    skeleton?.identity?.slug === 'system-design' || !skeleton?.identity?.name
      ? 'system design'
      : skeleton.identity.name

  const crossToolBar = (
    <div className="flashcard-cross-tool-bar flex items-center justify-center gap-2 mt-4 flex-wrap">
      {currentCard?.source_pillar_id && currentCard?.source_topic_id ? (
        <Link
          to={`${prefix}/guide/${currentCard.source_pillar_id}/${currentCard.source_topic_id}`}
          className="btn btn-ghost btn-sm min-h-[44px]"
          title="Open related guide topic blueprint and deep dive"
        >
          <BookOpen size={12} /> Guide Note
        </Link>
      ) : null}
      {canvasCapability !== 'none' && (
        <Link
          to={canvasRoute}
          className="btn btn-ghost btn-sm min-h-[44px]"
          title={`Open ${canvasLabel}`}
        >
          <Layers size={12} /> {canvasLabel}
        </Link>
      )}
      <button
        type="button"
        className="btn btn-ghost btn-sm min-h-[44px]"
        title="Ask Kit for deep explanation & tradeoffs"
        onClick={() => {
          const chatRoute = `${prefix}/chat`
          try {
            sessionStorage.setItem(
              'toolbox_chat_draft',
              `Explain this ${domainLabel} concept and its key tradeoffs:\n\n**${currentCard?.front || ''}**\n\n${currentCard?.back || ''}`,
            )
            window.dispatchEvent(new CustomEvent('toolbox-chat-draft'))
            navigate(chatRoute)
          } catch {
            navigate(chatRoute)
          }
        }}
      >
        <MessageSquare size={12} /> Ask Kit
      </button>
    </div>
  )

  return (
    <div className="flashcard-viewer" id="flashcard-viewer">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 w-full max-w-2xl mb-6">
        <button type="button" className="btn btn-ghost btn-sm min-h-[44px]" onClick={onBack}>
          <ArrowLeft size={14} />
          {deckName}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {reviewMode ? (
            <>
              <button
                type="button"
                aria-pressed={typeAnswerOpen}
                onClick={() => setTypeAnswerOpen((v) => !v)}
                className={`btn btn-sm min-h-[44px] ${
                  typeAnswerOpen
                    ? 'bg-primary/15 text-on-primary-wash border-primary/35'
                    : 'btn-ghost'
                }`}
              >
                <PenLine size={12} />
                Type answer
              </button>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary/12 text-on-primary-wash border border-primary/30 inline-flex items-center gap-1">
                <Clock size={12} />
                SRS Review
              </span>
              <button
                type="button"
                className={`btn btn-icon btn-sm min-w-[44px] min-h-[44px] ${showHotkeysGuide ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setShowHotkeysGuide(!showHotkeysGuide)}
                title="Keyboard Shortcuts"
                aria-label="Keyboard Shortcuts"
              >
                <Keyboard size={15} />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-icon min-w-[44px] min-h-[44px]"
                onClick={handleShuffle}
                title="Shuffle"
                aria-label="Shuffle"
              >
                <Shuffle size={16} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon min-w-[44px] min-h-[44px]"
                onClick={handleReset}
                title="Reset"
                aria-label="Reset"
              >
                <RotateCcw size={16} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Foundational checkup banner */}
      {reviewMode && currentCard?.is_remediation === 1 && (
        <div
          className="w-full max-w-2xl mb-4 rounded-xl border border-warning/35 bg-warning/10 p-3 text-xs text-on-surface flex items-center gap-2"
          id="remediation-banner"
        >
          <Wrench size={13} className="text-warning shrink-0" />
          <span className="font-semibold">
            Foundation Checkup{currentCard.remediation_node ? ` · ${currentCard.remediation_node}` : ''}
          </span>
          {currentCard.remediation_reason && (
            <span className="text-on-surface-variant">{currentCard.remediation_reason}</span>
          )}
        </div>
      )}

      {/* Review mode unified onto Pure AnkiCardStack */}
      {reviewMode && currentCard ? (
        <>
          <div className="flex justify-center gap-2.5 mb-4 w-full max-w-2xl font-mono text-xs tabular-nums">
            <span
              className="px-2.5 py-0.5 rounded-md border border-outline-variant bg-surface-container-low text-on-surface-variant"
              title="New cards left"
            >
              {newCount} New
            </span>
            <span
              className="px-2.5 py-0.5 rounded-md border border-outline-variant bg-surface-container-low text-warning"
              title="Learning/relearning cards left"
            >
              {learnCount} Learn
            </span>
            <span
              className="px-2.5 py-0.5 rounded-md border border-outline-variant bg-surface-container-low text-success"
              title="Due review cards left"
            >
              {dueCount} Due
            </span>
          </div>

          <AnkiCardStack
            key={`${currentCard.id}-${currentIndex}`}
            cardKey={`${currentCard.id}-${currentIndex}`}
            front={currentCard.front}
            back={currentCard.back}
            topicLabel={currentCard.deckName || deckName || 'SRS Review'}
            intervals={previews}
            remainingCount={sessionQueue.length - currentIndex}
            submitting={isReviewing}
            hotkeysDisabled={interceptorActive}
            typeMode={typeAnswerOpen}
            onTypeModeChange={setTypeAnswerOpen}
            onRate={(grade) => void handleRate(GRADE_TO_QUALITY[grade])}
            headerSlot={
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-4 border-b border-outline-variant">
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-surface-container-high border border-outline-variant text-on-surface font-medium">
                  {currentCard.deckName || deckName || 'SRS Review'}
                </span>
                {renderCardTelemetry(currentCard)}
              </div>
            }
            frontSlot={
              <div className="space-y-2 py-1">
                <div className="flashcard-label">Prompt</div>
                <MarkdownRenderer
                  content={currentCard.front}
                  className="flashcard-markdown"
                  paragraphClassName="flashcard-text"
                />
              </div>
            }
            backSlot={
              <div className="space-y-2">
                <div className="flashcard-label">Answer</div>
                <MarkdownRenderer
                  content={currentCard.back}
                  className="flashcard-markdown"
                  paragraphClassName="flashcard-text"
                />
              </div>
            }
            footerSlot={
              guideLink ? (
                <div className="mt-4">
                  <Link
                    to={guideLink.url}
                    className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container text-xs font-semibold text-on-surface transition"
                  >
                    <BookOpen size={13} />
                    Review: {guideLink.sectionName}
                  </Link>
                </div>
              ) : undefined
            }
          />

          {guideLink && (
            <div className="w-full max-w-2xl mt-2 sm:hidden">
              <Link
                to={guideLink.url}
                className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-outline-variant bg-surface-container-low text-xs font-semibold text-on-surface"
              >
                <BookOpen size={13} />
                Review: {guideLink.sectionName}
              </Link>
            </div>
          )}

          {showHotkeysGuide && !interceptorActive && (
            <div className="w-full max-w-2xl mt-3 rounded-xl border border-outline-variant bg-surface-container-low p-3 text-xs text-on-surface-variant flex flex-wrap gap-x-4 gap-y-1.5 items-center">
              <span className="inline-flex items-center gap-1.5">
                <Kbd>Space</Kbd> Reveal answer
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Kbd>1</Kbd> Again
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Kbd>2</Kbd> Hard
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Kbd>3</Kbd> Good
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Kbd>4</Kbd> Easy
              </span>
            </div>
          )}

          {crossToolBar}
        </>
      ) : (
        <>
          {/* Browse / Study 3D Flip Card */}
          <div
            className={`flashcard${flipped ? ' flipped' : ''}`}
            onClick={handleFlip}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            <div className="flashcard-inner">
              <div className="flashcard-face flashcard-front notebook-sheet">
                <div className="flex justify-between items-center w-full">
                  <span className="flashcard-label">Prompt</span>
                  {currentCard?.deckName && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-surface-container-high border border-outline-variant text-on-surface-variant font-medium">
                      {currentCard.deckName}
                    </span>
                  )}
                </div>
                <MarkdownRenderer
                  content={currentCard?.front}
                  className="flashcard-markdown"
                  paragraphClassName="flashcard-text"
                />
                <span className="text-xs text-on-surface-variant mt-6">
                  Click or press Space to reveal
                </span>
              </div>
              <div className="flashcard-face flashcard-back notebook-sheet">
                <div className="flex justify-between items-center w-full">
                  <span className="flashcard-label">Answer</span>
                  {currentCard?.deckName && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-surface-container-high border border-outline-variant text-on-surface-variant font-medium">
                      {currentCard.deckName}
                    </span>
                  )}
                </div>
                <MarkdownRenderer
                  content={currentCard?.back}
                  className="flashcard-markdown"
                  paragraphClassName="flashcard-text"
                />
                <div className="mt-3">{renderCardTelemetry(currentCard)}</div>
              </div>
            </div>

            {!flipped && (
              <div className="mt-4 flex justify-center w-full">
                <button
                  type="button"
                  className="btn btn-outline min-h-[44px] px-6 py-2.5"
                  onClick={(e) => {
                    e.stopPropagation()
                    setFlipped(true)
                  }}
                >
                  <span>Show Answer</span>
                  <Kbd className="hidden sm:inline-flex">Space</Kbd>
                </button>
              </div>
            )}
          </div>

          <div className="flashcard-controls">
            <button
              type="button"
              className="btn btn-secondary btn-icon min-w-[44px] min-h-[44px]"
              onClick={handlePrev}
              disabled={currentIndex === 0}
              aria-label="Previous card"
            >
              <ChevronLeft size={18} />
            </button>
            <span className="flashcard-counter font-mono tabular-nums">
              {currentIndex + 1} / {sessionQueue.length}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-icon min-w-[44px] min-h-[44px]"
              onClick={handleNext}
              disabled={currentIndex === sessionQueue.length - 1}
              aria-label="Next card"
            >
              <ChevronRight size={18} />
            </button>
          </div>

          {crossToolBar}
        </>
      )}

      {/* Elaborative Interrogation Modal Overlay */}
      {interceptorActive && (
        <div className="modal-overlay" data-testid="why-interceptor-modal">
          <div className="rounded-2xl border border-outline-variant bg-surface-container-low p-6 w-full max-w-lg shadow-xl space-y-4">
            <div className="text-center space-y-1.5">
              <h2 className="font-serif text-xl font-normal text-on-surface">
                Hold on — why does this hold?
              </h2>
              <p className="text-sm text-on-surface-variant">
                You rated this <strong>{interceptorQuality === 5 ? 'Easy' : 'Good'}</strong>. State the underlying mechanism in one or two sentences.
              </p>
            </div>

            {interceptorFeedback ? (
              <div className="rounded-xl border border-error/35 bg-error/10 p-4 text-sm text-error space-y-3">
                <div>
                  <strong className="block mb-1">Feedback</strong>
                  <span className="text-on-surface">{interceptorFeedback}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-primary w-full min-h-[44px]"
                  onClick={handleFailAcknowledge}
                >
                  Accept &amp; Rate Again
                </button>
              </div>
            ) : (
              <>
                <textarea
                  aria-label="Explain the underlying concept"
                  className="input min-h-28 text-[16px] sm:text-sm resize-none"
                  placeholder="Type your explanation here…"
                  value={interceptorInput}
                  onChange={(e) => setInterceptorInput(e.target.value)}
                  autoFocus
                  disabled={interceptorLoading}
                />
                <button
                  type="button"
                  className="btn btn-primary w-full min-h-[44px] py-2.5"
                  onClick={() => void submitInterceptor()}
                  disabled={!interceptorInput.trim() || interceptorLoading}
                >
                  {interceptorLoading ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      Evaluating…
                    </>
                  ) : (
                    'Submit Explanation'
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
