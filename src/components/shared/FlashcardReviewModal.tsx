import { useState, useEffect, useId } from 'react'
import type { CSSProperties, FormEvent, ReactNode } from 'react'
import { X, Edit3, Trash2, Save, Layers, Loader2, AlertTriangle, ArrowRightLeft } from 'lucide-react'
import { decksApi, flashcardsApi, chatApi } from '../../utils/api'
import type {
  DuplicateMatchItem,
  GeneratedFlashcardDraft,
  ReverseCardDraft,
} from '../../utils/api'
import useAppStore from '../../stores/appStore'
import useIsMobile from '../../hooks/useIsMobile'
import MarkdownRenderer from './MarkdownRenderer'

export interface FlashcardReviewModalProps {
  open: boolean
  onClose: () => void
  cards?: GeneratedFlashcardDraft[]
  topicName?: string
  pillarId?: string | null
  topicId?: string | null
  onSaved?: (createdCardIds: string[]) => void
}

interface CardDraftEntry {
  draftId: string
  card: GeneratedFlashcardDraft
}

interface ReverseDraftEntry {
  draftId: string
  sourceDraftId?: string
  card: ReverseCardDraft
}

interface SectionCardGroup {
  sectionName: string | null
  cards: CardDraftEntry[]
}

let draftSeq = 0
function nextDraftId(prefix: string): string {
  draftSeq += 1
  return `${prefix}-${draftSeq}`
}

const CAPTION_LABEL_STYLE: CSSProperties = {
  fontSize: '10px',
  fontWeight: 700,
  color: 'var(--color-text-tertiary)',
  letterSpacing: '0.05em',
  marginBottom: 4,
}

const EDIT_LABEL_STYLE: CSSProperties = {
  fontSize: 'var(--text-xs)',
  fontWeight: 600,
  color: 'var(--color-text-secondary)',
  marginBottom: '4px',
  display: 'block',
}

const EDIT_TEXTAREA_STYLE: CSSProperties = {
  width: '100%',
  padding: 'var(--space-2)',
  background: 'var(--color-surface)',
  border: '1px solid var(--color-border)',
  borderRadius: 'var(--radius-md)',
  color: 'var(--color-text-primary)',
  fontSize: 'var(--text-sm)',
  resize: 'none',
  overflow: 'hidden',
}

const autoGrow = (el: HTMLTextAreaElement | null) => {
  if (el) {
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }
}

const handleTextareaInput = (e: FormEvent<HTMLTextAreaElement>) => autoGrow(e.currentTarget)

function CardEditForm({
  front,
  back,
  onFrontChange,
  onBackChange,
  onSave,
  onCancel,
}: {
  front: string
  back: string
  onFrontChange: (v: string) => void
  onBackChange: (v: string) => void
  onSave: () => void
  onCancel: () => void
}) {
  const baseId = useId()
  const onCmdEnter = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      onSave()
    }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
      {[
        { id: `${baseId}-front`, label: 'Front', value: front, onChange: onFrontChange },
        { id: `${baseId}-back`, label: 'Back', value: back, onChange: onBackChange },
      ].map((f) => (
        <div key={f.id}>
          <label htmlFor={f.id} style={EDIT_LABEL_STYLE}>{f.label}</label>
          <textarea
            id={f.id}
            ref={autoGrow}
            value={f.value}
            onChange={(e) => f.onChange(e.target.value)}
            onInput={handleTextareaInput}
            onKeyDown={onCmdEnter}
            style={EDIT_TEXTAREA_STYLE}
          />
        </div>
      ))}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)' }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={onSave}>
          Save Edits
        </button>
      </div>
    </div>
  )
}

