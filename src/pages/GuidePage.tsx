import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import {
  Calculator,
  Archive,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  FolderInput,
  Highlighter,
  Paperclip,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import PillarNav from '../components/guide/PillarNav'
import BlueprintShell from '../components/guide/BlueprintShell'
import ChatPanel from '../components/shared/ChatPanel'
import { Button, KitAvatar, SelectPopover } from '../components/ui'
import useAppStore from '../stores/appStore'
import useKitStore, { useActiveKit, useKitRoutePrefix } from '../stores/useKitStore'
import useIsMobile from '../hooks/useIsMobile'
import {
  guideContentApi,
  kitsApi,
  type GuideDogearItem,
  type GuideHighlightItem,
  type HighlightColor,
  type KitSourceChunkItem,
  type KitSourceItem,
} from '../utils/api'
import { compilerApi, type KitSeedStatusResponse } from '../utils/compilerApi'

interface ArchivedNote {
  pillarId: string
  topicId: string
  sectionId: string
  content: string
}

function toggleDogearEntry(
  list: GuideDogearItem[],
  pId: string,
  tId: string,
  secId = '',
): GuideDogearItem[] {
  const exists = list.some(
    (d) => d.pillarId === pId && d.topicId === tId && (d.sectionId || '') === secId,
  )
  return exists
    ? list.filter(
        (d) => !(d.pillarId === pId && d.topicId === tId && (d.sectionId || '') === secId),
      )
    : [
        ...list,
        {
          pillarId: pId,
          topicId: tId,
          sectionId: secId,
          createdAt: new Date().toISOString(),
        },
      ]
}

const HIGHLIGHT_INK_LABELS: Array<{ color: HighlightColor; label: string; dotVar: string }> = [
  { color: 'amber', label: 'Amber', dotVar: 'var(--color-brand)' },
  { color: 'sage', label: 'Sage', dotVar: 'var(--color-ok)' },
  { color: 'coral', label: 'Coral', dotVar: 'var(--color-err)' },
]

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * GuidePage — Living textbook notebook with automatic reading resume,
 * folded page dogears, Kit sources, highlights browser, and companion Kit drawer.
 */
export default function GuidePage() {
  const { pillarId, topicId } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const prefix = useKitRoutePrefix()
  const chatOpen = useAppStore((s) => s.chatOpen.guide)
  const toggleChat = useAppStore((s) => s.toggleChat)
  const setCalcModalOpen = useAppStore((s) => s.setCalcModalOpen)
  const addToast = useAppStore((s) => s.addToast)
  const { kit, kitId, kitSlug, skeleton, pillars, sectionsByPillar, capabilities } =
    useActiveKit()
  const kits = useKitStore((s) => s.kits)
  const effectiveKitId = useMemo(
    () =>
      kitId ||
      kits.find((k) => k.slug === (kitSlug || 'system-design'))?.id ||
      null,
    [kitId, kitSlug, kits],
  )
  const sourceKitRef = effectiveKitId || kitSlug || null

  const isMobile = useIsMobile()

  const [dogears, setDogears] = useState<GuideDogearItem[]>([])
  const [archivedNotes, setArchivedNotes] = useState<ArchivedNote[]>([])
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [refilingKey, setRefilingKey] = useState<string | null>(null)
  const [targetPillarId, setTargetPillarId] = useState('')
  const [targetTopicId, setTargetTopicId] = useState('')
  const [targetSectionId, setTargetSectionId] = useState('')

  // Kit Sources drawer state
  const [sources, setSources] = useState<KitSourceItem[]>([])
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null)
  const [sourceChunksMap, setSourceChunksMap] = useState<Record<string, KitSourceChunkItem[]>>({})
  const [loadingSourceId, setLoadingSourceId] = useState<string | null>(null)
  const [deletingSourceId, setDeletingSourceId] = useState<string | null>(null)

  // Kit-wide Highlights drawer state
  const [kitHighlights, setKitHighlights] = useState<GuideHighlightItem[]>([])
  const [highlightsOpen, setHighlightsOpen] = useState(false)
  const [highlightInkFilter, setHighlightInkFilter] = useState<'all' | HighlightColor>('all')
  const [editingHlId, setEditingHlId] = useState<string | null>(null)
  const [editingHlNote, setEditingHlNote] = useState('')
  const [editingHlColor, setEditingHlColor] = useState<HighlightColor>('amber')

  // Live background seeding progress
  const [seedStatus, setSeedStatus] = useState<KitSeedStatusResponse | null>(null)

  // Automatic reading resume when viewing a specific topic page
  useEffect(() => {
    if (!pillarId || !topicId) return
    const nextRef = {
      pillarId,
      topicId,
      sectionId: '',
      updatedAt: new Date().toISOString(),
    }
    useKitStore.getState().updateActiveKitNotebookMeta({ lastGuideRef: nextRef })
    void Promise.resolve(guideContentApi?.putResume?.(pillarId, topicId))
      .then((res) => {
        if (res?.resume) {
          useKitStore.getState().updateActiveKitNotebookMeta({ lastGuideRef: res.resume })
        }
      })
      .catch(() => null)
  }, [pillarId, topicId, kitId, kitSlug])

  const dogearsRef = useRef<GuideDogearItem[]>(dogears)
  dogearsRef.current = dogears

  // Load folded page dogears for active Kit
  const loadDogears = useCallback(() => {
    if (!guideContentApi?.listDogears) {
      dogearsRef.current = []
      setDogears([])
      return
    }
    Promise.resolve(guideContentApi.listDogears())
      .then((items) => {
        const list = Array.isArray(items) ? items : []
        dogearsRef.current = list
        setDogears(list)
        useKitStore.getState().updateActiveKitNotebookMeta({ dogearCount: list.length })
      })
      .catch(() => {
        dogearsRef.current = []
        setDogears([])
      })
  }, [])

  useEffect(() => {
    loadDogears()
  }, [kitId, kitSlug, loadDogears])

  const handleToggleDogear = useCallback((pId: string, tId: string, secId = '') => {
    const next = toggleDogearEntry(dogearsRef.current, pId, tId, secId)
    dogearsRef.current = next
    setDogears(next)
    useKitStore.getState().updateActiveKitNotebookMeta({ dogearCount: next.length })

    Promise.resolve(guideContentApi?.toggleDogear?.(pId, tId, secId))
      .then(() => {
        window.dispatchEvent(new Event('guide-dogears-updated'))
      })
      .catch(() => {
        const reverted = toggleDogearEntry(dogearsRef.current, pId, tId, secId)
        dogearsRef.current = reverted
        setDogears(reverted)
        useKitStore.getState().updateActiveKitNotebookMeta({ dogearCount: reverted.length })
      })
  }, [])

  const openGuideChat = useCallback(() => {
    const state = useAppStore.getState()
    if (!state.chatOpen.guide) {
      state.toggleChat('guide')
    }
  }, [])

  const loadArchived = useCallback(async () => {
    if (!effectiveKitId || !kitsApi?.getArchivedNotes) {
      setArchivedNotes([])
      return
    }
    try {
      const res = (await kitsApi.getArchivedNotes(effectiveKitId)) as {
        notes?: ArchivedNote[]
      } | null
      setArchivedNotes(Array.isArray(res?.notes) ? res.notes : [])
    } catch {
      setArchivedNotes([])
    }
  }, [effectiveKitId])

  useEffect(() => {
    setRefilingKey(null)
    setDrawerOpen(false)
    void loadArchived()
  }, [effectiveKitId, loadArchived])

  // Load Kit reference sources
  const loadSources = useCallback(async () => {
    if (!sourceKitRef || !kitsApi?.listSources) {
      setSources([])
      return
    }
    try {
      const res = await kitsApi.listSources(sourceKitRef)
      setSources(Array.isArray(res?.sources) ? res.sources : [])
    } catch {
      setSources([])
    }
  }, [sourceKitRef])

  useEffect(() => {
    setExpandedSourceId(null)
    setSourceChunksMap({})
    void loadSources()
  }, [loadSources])

  const loadSourceChunks = useCallback(
    async (srcId: string) => {
      if (!sourceKitRef || !kitsApi?.getSource) return
      setLoadingSourceId(srcId)
      try {
        const res = await kitsApi.getSource(sourceKitRef, srcId)
        setSourceChunksMap((prev) => ({
          ...prev,
          [srcId]: Array.isArray(res?.chunks) ? res.chunks : [],
        }))
      } catch (err) {
        addToast({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to load source chunks',
        })
      } finally {
        setLoadingSourceId(null)
      }
    },
    [sourceKitRef, addToast],
  )

  const handleToggleSourceChunks = (srcId: string) => {
    if (expandedSourceId === srcId) {
      setExpandedSourceId(null)
      return
    }
    setExpandedSourceId(srcId)
    if (!sourceChunksMap[srcId]) {
      void loadSourceChunks(srcId)
    }
  }

  const handleDeleteSource = async (src: KitSourceItem) => {
    if (!sourceKitRef || !kitsApi?.deleteSource) return
    setDeletingSourceId(src.id)
    try {
      await kitsApi.deleteSource(sourceKitRef, src.id)
      setSources((prev) => prev.filter((s) => s.id !== src.id))
      if (expandedSourceId === src.id) setExpandedSourceId(null)
      addToast({ type: 'info', message: `Removed source "${src.title}"` })
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not delete source',
      })
    } finally {
      setDeletingSourceId(null)
    }
  }

  // Load Kit-wide highlights
  const loadKitHighlights = useCallback(() => {
    if (!guideContentApi?.listHighlights) {
      setKitHighlights([])
      return
    }
    Promise.resolve(guideContentApi.listHighlights())
      .then((items) => setKitHighlights(Array.isArray(items) ? items : []))
      .catch(() => setKitHighlights([]))
  }, [])

  useEffect(() => {
    setEditingHlId(null)
    loadKitHighlights()
    const onHlUpdated = (e: Event) => {
      const source = (e as CustomEvent<{ source?: string }>).detail?.source
      if (source !== 'drawer') {
        loadKitHighlights()
      }
    }
    window.addEventListener('guide-highlights-updated', onHlUpdated)
    return () => window.removeEventListener('guide-highlights-updated', onHlUpdated)
  }, [kitId, kitSlug, loadKitHighlights])

  // Open drawers on deep links (?sources=1&source=... or ?highlights=1)
  const sourcesParam = searchParams.get('sources')
  const sourceIdParam = searchParams.get('source')
  const highlightsParam = searchParams.get('highlights')
  useEffect(() => {
    if (sourcesParam === '1' || sourceIdParam) {
      setSourcesOpen(true)
      if (sourceIdParam) {
        setExpandedSourceId(sourceIdParam)
        void loadSourceChunks(sourceIdParam)
      }
      const next = new URLSearchParams(searchParams)
      next.delete('sources')
      next.delete('source')
      setSearchParams(next, { replace: true })
    } else if (highlightsParam === '1') {
      setHighlightsOpen(true)
      const next = new URLSearchParams(searchParams)
      next.delete('highlights')
      setSearchParams(next, { replace: true })
    }
  }, [sourcesParam, sourceIdParam, highlightsParam, searchParams, setSearchParams, loadSourceChunks])

  // Poll /api/compiler/kits/:id/seed-status while active Kit is seeding
  const lastFilledCountRef = useRef<number>(-1)
  useEffect(() => {
    const targetRef = kit?.slug || kit?.id
    if (!kit || kit.status !== 'seeding' || !targetRef || !compilerApi?.getSeedStatus) {
      setSeedStatus(null)
      lastFilledCountRef.current = -1
      return
    }
    let cancelled = false
    lastFilledCountRef.current = kit.guideFilledCount ?? 0

    const pollOnce = async () => {
      try {
        const res = await compilerApi.getSeedStatus(targetRef)
        if (cancelled) return
        setSeedStatus(res)
        if (
          typeof res.guideFilledCount === 'number' &&
          res.guideFilledCount > lastFilledCountRef.current
        ) {
          lastFilledCountRef.current = res.guideFilledCount
          window.dispatchEvent(new Event('guide-progress-updated'))
        }
        if (res.status !== 'seeding') {
          window.dispatchEvent(new Event('guide-progress-updated'))
          void useKitStore.getState().selectKitBySlug(res.slug || targetRef)
          void useKitStore.getState().fetchKits()
        }
      } catch {
        // Ignore transient poll errors
      }
    }

    void pollOnce()
    const timer = window.setInterval(() => void pollOnce(), 2500)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [kit])

  const handleSaveDrawerHighlight = async (h: GuideHighlightItem) => {
    if (!guideContentApi?.updateHighlight) return
    try {
      const updated = await guideContentApi.updateHighlight(h.id, {
        color: editingHlColor,
        note: editingHlNote.trim(),
      })
      setKitHighlights((prev) =>
        prev.map((item) =>
          item.id === h.id
            ? {
                ...item,
                color: updated.color ?? editingHlColor,
                note: updated.note ?? editingHlNote.trim(),
                updatedAt: updated.updatedAt ?? item.updatedAt,
              }
            : item,
        ),
      )
      setEditingHlId(null)
      window.dispatchEvent(
        new CustomEvent('guide-highlights-updated', { detail: { source: 'drawer' } }),
      )
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to update highlight',
      })
    }
  }

  const handleDeleteDrawerHighlight = async (h: GuideHighlightItem) => {
    if (!guideContentApi?.deleteHighlight) return
    try {
      await guideContentApi.deleteHighlight(h.id)
      setKitHighlights((prev) => prev.filter((item) => item.id !== h.id))
      if (editingHlId === h.id) setEditingHlId(null)
      window.dispatchEvent(
        new CustomEvent('guide-highlights-updated', { detail: { source: 'drawer' } }),
      )
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to delete highlight',
      })
    }
  }

  const resolveHighlightLocation = (h: GuideHighlightItem) => {
    const p = pillars.find((item) => item.id === h.pillarId)
    const t = p?.topics.find((item) => item.id === h.topicId)
    const s = (sectionsByPillar[h.pillarId] || []).find((item) => item.id === h.sectionId)
    return `${p?.shortName || h.pillarId} · ${t?.name || h.topicId} · ${s?.name || h.sectionId}`
  }

  const filteredKitHighlights = useMemo(
    () =>
      highlightInkFilter === 'all'
        ? kitHighlights
        : kitHighlights.filter((h) => h.color === highlightInkFilter),
    [kitHighlights, highlightInkFilter],
  )

  const openRefilePicker = (key: string) => {
    if (refilingKey === key) {
      setRefilingKey(null)
      return
    }
    const p0 = pillars[0]
    const t0 = p0?.topics?.[0]
    const s0 = p0?.sections?.[0]
    setTargetPillarId(p0?.id || '')
    setTargetTopicId(t0?.id || '')
    setTargetSectionId(s0?.id || '')
    setRefilingKey(key)
  }

  const handlePillarTargetChange = (nextPid: string) => {
    const p = pillars.find((item) => item.id === nextPid)
    setTargetPillarId(nextPid)
    setTargetTopicId(p?.topics?.[0]?.id || '')
    setTargetSectionId(p?.sections?.[0]?.id || '')
  }

  const handleRefileNote = async (note: ArchivedNote) => {
    if (!effectiveKitId || !kitsApi?.refileArchivedNote) return
    try {
      await kitsApi.refileArchivedNote(effectiveKitId, {
        fromPillarId: note.pillarId,
        fromTopicId: note.topicId,
        fromSectionId: note.sectionId,
        toPillarId: targetPillarId,
        toTopicId: targetTopicId,
        toSectionId: targetSectionId,
      })
      addToast({ type: 'success', message: 'Archived note re-filed into Guide' })
      setRefilingKey(null)
      window.dispatchEvent(new Event('guide-progress-updated'))
      await loadArchived()
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not re-file note',
      })
    }
  }

  const handleDeleteArchived = async (note: ArchivedNote) => {
    if (!effectiveKitId || !kitsApi?.deleteArchivedNote) return
    try {
      await kitsApi.deleteArchivedNote(effectiveKitId, {
        pillarId: note.pillarId,
        topicId: note.topicId,
        sectionId: note.sectionId,
      })
      addToast({ type: 'info', message: 'Archived note deleted' })
      await loadArchived()
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not delete note',
      })
    }
  }

  const handleCopyArchived = async (content: string) => {
    try {
      await navigator.clipboard?.writeText(content)
      addToast({ type: 'success', message: 'Note copied to clipboard' })
    } catch {
      addToast({ type: 'info', message: 'Select text manually to copy' })
    }
  }

  const selectedRefilePillar = pillars.find((p) => p.id === targetPillarId)
  const pillarOptions = useMemo(
    () => pillars.map((p) => ({ value: p.id, label: p.shortName })),
    [pillars],
  )
  const topicOptions = useMemo(
    () => (selectedRefilePillar?.topics || []).map((t) => ({ value: t.id, label: t.name })),
    [selectedRefilePillar],
  )
  const sectionOptions = useMemo(
    () => (selectedRefilePillar?.sections || []).map((s) => ({ value: s.id, label: s.name })),
    [selectedRefilePillar],
  )

  return (
    <div className="guide-layout" id="guide-page">
      {pillarId && (
        <PillarNav
          dogears={dogears}
          highlightCount={kitHighlights.length}
          onOpenHighlights={() => setHighlightsOpen(true)}
        />
      )}

      <div className="guide-content">
        {isMobile && pillarId && !chatOpen && (
          <div className="flex items-center justify-end gap-2 px-3 pt-2.5">
            {capabilities.calculator !== false && (
              <button
                type="button"
                className="btn btn-secondary min-h-[38px] px-2.5 text-xs"
                onClick={() => setCalcModalOpen(true)}
                aria-label="Open BotE Calculator"
              >
                <Calculator size={14} />
                <span>Calculator</span>
              </button>
            )}
            <button
              type="button"
              data-testid="mobile-guide-ask-ai"
              className="btn btn-primary inline-flex min-h-[38px] items-center gap-1.5 px-3 text-xs"
              onClick={() => toggleChat('guide')}
            >
              <KitAvatar size={15} state="idle" />
              <span>Ask AI</span>
            </button>
          </div>
        )}
        {!isMobile && pillarId && (
          <div className="guide-float-actions">
            {capabilities.calculator !== false && (
              <button
                type="button"
                className="btn btn-secondary floating-calc-btn"
                onClick={() => setCalcModalOpen(true)}
                title="BotE Calculator (⌘E)"
                aria-label="Open BotE Calculator"
                id="guide-calc-btn"
              >
                <Calculator size={16} />
              </button>
            )}
            {!chatOpen && (
              <button
                type="button"
                className="btn btn-primary floating-chat-btn inline-flex items-center gap-1.5"
                onClick={() => toggleChat('guide')}
              >
                <KitAvatar size={16} state="idle" />
                Ask AI
              </button>
            )}
          </div>
        )}

        {kit?.status === 'seeding' && (
          <div
            data-testid="kit-seeding-banner"
            className="mx-4 mt-4 flex items-center gap-2.5 rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-low)] px-3.5 py-2.5 text-xs text-[var(--color-ink)]"
          >
            <RefreshCw size={14} className="shrink-0 animate-spin text-[var(--color-brand)]" />
            <span className="truncate font-medium">
              {seedStatus?.statusDetail ||
                kit.statusDetail ||
                'Seeding starter notes, cards, and drills…'}
            </span>
          </div>
        )}

        {(sources.length > 0 || kitHighlights.length > 0 || sourcesOpen || highlightsOpen) && (
          <div className="mx-4 mt-4 flex flex-wrap items-center gap-2">
            {(sources.length > 0 || sourcesOpen) && (
              <button
                type="button"
                data-testid="toggle-sources-drawer-btn"
                aria-expanded={sourcesOpen}
                onClick={() => setSourcesOpen((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  sourcesOpen
                    ? 'border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] text-[var(--color-ink)]'
                    : 'border-[var(--color-line)] bg-[var(--color-surface-low)] text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                <Paperclip size={13} />
                <span>Reference Sources ({sources.length})</span>
              </button>
            )}
            {(kitHighlights.length > 0 || highlightsOpen) && (
              <button
                type="button"
                data-testid="toggle-highlights-drawer-btn"
                aria-expanded={highlightsOpen}
                onClick={() => setHighlightsOpen((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  highlightsOpen
                    ? 'border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] text-[var(--color-ink)]'
                    : 'border-[var(--color-line)] bg-[var(--color-surface-low)] text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                <Highlighter size={13} />
                <span>Kit Highlights ({kitHighlights.length})</span>
              </button>
            )}
          </div>
        )}

        {sourcesOpen && (
          <div
            data-testid="kit-sources-drawer"
            className="mx-4 mt-3 space-y-2.5 rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-low)] p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[var(--color-ink)]">
                  Reference Sources ({sources.length})
                </div>
                <p className="text-[11.5px] text-[var(--color-ink-muted)]">
                  PDFs, URLs, and notes grounding this Kit.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSourcesOpen(false)}
              >
                Close
              </button>
            </div>

            {sources.length === 0 ? (
              <p className="text-xs text-[var(--color-ink-faint)]">
                No reference sources attached to this Kit.
              </p>
            ) : (
              <div className="space-y-2">
                {sources.map((src) => {
                  const isExpanded = expandedSourceId === src.id
                  const chunks = sourceChunksMap[src.id] || []

                  return (
                    <div
                      key={src.id}
                      className="space-y-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-card)] p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="rounded border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--color-ink-muted)] uppercase">
                              {src.kind}
                            </span>
                            <span className="truncate text-xs font-medium text-[var(--color-ink)]">
                              {src.title}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--color-ink-faint)] tabular-nums">
                            {src.sizeBytes > 0 && <span>{formatBytes(src.sizeBytes)}</span>}
                            {src.chunkCount > 0 && <span>{src.chunkCount} chunks</span>}
                            {src.url && (
                              <a
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[var(--color-brand)] hover:underline"
                              >
                                Source link <ExternalLink size={10} />
                              </a>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => handleToggleSourceChunks(src.id)}
                          >
                            <FileText size={12} />
                            {isExpanded ? 'Hide Chunks' : 'View Chunks'}
                          </button>
                          {src.hasFile && sourceKitRef && (
                            <a
                              href={kitsApi.downloadSourceUrl(sourceKitRef, src.id)}
                              download
                              className="btn btn-ghost btn-sm"
                              aria-label={`Download ${src.title}`}
                            >
                              <Download size={12} />
                              File
                            </a>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm text-[var(--color-err)]"
                            disabled={deletingSourceId === src.id}
                            aria-label={`Delete source ${src.title}`}
                            onClick={() => void handleDeleteSource(src)}
                          >
                            <Trash2 size={12} />
                            Delete
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="space-y-1.5 border-t border-[var(--color-line)] pt-2">
                          {loadingSourceId === src.id ? (
                            <p className="text-xs text-[var(--color-ink-faint)]">
                              Loading source excerpts…
                            </p>
                          ) : chunks.length === 0 ? (
                            <p className="text-xs text-[var(--color-ink-faint)]">
                              No indexed chunks for this source.
                            </p>
                          ) : (
                            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                              {chunks.map((ch, idx) => (
                                <div
                                  key={ch.id}
                                  className="rounded border border-[var(--color-line)] bg-[var(--color-surface-low)] p-2 text-xs text-[var(--color-ink)]"
                                >
                                  <div className="mb-0.5 font-mono text-[10px] text-[var(--color-ink-faint)]">
                                    Chunk {(ch.chunkIndex ?? idx) + 1}
                                  </div>
                                  <p className="whitespace-pre-wrap leading-relaxed text-[var(--color-ink-muted)]">
                                    {ch.text}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {highlightsOpen && (
          <div
            data-testid="kit-highlights-drawer"
            className="mx-4 mt-3 space-y-3 rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-low)] p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[var(--color-ink)]">
                  Kit Highlights ({kitHighlights.length})
                </div>
                <p className="text-[11.5px] text-[var(--color-ink-muted)]">
                  Saved passages and margin notes across this Kit.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {(['all', 'amber', 'sage', 'coral'] as const).map((ink) => (
                  <button
                    key={ink}
                    type="button"
                    onClick={() => setHighlightInkFilter(ink)}
                    className={`cursor-pointer rounded-md border px-2 py-0.5 text-[11px] capitalize ${
                      highlightInkFilter === ink
                        ? 'border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] font-semibold text-[var(--color-ink)]'
                        : 'border-transparent text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    {ink}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm ml-1"
                  onClick={() => setHighlightsOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>

            {filteredKitHighlights.length === 0 ? (
              <p className="text-xs text-[var(--color-ink-faint)]">
                No highlights match this filter yet.
              </p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {filteredKitHighlights.map((h) => {
                  const isEditing = editingHlId === h.id
                  return (
                    <div
                      key={h.id}
                      className="space-y-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-card)] p-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-[11px] font-medium text-[var(--color-ink-faint)]">
                            {resolveHighlightLocation(h)}
                          </div>
                          <div className={`hl-${h.color} inline-block rounded px-1.5 py-0.5 text-xs text-[var(--color-ink)]`}>
                            “{h.quote}”
                          </div>
                          {h.note && !isEditing && (
                            <p className="text-xs text-[var(--color-ink-muted)] italic">
                              {h.note}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() =>
                              navigate(
                                `${prefix}/guide/${encodeURIComponent(h.pillarId)}/${encodeURIComponent(h.topicId)}#blueprint-${encodeURIComponent(h.sectionId)}`,
                              )
                            }
                          >
                            Jump <ArrowUpRight size={12} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            aria-label="Edit highlight"
                            onClick={() => {
                              if (isEditing) {
                                setEditingHlId(null)
                              } else {
                                setEditingHlId(h.id)
                                setEditingHlNote(h.note || '')
                                setEditingHlColor(h.color)
                              }
                            }}
                          >
                            <Edit3 size={12} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm text-[var(--color-err)]"
                            aria-label="Delete highlight"
                            onClick={() => void handleDeleteDrawerHighlight(h)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-line)] pt-2">
                          <div className="flex items-center gap-1">
                            {HIGHLIGHT_INK_LABELS.map((sw) => (
                              <button
                                key={sw.color}
                                type="button"
                                aria-label={sw.label}
                                aria-pressed={editingHlColor === sw.color}
                                onClick={() => setEditingHlColor(sw.color)}
                                className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded border ${
                                  editingHlColor === sw.color
                                    ? 'border-[var(--color-ink)] bg-[var(--color-surface-elevated)]'
                                    : 'border-transparent'
                                }`}
                              >
                                <span
                                  className="h-3 w-3 rounded-full"
                                  style={{ backgroundColor: sw.dotVar }}
                                />
                              </button>
                            ))}
                          </div>
                          <input
                            type="text"
                            value={editingHlNote}
                            maxLength={500}
                            placeholder="Margin note..."
                            onChange={(e) => setEditingHlNote(e.target.value)}
                            className="min-w-[160px] flex-1 rounded-md border border-[var(--color-line-strong)] bg-[var(--color-surface-low)] px-2.5 py-1 text-xs text-[var(--color-ink)] focus:border-[var(--color-brand)] focus:outline-none"
                          />
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => setEditingHlId(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => void handleSaveDrawerHighlight(h)}
                          >
                            Save
                          </Button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {archivedNotes.length > 0 && (
          <div
            className="mx-4 mt-4 rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-low)] p-3.5"
            data-testid="archived-notes-drawer"
          >
            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between text-left text-xs font-semibold text-[var(--color-ink)]"
            >
              <span className="inline-flex items-center gap-2">
                <Archive size={15} className="text-[var(--color-brand)]" />
                Archived Notes ({archivedNotes.length}) — preserved from retired topics
              </span>
              {drawerOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>

            {drawerOpen && (
              <div className="mt-3 space-y-2.5 border-t border-[var(--color-line)] pt-3">
                {archivedNotes.map((note) => {
                  const key = `${note.pillarId}__${note.topicId}__${note.sectionId}`
                  return (
                    <div
                      key={key}
                      className="space-y-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-card)] p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <code className="font-mono text-[11px] text-[var(--color-ink-muted)]">
                          {note.pillarId} / {note.topicId} / {note.sectionId}
                        </code>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => void handleCopyArchived(note.content)}
                          >
                            <Copy size={12} /> Copy
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => openRefilePicker(key)}
                          >
                            <FolderInput size={12} /> Re-file
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => void handleDeleteArchived(note)}
                          >
                            <Trash2 size={12} /> Delete
                          </button>
                        </div>
                      </div>

                      <pre className="max-h-36 overflow-y-auto rounded bg-[var(--color-surface-low)] p-2 font-mono text-xs whitespace-pre-wrap text-[var(--color-ink)]">
                        {note.content}
                      </pre>

                      {refilingKey === key && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <SelectPopover
                            size="xs"
                            ariaLabel="Target pillar"
                            value={targetPillarId}
                            onChange={handlePillarTargetChange}
                            options={pillarOptions}
                            menuWidthClass="w-52"
                          />
                          <SelectPopover
                            size="xs"
                            ariaLabel="Target topic"
                            value={targetTopicId}
                            onChange={setTargetTopicId}
                            options={topicOptions}
                            menuWidthClass="w-60"
                          />
                          <SelectPopover
                            size="xs"
                            ariaLabel="Target section"
                            value={targetSectionId}
                            onChange={setTargetSectionId}
                            options={sectionOptions}
                            menuWidthClass="w-60"
                          />
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={
                              !targetPillarId || !targetTopicId || !targetSectionId
                            }
                            onClick={() => void handleRefileNote(note)}
                          >
                            Move Note
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        <BlueprintShell
          dogears={dogears}
          onToggleDogear={handleToggleDogear}
          onAskKit={() => openGuideChat()}
        />
      </div>

      {/* Desktop companion drawer only; Layout mounts the mobile drawer when isMobile */}
      {!isMobile && pillarId && (
        <ChatPanel
          page="guide"
          title={`Ask about ${skeleton.identity.name}`}
          placeholder="Ask about this component..."
        />
      )}
    </div>
  )
}