function CardFacePreview({
  front,
  back,
  isMobile,
  isExcluded = false,
  labelColor = 'var(--color-text-tertiary)',
  frontBadge,
  actions,
}: {
  front: string
  back: string
  isMobile: boolean
  isExcluded?: boolean
  labelColor?: string
  frontBadge?: ReactNode
  actions: ReactNode
}) {
  return (
    <>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          marginBottom: 'var(--space-3)',
          gap: 'var(--space-2)',
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', marginBottom: 4 }}>
            <div style={{ ...CAPTION_LABEL_STYLE, color: labelColor, marginBottom: 0 }}>FRONT</div>
            {frontBadge}
          </div>
          <div
            style={{
              fontWeight: 600,
              fontSize: 'var(--text-sm)',
              color: isExcluded ? 'var(--color-text-tertiary)' : 'var(--color-text-primary)',
              lineHeight: 'var(--leading-relaxed)',
              textDecoration: isExcluded ? 'line-through' : 'none',
            }}
          >
            <MarkdownRenderer content={front} className="flashcard-compact-md" />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 'var(--space-1)', flexShrink: 0 }}>{actions}</div>
      </div>
      <div>
        <div style={{ ...CAPTION_LABEL_STYLE, color: labelColor }}>BACK</div>
        <div
          style={{
            fontSize: 'var(--text-sm)',
            color: isExcluded ? 'var(--color-text-tertiary)' : 'var(--color-text-secondary)',
            background: 'var(--color-surface)',
            padding: isMobile ? 'var(--space-2)' : 'var(--space-3)',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--color-border)',
            lineHeight: 'var(--leading-relaxed)',
            textDecoration: isExcluded ? 'line-through' : 'none',
          }}
        >
          <MarkdownRenderer content={back} className="flashcard-compact-md" />
        </div>
      </div>
    </>
  )
}

function SectionDivider({
  label,
  color,
  count,
  marginTop,
}: {
  label: ReactNode
  color: string
  count: number
  marginTop: number | string
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-2)',
        marginBottom: 'var(--space-3)',
        marginTop,
      }}
    >
      <div
        style={{
          fontSize: 'var(--text-xs)',
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
          color,
          display: 'flex',
          alignItems: 'center',
          gap: 4,
        }}
      >
        {label}
      </div>
      <div style={{ flex: 1, height: 1, background: 'var(--color-border)' }} />
      <span style={{ fontSize: '10px', color: 'var(--color-text-tertiary)', fontWeight: 600 }}>
        {count} card{count !== 1 ? 's' : ''}
      </span>
    </div>
  )
}

export default function FlashcardReviewModal({
  open,
  onClose,
  cards: initialCards,
  topicName,
  pillarId,
  topicId,
  onSaved,
}: FlashcardReviewModalProps) {
  const addToast = useAppStore((s) => s.addToast)
  const selectedModel = useAppStore((s) => s.model)
  const titleId = useId()
  const [entries, setEntries] = useState<CardDraftEntry[]>([])
  const [isSaving, setIsSaving] = useState(false)
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null)
  const [editFront, setEditFront] = useState('')
  const [editBack, setEditBack] = useState('')

  const [duplicateMap, setDuplicateMap] = useState<Record<string, DuplicateMatchItem>>({})
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set())
  const [isCheckingDupes, setIsCheckingDupes] = useState(false)

  const [reverseEnabled, setReverseEnabled] = useState(false)
  const [isGeneratingReverse, setIsGeneratingReverse] = useState(false)
  const [reverseEntries, setReverseEntries] = useState<ReverseDraftEntry[]>([])

  const [editingReverseDraftId, setEditingReverseDraftId] = useState<string | null>(null)
  const [editReverseFront, setEditReverseFront] = useState('')
  const [editReverseBack, setEditReverseBack] = useState('')
  const [generatingReverseIds, setGeneratingReverseIds] = useState<Set<string>>(new Set())
  const [expandedDuplicateIds, setExpandedDuplicateIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        e.preventDefault()
        onClose()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        const target = e.target as HTMLElement | null
        if (target?.tagName?.toLowerCase() === 'textarea') return
        document.getElementById('flashcard-save-all-btn')?.click()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, isSaving, onClose])

  useEffect(() => {
    if (!open || !initialCards) return

    const seededEntries: CardDraftEntry[] = initialCards.map((card) => ({
      draftId: nextDraftId('draft'),
      card,
    }))
    setEntries(seededEntries)
    setDuplicateMap({})
    setExcludedIds(new Set())
    setReverseEnabled(false)
    setReverseEntries([])
    setEditingDraftId(null)
    setEditingReverseDraftId(null)
    setGeneratingReverseIds(new Set())
    setExpandedDuplicateIds(new Set())

    const trimmedTopic = topicName?.trim()
    if (seededEntries.length === 0 || !trimmedTopic) return

    let cancelled = false

    const checkDuplicates = async () => {
      let startedCheck = false
      try {
        const allDecks = await decksApi.list()
        if (cancelled) return
        const deck = allDecks.find((d) => d.name.toLowerCase() === trimmedTopic.toLowerCase())
        if (!deck) return

        startedCheck = true
        setIsCheckingDupes(true)
        const cardsToCheck = seededEntries.map((entry) => ({
          front: entry.card.front,
          back: entry.card.back,
        }))
        const result = await flashcardsApi.checkDuplicates(deck.id, cardsToCheck)
        if (cancelled) return

        if (result?.results) {
          const newDupeMap: Record<string, DuplicateMatchItem> = {}
          const newExcluded = new Set<string>()
          result.results.forEach((r, i) => {
            const targetId = seededEntries[i]?.draftId
            if (r.isDuplicate && targetId) {
              newDupeMap[targetId] = {
                isDuplicate: true,
                duplicateOf: r.duplicateOf,
                similarity: r.similarity,
              }
              newExcluded.add(targetId)
            }
          })
          setDuplicateMap(newDupeMap)
          setExcludedIds(newExcluded)
        }
      } catch {
        // Silently fail — duplicate check is best-effort
      } finally {
        if (startedCheck && !cancelled) {
          setIsCheckingDupes(false)
        }
      }
    }

    void checkDuplicates()
    return () => {
      cancelled = true
    }
  }, [open, initialCards, topicName])

  const isMobile = useIsMobile()

  if (!open) return null

  const removeCard = (draftId: string) => {
    setEntries((prev) => prev.filter((e) => e.draftId !== draftId))
    setDuplicateMap((prev) => {
      if (!(draftId in prev)) return prev
      const next = { ...prev }
      delete next[draftId]
      return next
    })
    for (const setter of [setExcludedIds, setExpandedDuplicateIds, setGeneratingReverseIds]) {
      setter((prev) => {
        if (!prev.has(draftId)) return prev
        const next = new Set(prev)
        next.delete(draftId)
        return next
      })
    }
    if (editingDraftId === draftId) setEditingDraftId(null)
  }

  const toggleIdSet = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    draftId: string,
  ) => {
    setter((prev) => {
      const next = new Set(prev)
      if (next.has(draftId)) next.delete(draftId)
      else next.add(draftId)
      return next
    })
  }

  const enrichReverse = (
    rc: ReverseCardDraft,
    src: GeneratedFlashcardDraft | undefined,
    originalIndex = rc.originalIndex,
  ): ReverseCardDraft => ({
    ...rc,
    originalIndex,
    sourceSectionId: src?.sourceSectionId,
    sourceSectionName: src?.sourceSectionName,
    sourcePillarId: src?.sourcePillarId || pillarId || null,
    sourceTopicId: src?.sourceTopicId || topicId || null,
  })

  const startEdit = (entry: CardDraftEntry) => {
    setEditingDraftId(entry.draftId)
    setEditFront(entry.card.front)
    setEditBack(entry.card.back)
  }

  const saveEdit = () => {
    if (!editingDraftId) return
    setEntries((prev) =>
      prev.map((entry) =>
        entry.draftId === editingDraftId
          ? { ...entry, card: { ...entry.card, front: editFront, back: editBack } }
          : entry,
      ),
    )
    setEditingDraftId(null)
  }

  const startEditReverse = (entry: ReverseDraftEntry) => {
    setEditingReverseDraftId(entry.draftId)
    setEditReverseFront(entry.card.front)
    setEditReverseBack(entry.card.back)
  }

  const saveEditReverse = () => {
    if (!editingReverseDraftId) return
    setReverseEntries((prev) =>
      prev.map((entry) =>
        entry.draftId === editingReverseDraftId
          ? { ...entry, card: { ...entry.card, front: editReverseFront, back: editReverseBack } }
          : entry,
      ),
    )
    setEditingReverseDraftId(null)
  }

  const handleGenerateSingleReverse = async (entry: CardDraftEntry, index: number) => {
    setGeneratingReverseIds((prev) => new Set(prev).add(entry.draftId))
    try {
      const res = await chatApi.generateReverseCards({
        cards: [{ front: entry.card.front, back: entry.card.back }],
        model: selectedModel,
      })
      if (res?.reverseCards?.length > 0) {
        const enriched = enrichReverse(res.reverseCards[0], entry.card, index)
        setReverseEntries((prev) => [
          ...prev,
          { draftId: nextDraftId('rev'), sourceDraftId: entry.draftId, card: enriched },
        ])
        addToast({ type: 'success', message: 'Generated reverse card' })
      }
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to generate reverse card',
      })
    } finally {
      setGeneratingReverseIds((prev) => {
        const next = new Set(prev)
        next.delete(entry.draftId)
        return next
      })
    }
  }

  const removeAllDuplicates = () => {
    const dupeIds = new Set(Object.keys(duplicateMap))
    setEntries((prev) => prev.filter((e) => !dupeIds.has(e.draftId)))
    setDuplicateMap({})
    setExcludedIds((prev) => {
      const next = new Set(prev)
      for (const id of dupeIds) next.delete(id)
      return next
    })
    setExpandedDuplicateIds(new Set())
    if (editingDraftId && dupeIds.has(editingDraftId)) setEditingDraftId(null)
  }

  const handleGenerateReverse = async () => {
    const includedEntries = entries.filter((e) => !excludedIds.has(e.draftId))
    if (includedEntries.length === 0) return

    setIsGeneratingReverse(true)
    try {
      const res = await chatApi.generateReverseCards({
        cards: includedEntries.map((e) => ({ front: e.card.front, back: e.card.back })),
        model: selectedModel,
      })
      if (res?.reverseCards?.length > 0) {
        const built: ReverseDraftEntry[] = res.reverseCards.map((rc) => {
          const sourceEntry = includedEntries[rc.originalIndex]
          return {
            draftId: nextDraftId('rev'),
            sourceDraftId: sourceEntry?.draftId,
            card: enrichReverse(rc, sourceEntry?.card),
          }
        })
        setReverseEntries(built)
        addToast({
          type: 'success',
          message: `Generated ${built.length} reverse card(s)`,
        })
      }
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to generate reverse cards',
      })
      setReverseEnabled(false)
    } finally {
      setIsGeneratingReverse(false)
    }
  }

  const handleReverseToggle = () => {
    if (!reverseEnabled) {
      setReverseEnabled(true)
      void handleGenerateReverse()
    } else {
      setReverseEnabled(false)
      setReverseEntries([])
      setEditingReverseDraftId(null)
    }
  }

  const handleSaveAll = async () => {
    const includedEntries = entries.filter((e) => !excludedIds.has(e.draftId))
    const queue = [
      ...includedEntries.map((entry) => ({
        draftId: entry.draftId,
        card: entry.card,
        isReverse: false,
      })),
      ...reverseEntries.map((entry) => ({
        draftId: entry.draftId,
        card: entry.card,
        isReverse: true,
      })),
    ]
    if (queue.length === 0) return
    setIsSaving(true)

    const createdCardIds: string[] = []
    const savedCardDraftIds = new Set<string>()
    const savedReverseIds = new Set<string>()

    try {
      const allDecks = await decksApi.list()
      let deck = allDecks.find((d) => d.name.toLowerCase() === topicName?.toLowerCase())

      if (!deck) {
        deck = await decksApi.create({ name: topicName || 'Generated Cards' })
      }

      for (const item of queue) {
        const cardData = {
          front: item.card.front,
          back: item.card.back,
          source_pillar_id: item.card.sourcePillarId || pillarId || null,
          source_topic_id: item.card.sourceTopicId || topicId || null,
          source_section_id: item.card.sourceSectionId || null,
          is_reverse: item.isReverse ? 1 : 0,
        }
        const created = await flashcardsApi.create(deck.id, cardData)
        if (created && typeof (created as { id?: unknown }).id === 'string') {
          createdCardIds.push((created as { id: string }).id)
        }
        if (item.isReverse) {
          savedReverseIds.add(item.draftId)
        } else {
          savedCardDraftIds.add(item.draftId)
        }
      }

      const originalCount = includedEntries.length
      const reverseCount = reverseEntries.length
      const msg =
        reverseCount > 0
          ? `Saved ${originalCount} card(s) + ${reverseCount} reverse card(s) to "${deck.name}"`
          : `Saved ${originalCount} flashcard(s) to "${deck.name}" deck.`
      addToast({ type: 'success', message: msg })
      onSaved?.(createdCardIds)
      onClose()
    } catch (err) {
      if (savedCardDraftIds.size > 0 || savedReverseIds.size > 0) {
        setEntries((prev) => prev.filter((e) => !savedCardDraftIds.has(e.draftId)))
        setReverseEntries((prev) => prev.filter((e) => !savedReverseIds.has(e.draftId)))
        setDuplicateMap((prev) => {
          const next = { ...prev }
          for (const id of savedCardDraftIds) delete next[id]
          return next
        })
        setExcludedIds((prev) => {
          const next = new Set(prev)
          for (const id of savedCardDraftIds) next.delete(id)
          return next
        })
        if (createdCardIds.length > 0) {
          onSaved?.(createdCardIds)
        }
        addToast({
          type: 'error',
          message: `Saved ${savedCardDraftIds.size + savedReverseIds.size} card(s) before an error; retry saves only remaining cards.`,
        })
      } else {
        addToast({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to save flashcards.',
        })
      }
    } finally {
      setIsSaving(false)
    }
  }

  const activeIds = new Set(entries.map((e) => e.draftId))
  const duplicateCount = Object.keys(duplicateMap).filter((id) => activeIds.has(id)).length
  const includedCount = entries.filter((e) => !excludedIds.has(e.draftId)).length

  const sectionGroups: SectionCardGroup[] = []
  const hasAnySections = entries.some((e) => e.card.sourceSectionId)

  if (hasAnySections) {
    const groupMap = new Map<string, SectionCardGroup>()
    entries.forEach((entry) => {
      const key = entry.card.sourceSectionId || '__unsorted__'
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          sectionName: entry.card.sourceSectionName || 'Other',
          cards: [],
        })
      }
      groupMap.get(key)?.cards.push(entry)
    })
    sectionGroups.push(...groupMap.values())
  } else {
    sectionGroups.push({
      sectionName: null,
      cards: entries,
    })
  }

  const renderCard = (entry: CardDraftEntry, displayIndex: number) => {
    const { draftId, card } = entry
    const isDupe = duplicateMap[draftId]
    const isExcluded = excludedIds.has(draftId)
    const isExpanded = expandedDuplicateIds.has(draftId)

    return (
      <div
        key={draftId}
        style={{
          background: 'var(--color-bg-secondary)',
          border: `1px solid ${isDupe ? 'var(--color-warning)' : 'var(--color-border)'}`,
          borderLeft: isDupe ? '3px solid var(--color-warning)' : undefined,
          borderRadius: 'var(--radius-lg)',
          padding: isMobile ? 'var(--space-3)' : 'var(--space-4)',
          opacity: isExcluded ? 0.5 : 1,
          transition: 'opacity 0.2s ease',
        }}
      >
        {editingDraftId === draftId ? (
          <CardEditForm
            front={editFront}
            back={editBack}
            onFrontChange={setEditFront}
            onBackChange={setEditBack}
            onSave={saveEdit}
            onCancel={() => setEditingDraftId(null)}
          />
        ) : (
          <>
            {isDupe && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-2)',
                  padding: 'var(--space-2) var(--space-3)',
                  marginBottom: 'var(--space-3)',
                  background: 'var(--color-warning-subtle)',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-outline-variant)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                    fontSize: 'var(--text-xs)',
                    color: 'var(--color-warning)',
                  }}
                >
                  <AlertTriangle size={12} style={{ flexShrink: 0 }} />
                  <span style={{ flex: 1, fontWeight: 500 }}>
                    {isDupe.similarity}% similar to existing card
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ fontSize: '11px', padding: '2px 8px', flexShrink: 0 }}
                    onClick={() => toggleIdSet(setExpandedDuplicateIds, draftId)}
                  >
                    {isExpanded ? 'Hide' : 'Compare'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ fontSize: '11px', padding: '2px 8px', flexShrink: 0 }}
                    onClick={() => toggleIdSet(setExcludedIds, draftId)}
                  >
                    {isExcluded ? 'Include Card' : 'Exclude Card'}
                  </button>
                </div>
                {isExpanded && (
                  <div
                    style={{
                      marginTop: 'var(--space-2)',
                      padding: 'var(--space-3)',
                      background: 'var(--color-surface)',
                      border: '1px solid var(--color-outline-variant)',
                      borderRadius: 'var(--radius-md)',
                      fontSize: 'var(--text-sm)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    <div style={CAPTION_LABEL_STYLE}>EXISTING FRONT</div>
                    <div
                      style={{
                        fontWeight: 600,
                        color: 'var(--color-text-primary)',
                        marginBottom: 'var(--space-2)',
                      }}
                    >
                      <MarkdownRenderer
                        content={isDupe.duplicateOf?.front}
                        className="flashcard-compact-md"
                      />
                    </div>
                    <div style={CAPTION_LABEL_STYLE}>EXISTING BACK</div>
                    <div>
                      <MarkdownRenderer
                        content={isDupe.duplicateOf?.back}
                        className="flashcard-compact-md"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            <CardFacePreview
              front={card.front}
              back={card.back}
              isMobile={isMobile}
              isExcluded={isExcluded}
              actions={
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => void handleGenerateSingleReverse(entry, displayIndex)}
                    title="Generate Reverse"
                    aria-label="Generate reverse card"
                    disabled={generatingReverseIds.has(draftId) || isExcluded}
                    style={{ width: 32, height: 32, color: 'var(--color-teal)' }}
                  >
                    {generatingReverseIds.has(draftId) ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <ArrowRightLeft size={14} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => startEdit(entry)}
                    title="Edit"
                    aria-label="Edit card"
                    style={{ width: 32, height: 32 }}
                  >
                    <Edit3 size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    onClick={() => removeCard(draftId)}
                    title="Remove"
                    aria-label="Remove card"
                    style={{ color: 'var(--color-error)', width: 32, height: 32 }}
                  >
                    <Trash2 size={14} />
                  </button>
                </>
              }
            />
          </>
        )}
      </div>
    )
  }

  let runningIdx = 0

  return (
    <div
      className="flashcard-review-overlay"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.6)',
        backdropFilter: 'blur(4px)',
        WebkitBackdropFilter: 'blur(4px)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: isMobile
          ? 0
          : 'max(var(--space-4), env(safe-area-inset-top, 0px)) max(var(--space-4), env(safe-area-inset-right, 0px)) max(var(--space-4), env(safe-area-inset-bottom, 0px)) max(var(--space-4), env(safe-area-inset-left, 0px))',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose()
      }}
    >
      <div
        className="flashcard-review-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{
          background: 'var(--color-surface)',
          borderRadius: isMobile ? 0 : 'var(--radius-xl)',
          border: isMobile ? 'none' : '1px solid var(--color-border)',
          width: '100%',
          maxWidth: isMobile ? '100%' : 640,
          height: isMobile ? '100dvh' : 'auto',
          maxHeight: isMobile ? '100dvh' : '90dvh',
          paddingLeft: isMobile ? 'env(safe-area-inset-left, 0px)' : undefined,
          paddingRight: isMobile ? 'env(safe-area-inset-right, 0px)' : undefined,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: isMobile ? 'none' : 'var(--shadow-xl)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: isMobile
              ? 'calc(var(--space-3) + env(safe-area-inset-top, 0px)) var(--space-4) var(--space-3)'
              : 'var(--space-5) var(--space-6)',
            borderBottom: '1px solid var(--color-border)',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              minWidth: 0,
            }}
          >
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 'var(--radius-md)',
                background: 'var(--color-accent-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Layers size={16} style={{ color: 'var(--color-accent)' }} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 id={titleId} style={{ fontWeight: 700, fontSize: 'var(--text-md)', margin: 0 }}>
                Review Flashcards
              </h2>
              <div
                style={{
                  fontSize: 'var(--text-xs)',
                  color: 'var(--color-text-secondary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                Deck: {topicName || 'Generated Cards'}
                {isCheckingDupes && (
                  <span style={{ marginLeft: 8, color: 'var(--color-text-tertiary)' }}>
                    • Checking duplicates…
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close flashcard review"
            style={{ width: isMobile ? 44 : 36, height: isMobile ? 44 : 36, flexShrink: 0 }}
          >
            <X size={18} />
          </button>
        </div>

        {duplicateCount > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: 'var(--space-2) var(--space-4)',
              background: 'var(--color-warning-subtle)',
              borderBottom: '1px solid var(--color-outline-variant)',
              fontSize: 'var(--text-xs)',
              color: 'var(--color-warning)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
              <AlertTriangle size={13} />
              <span>
                <strong>{duplicateCount}</strong> potential duplicate
                {duplicateCount > 1 ? 's' : ''} found
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ fontSize: '11px', padding: '2px 10px', color: 'var(--color-warning)' }}
              onClick={removeAllDuplicates}
            >
              Remove All
            </button>
          </div>
        )}

        <div
          style={{
            flex: 1,
            overflow: 'auto',
            padding: isMobile ? 'var(--space-3)' : 'var(--space-4) var(--space-6)',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          {entries.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: 'var(--space-8)',
                color: 'var(--color-text-tertiary)',
              }}
            >
              No cards generated or all removed.
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: isMobile ? 'var(--space-3)' : 'var(--space-4)',
              }}
            >
              {sectionGroups.map((group, gi) => (
                <div key={group.sectionName ?? `group-${gi}`}>
                  {group.sectionName && hasAnySections && (
                    <SectionDivider
                      label={group.sectionName}
                      color="var(--color-accent)"
                      count={group.cards.length}
                      marginTop={gi > 0 ? 'var(--space-4)' : 0}
                    />
                  )}
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 'var(--space-3)',
                    }}
                  >
                    {group.cards.map((entry) => renderCard(entry, runningIdx++))}
                  </div>
                </div>
              ))}

              {reverseEntries.length > 0 && (
                <div>
                  <SectionDivider
                    label={
                      <>
                        <ArrowRightLeft size={12} />
                        Reverse Cards
                      </>
                    }
                    color="var(--color-teal)"
                    count={reverseEntries.length}
                    marginTop="var(--space-4)"
                  />
                  <div
                    style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
                  >
                    {reverseEntries.map((entry) => (
                      <div
                        key={entry.draftId}
                        style={{
                          background: 'var(--color-bg-secondary)',
                          border: '1px solid var(--color-border)',
                          borderLeft: '3px solid var(--color-teal)',
                          borderRadius: 'var(--radius-lg)',
                          padding: isMobile ? 'var(--space-3)' : 'var(--space-4)',
                        }}
                      >
                        {editingReverseDraftId === entry.draftId ? (
                          <CardEditForm
                            front={editReverseFront}
                            back={editReverseBack}
                            onFrontChange={setEditReverseFront}
                            onBackChange={setEditReverseBack}
                            onSave={saveEditReverse}
                            onCancel={() => setEditingReverseDraftId(null)}
                          />
                        ) : (
                          <CardFacePreview
                            front={entry.card.front}
                            back={entry.card.back}
                            isMobile={isMobile}
                            labelColor="var(--color-teal)"
                            frontBadge={
                              <div
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 3,
                                  fontSize: '9px',
                                  padding: '1px 5px',
                                  borderRadius: 'var(--radius-full)',
                                  background: 'var(--color-success-subtle)',
                                  color: 'var(--color-teal)',
                                  fontWeight: 600,
                                  flexShrink: 0,
                                }}
                              >
                                <ArrowRightLeft size={9} /> Reverse
                              </div>
                            }
                            actions={
                              <>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-icon btn-sm"
                                  onClick={() => startEditReverse(entry)}
                                  title="Edit"
                                  aria-label="Edit reverse card"
                                  style={{ width: 32, height: 32 }}
                                >
                                  <Edit3 size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-icon btn-sm"
                                  onClick={() =>
                                    setReverseEntries((prev) =>
                                      prev.filter((r) => r.draftId !== entry.draftId),
                                    )
                                  }
                                  title="Remove"
                                  aria-label="Remove reverse card"
                                  style={{ color: 'var(--color-error)', width: 32, height: 32 }}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </>
                            }
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div
          style={{
            padding: isMobile
              ? 'var(--space-3) var(--space-4) calc(var(--space-3) + env(safe-area-inset-bottom, 0px))'
              : 'var(--space-4) var(--space-6)',
            borderTop: '1px solid var(--color-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--space-3)',
            background: 'var(--color-bg-secondary)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleReverseToggle}
              disabled={isGeneratingReverse || isSaving || includedCount === 0}
              style={{
                fontSize: 'var(--text-xs)',
                color: reverseEnabled ? 'var(--color-teal)' : 'var(--color-text-secondary)',
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-1)',
              }}
            >
              {isGeneratingReverse ? (
                <Loader2 size={13} className="spin" />
              ) : (
                <ArrowRightLeft size={13} />
              )}
              {isGeneratingReverse
                ? 'Generating…'
                : reverseEnabled
                  ? 'Reverse On'
                  : 'Generate Reverse Cards'}
            </button>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-tertiary)' }}>
              {includedCount} card{includedCount !== 1 ? 's' : ''}
              {reverseEntries.length > 0 ? ` + ${reverseEntries.length} reverse` : ''}
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: isMobile ? 'column' : 'row',
              justifyContent: 'flex-end',
              gap: 'var(--space-2)',
            }}
          >
            <button
              type="button"
              className={
                includedCount + reverseEntries.length === 0 ? 'btn btn-primary' : 'btn btn-secondary'
              }
              onClick={onClose}
              disabled={isSaving}
              style={isMobile ? { width: '100%', height: 44, justifyContent: 'center' } : {}}
            >
              {includedCount + reverseEntries.length === 0 ? 'Close' : 'Cancel'}
            </button>
            <button
              id="flashcard-save-all-btn"
              type="button"
              className={
                includedCount + reverseEntries.length === 0 ? 'btn btn-ghost' : 'btn btn-primary'
              }
              onClick={() => void handleSaveAll()}
              disabled={includedCount + reverseEntries.length === 0 || isSaving}
              style={
                isMobile
                  ? {
                      width: '100%',
                      height: 48,
                      justifyContent: 'center',
                      fontSize: 'var(--text-md)',
                    }
                  : {}
              }
            >
              {isSaving ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
              {isSaving
                ? 'Saving...'
                : `Save ${includedCount + reverseEntries.length} Card${
                    includedCount + reverseEntries.length === 1 ? '' : 's'
                  }`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
