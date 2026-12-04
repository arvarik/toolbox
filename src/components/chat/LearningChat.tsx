import {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  memo,
} from 'react'
import {
  BookOpen,
  Calculator,
  Check,
  Copy,
  ExternalLink,
  GitCommit,
  Layers,
  ListChecks,
  Loader2,
  Map as MapIcon,
  MoreHorizontal,
  RotateCcw,
} from 'lucide-react'
import type { Pillar } from '../../../shared/kits/kitSkeleton'
import MarkdownRenderer from '../shared/MarkdownRenderer'
import FlashcardReviewModal from '../shared/FlashcardReviewModal'
import Skeleton from '../shared/Skeleton'
import { InvitingComposer, KitAvatar } from '../ui'
import PersonaPicker from './PersonaPicker'
import { buildPersonasForKit, getStarterPromptsForKit, type PersonaId } from './personas'
import SessionPicker, { type ChatMessage, type ChatSession } from './SessionPicker'
import type { CommitTopicContext } from '../../stores/useCommitStore'
import useAppStore from '../../stores/appStore'
import { getActiveKitSlugForRequest, useActiveKit } from '../../stores/useKitStore'
import {
  chatApi,
  guideContentApi,
  type ChatCitation,
  type GeneratedFlashcardDraft,
} from '../../utils/api'

// ─── Session storage (scoped per Kit slug) ────────────────────────────────────
const SESSIONS_KEY = 'toolbox_learning_sessions'
const CURRENT_KEY = 'toolbox_learning_current'
const QUOTE_STORAGE_KEY = 'toolbox_chat_quote'
const MAX_MESSAGES = 120

function peekStoredQuote(): string | null {
  try {
    const raw = localStorage.getItem(QUOTE_STORAGE_KEY)
    if (raw && raw.trim()) return raw.trim()
  } catch {
    // ignore storage errors
  }
  return null
}

function sessionsStorageKey(slug: string | null | undefined): string {
  return slug && slug !== 'system-design' ? `${SESSIONS_KEY}:${slug}` : SESSIONS_KEY
}

function currentStorageKey(slug: string | null | undefined): string {
  return slug && slug !== 'system-design' ? `${CURRENT_KEY}:${slug}` : CURRENT_KEY
}

function loadSessions(slug: string | null | undefined): Record<string, ChatSession> {
  try {
    const raw = localStorage.getItem(sessionsStorageKey(slug))
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (typeof parsed === 'object' && parsed !== null) {
        return parsed as Record<string, ChatSession>
      }
    }
  } catch {
    /* ignore */
  }
  return {}
}

function saveSessions(slug: string | null | undefined, sessions: Record<string, ChatSession>): void {
  try {
    localStorage.setItem(sessionsStorageKey(slug), JSON.stringify(sessions))
  } catch {
    /* ignore */
  }
}

function loadCurrentId(slug: string | null | undefined): string | null {
  try {
    return localStorage.getItem(currentStorageKey(slug)) || null
  } catch {
    return null
  }
}

function saveCurrentId(slug: string | null | undefined, id: string): void {
  try {
    localStorage.setItem(currentStorageKey(slug), id)
  } catch {
    /* ignore */
  }
}

function normalizePersonaId(raw: string | null | undefined): PersonaId {
  if (raw === 'eli5' || raw === 'devil' || raw === 'gordon' || raw === 'socratic') {
    return raw
  }
  if (raw === 'strict') return 'gordon'
  return 'socratic'
}

let fallbackSessionSeq = 0

function generateSessionSuffix(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().slice(0, 8)
    }
    if (typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(4)
      crypto.getRandomValues(bytes)
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    }
  }
  fallbackSessionSeq += 1
  return fallbackSessionSeq.toString(36)
}

function makeSession(
  name?: string,
  topicContext?: Partial<CommitTopicContext>,
  persona: PersonaId = 'socratic',
): ChatSession {
  return {
    id: `session-${Date.now()}-${generateSessionSuffix()}`,
    name:
      name ||
      `Session ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`,
    persona,
    createdAt: new Date().toISOString(),
    messages: [],
    pillarId: topicContext?.pillarId || null,
    topicId: topicContext?.topicId || null,
    topicName: topicContext?.topicName || null,
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      /* ignore */
    }
  }
  return (
    <button
      type="button"
      onClick={() => {
        void handleCopy()
      }}
      title={copied ? 'Copied!' : 'Copy'}
      aria-label={copied ? 'Copied!' : 'Copy to clipboard'}
      className="inline-flex cursor-pointer items-center rounded p-1 text-[var(--color-ink-faint)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-ink)]"
    >
      {copied ? (
        <Check size={13} className="text-[var(--color-ok)]" />
      ) : (
        <Copy size={13} />
      )}
    </button>
  )
}

const MdContent = memo(function MdContent({ text }: { text: string }) {
  if (!text) return null
  return <MarkdownRenderer content={text} />
})

export interface ActiveStudyTopic {
  pillar: Pillar
  topic: Pillar['topics'][number]
}

interface PopupState {
  text: string
  top: number
  left: number
}

interface SectionStatus {
  completedSections: string[]
  emptySections: string[]
}

interface LearningChatProps {
  activeTopic?: ActiveStudyTopic | null
  onClearTopicOverride?: () => void
  onCommitClick?: (messages: ChatMessage[], topicContext: CommitTopicContext | null) => void
  routeKitSlug?: string | null
  onOpenTopics?: () => void
  activeTopicLabel?: string | null
  notebookOpen?: boolean
  onToggleNotebook?: () => void
  onSessionStateChange?: (state: { session: ChatSession | null; messages: ChatMessage[] }) => void
}

/**
 * LearningChat — full-page Socratic study stage authored by Kit with per-Kit session history.
 */
export default function LearningChat({
  activeTopic,
  onClearTopicOverride,
  onCommitClick,
  routeKitSlug,
  onOpenTopics,
  activeTopicLabel,
  notebookOpen,
  onToggleNotebook,
  onSessionStateChange,
}: LearningChatProps) {
  const apiKeyConfigured = useAppStore((s) => s.apiKeyConfigured)
  const selectedModel = useAppStore((s) => s.model)
  const addToast = useAppStore((s) => s.addToast)
  const { kit, kitSlug, skeleton, sectionsByPillar, capabilities, tutor } = useActiveKit()
  const effectiveKitSlug = routeKitSlug || kitSlug || getActiveKitSlugForRequest()
  const storageScope = effectiveKitSlug || 'system-design'
  const isCustomKit = Boolean(
    (effectiveKitSlug && effectiveKitSlug !== 'system-design') ||
      (kit && skeleton.identity.slug !== 'system-design'),
  )

  const activePersonas = useMemo(
    () => buildPersonasForKit(tutor, isCustomKit),
    [tutor, isCustomKit],
  )
  const defaultStarters = useMemo(
    () => getStarterPromptsForKit(tutor, isCustomKit).slice(0, 3),
    [tutor, isCustomKit],
  )

  // Sessions state
  const [sessions, setSessions] = useState<Record<string, ChatSession>>({})
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [loadedScope, setLoadedScope] = useState<string | null>(null)
  const isLoaded = loadedScope === storageScope

  // Derive current session
  const currentSession = currentId ? sessions[currentId] || null : null
  const emptyMessages = useMemo<ChatMessage[]>(() => [], [])
  const messages = currentSession?.messages || emptyMessages

  const [input, setInput] = useState('')
  const [quotedSnippet, setQuotedSnippet] = useState<string | null>(() => peekStoredQuote())
  const [isLoading, setIsLoading] = useState(false)
  const [activeTool, setActiveTool] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [starters, setStarters] = useState<string[]>(() =>
    getStarterPromptsForKit(tutor, isCustomKit).slice(0, 3),
  )
  const [loadingStarters, setLoadingStarters] = useState(false)
  const [generatingMap, setGeneratingMap] = useState(false)
  const [personaId, setPersonaId] = useState<PersonaId>('socratic')

  const [sectionStatus, setSectionStatus] = useState<SectionStatus | null>(null)

  // Flashcards state
  const [popupState, setPopupState] = useState<PopupState | null>(null)
  const [showReviewModal, setShowReviewModal] = useState(false)
  const [generatedCards, setGeneratedCards] = useState<GeneratedFlashcardDraft[]>([])
  const [isGeneratingCards, setIsGeneratingCards] = useState(false)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  const currentIdRef = useRef(currentId)
  useEffect(() => {
    currentIdRef.current = currentId
  }, [currentId])
  const sessionsRef = useRef(sessions)
  useEffect(() => {
    sessionsRef.current = sessions
  }, [sessions])
  const personaIdRef = useRef(personaId)
  personaIdRef.current = personaId

  const pendingSavesRef = useRef<
    Map<
      string,
      {
        timer: ReturnType<typeof setTimeout>
        session: ChatSession
        kitSlug: string | null
      }
    >
  >(new Map())
  const lastSavedSnapshotsRef = useRef<Map<string, string>>(new Map())

  const flushPendingSessionSaves = useCallback((onlyId?: string) => {
    const entries = Array.from(pendingSavesRef.current.entries())
    for (const [id, entry] of entries) {
      if (onlyId && id !== onlyId) continue
      clearTimeout(entry.timer)
      pendingSavesRef.current.delete(id)
      lastSavedSnapshotsRef.current.set(id, JSON.stringify(entry.session))
      Promise.resolve(chatApi.saveSession(entry.session, entry.kitSlug)).catch((err: unknown) =>
        console.error('Failed to sync session', err),
      )
    }
  }, [])

  const activeTopicIdRef = useRef<string | undefined>(undefined)

  const lastEmittedSessionKeyRef = useRef<string>('')

  const resolvedTopic = useMemo<ActiveStudyTopic | null>(() => {
    if (activeTopic) return activeTopic
    const pId = currentSession?.pillarId
    const tId = currentSession?.topicId
    if (!pId || !tId) return null
    const p = skeleton.pillars.find((item) => item.id === pId)
    const t = p?.topics.find((item) => item.id === tId)
    return p && t ? { pillar: p, topic: t } : null
  }, [activeTopic, currentSession?.pillarId, currentSession?.topicId, skeleton.pillars])

  const resolvedPillarId = resolvedTopic?.pillar.id ?? null
  const resolvedTopicId = resolvedTopic?.topic.id ?? null
  const resolvedTopicName = resolvedTopic?.topic.name ?? null

  useEffect(() => {
    const sessionKey = `${currentSession?.id ?? ''}:${currentSession?.pillarId ?? ''}:${currentSession?.topicId ?? ''}`
    if (isLoading && lastEmittedSessionKeyRef.current === sessionKey) {
      return
    }
    lastEmittedSessionKeyRef.current = sessionKey
    onSessionStateChange?.({ session: currentSession, messages })
  }, [isLoading, currentSession, messages, onSessionStateChange])

  // Load from API & migrate legacy default-Kit local data if needed whenever active Kit changes
  useEffect(() => {
    let cancelled = false
    flushPendingSessionSaves()
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setIsLoading(false)
    setActiveTool(null)
    setLoadedScope(null)
    setSessions({})
    setCurrentId(null)
    setSectionStatus(null)
    setErrorMsg(null)
    lastSavedSnapshotsRef.current.clear()
    activeTopicIdRef.current = undefined

    async function initSessions() {
      try {
        const backendSessions =
          ((await chatApi.getSessions()) || {}) as Record<string, ChatSession>
        if (cancelled) return

        const canMigrateLegacy = !isCustomKit && storageScope === 'system-design'
        let finalSessions: Record<string, ChatSession> = { ...backendSessions }

        if (canMigrateLegacy) {
          const localSessions = loadSessions(storageScope)
          let needsMigration = false
          const toMigrate: Record<string, ChatSession> = {}
          for (const [id, s] of Object.entries(localSessions)) {
            if (!backendSessions[id]) {
              needsMigration = true
              toMigrate[id] = s
            }
          }

          if (needsMigration) {
            await chatApi.migrateBulk(toMigrate)
            if (cancelled) return
            finalSessions =
              ((await chatApi.getSessions()) || {}) as Record<string, ChatSession>
            if (cancelled) return
          }
        }

        // Bootstrap if empty
        if (Object.keys(finalSessions).length === 0) {
          const first = makeSession(undefined, undefined, personaIdRef.current)
          finalSessions = { [first.id]: first }
          await chatApi.saveSession(first)
          if (cancelled) return
        }

        const saved = loadCurrentId(storageScope)
        const initialId =
          saved && finalSessions[saved]
            ? saved
            : (Object.keys(finalSessions).sort(
                (a, b) =>
                  new Date(finalSessions[b]?.createdAt ?? 0).getTime() -
                  new Date(finalSessions[a]?.createdAt ?? 0).getTime(),
              )[0] ?? null)

        for (const [id, sess] of Object.entries(finalSessions)) {
          lastSavedSnapshotsRef.current.set(id, JSON.stringify(sess))
        }
        sessionsRef.current = finalSessions
        currentIdRef.current = initialId
        setSessions(finalSessions)
        setCurrentId(initialId)
        if (initialId && finalSessions[initialId]?.persona) {
          setPersonaId(normalizePersonaId(finalSessions[initialId].persona))
        }
        setLoadedScope(storageScope)
      } catch (err) {
        if (cancelled) return
        console.error('Failed to load chat sessions', err)
        addToast({ message: 'Error loading sessions', type: 'error' })
        setLoadedScope(storageScope)
      }
    }

    void initSessions()
    return () => {
      cancelled = true
      flushPendingSessionSaves()
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
    }
  }, [storageScope, isCustomKit, addToast, flushPendingSessionSaves])

  // Persist sessions per-session with debounce (never drops prior session replies on fast switches)
  useEffect(() => {
    if (!isLoaded) return
    saveSessions(storageScope, sessions)
    const captureKitSlug = effectiveKitSlug ?? null

    for (const [id, session] of Object.entries(sessions)) {
      const snapshot = JSON.stringify(session)
      if (lastSavedSnapshotsRef.current.get(id) === snapshot) continue

      const existingPending = pendingSavesRef.current.get(id)
      if (existingPending) {
        clearTimeout(existingPending.timer)
      }
      const timer = setTimeout(() => {
        pendingSavesRef.current.delete(id)
        lastSavedSnapshotsRef.current.set(id, snapshot)
        Promise.resolve(chatApi.saveSession(session, captureKitSlug)).catch((err: unknown) =>
          console.error('Failed to sync session', err),
        )
      }, 1500)
      pendingSavesRef.current.set(id, { timer, session, kitSlug: captureKitSlug })
    }
  }, [sessions, isLoaded, storageScope, effectiveKitSlug])

  useEffect(() => {
    if (isLoaded && currentId) saveCurrentId(storageScope, currentId)
  }, [currentId, isLoaded, storageScope])

  // Scroll to bottom when messages change (instant during streaming or reduced-motion to prevent jank)
  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    messagesEndRef.current?.scrollIntoView({
      behavior: isLoading || prefersReduced ? 'auto' : 'smooth',
    })
  }, [messages, isLoading])

  // Keep scroll pinned to bottom on container resize
  useEffect(() => {
    const container = messagesContainerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return

    let lastScrollHeight = container.scrollHeight
    let lastClientHeight = container.clientHeight

    const handleResize = () => {
      const scrollOffset = lastScrollHeight - container.scrollTop - lastClientHeight
      const wasAtBottom = scrollOffset < 30

      if (wasAtBottom) {
        container.style.scrollBehavior = 'auto'
        container.scrollTop = container.scrollHeight - container.clientHeight
        void container.offsetHeight
        container.style.scrollBehavior = 'smooth'
      }

      lastScrollHeight = container.scrollHeight
      lastClientHeight = container.clientHeight
    }

    const observer = new ResizeObserver(handleResize)
    observer.observe(container)

    return () => observer.disconnect()
  }, [])

  // Focus input and clear consumed initial quote from localStorage on mount
  useEffect(() => {
    try {
      localStorage.removeItem(QUOTE_STORAGE_KEY)
    } catch {
      /* ignore */
    }
    inputRef.current?.focus()
  }, [])

  // Pick up docked quote from Guide / Inspector ('toolbox:ask-kit' or localStorage)
  useEffect(() => {
    const onAskKit = (e: Event) => {
      const detailQuote = (e as CustomEvent<{ quote?: string }>).detail?.quote
      const nextQuote = (detailQuote && detailQuote.trim()) || peekStoredQuote()
      if (nextQuote) {
        try {
          localStorage.removeItem(QUOTE_STORAGE_KEY)
        } catch {
          /* ignore */
        }
        setQuotedSnippet(nextQuote)
        inputRef.current?.focus()
      }
    }
    window.addEventListener('toolbox:ask-kit', onAskKit)
    return () => window.removeEventListener('toolbox:ask-kit', onAskKit)
  }, [])

  const clearQuote = useCallback(() => {
    setQuotedSnippet(null)
    try {
      localStorage.removeItem(QUOTE_STORAGE_KEY)
    } catch {
      /* ignore */
    }
  }, [])

  // Pick up a draft handed over by the BotE Calculator export
  useEffect(() => {
    const importDraft = () => {
      try {
        const draft = sessionStorage.getItem('toolbox_chat_draft')
        if (draft) {
          sessionStorage.removeItem('toolbox_chat_draft')
          setInput(draft)
          inputRef.current?.focus()
        }
      } catch {
        // Session storage unavailable — nothing to import
      }
    }
    importDraft()
    window.addEventListener('toolbox-chat-draft', importDraft)
    return () => window.removeEventListener('toolbox-chat-draft', importDraft)
  }, [])

  // Handle text selection for flashcard generation
  const popupInteractingRef = useRef(false)
  const isMouseDraggingRef = useRef(false)
  const popupReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const markPopupInteracting = useCallback(() => {
    if (popupReleaseTimerRef.current) {
      clearTimeout(popupReleaseTimerRef.current)
      popupReleaseTimerRef.current = null
    }
    popupInteractingRef.current = true
  }, [])

  const checkSelection = useCallback((e: MouseEvent | null) => {
    if (popupInteractingRef.current) return
    if (e && typeof e.buttons === 'number' && (e.buttons & 1) === 1) return
    const targetEl = e?.target instanceof Element ? e.target : null
    if (
      targetEl?.closest('#flashcard-popup') ||
      targetEl?.closest('input') ||
      targetEl?.closest('textarea') ||
      targetEl?.closest('.flashcard-modal-ignore')
    ) {
      return
    }

    const selection = window.getSelection()
    const text = selection?.toString().trim() ?? ''

    if (selection && selection.rangeCount > 0 && text.length > 10) {
      const anchor = selection.anchorNode
      const msgContainer = anchor?.parentElement?.closest('.learning-chat-messages')
      if (msgContainer) {
        const range = selection.getRangeAt(0)
        const rect = range.getBoundingClientRect()
        const isCoarse =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(pointer: coarse)').matches
        const placeBelow = isCoarse || rect.top < 72
        const popupTop = placeBelow
          ? Math.min(window.innerHeight - 64, rect.bottom + 10)
          : Math.max(10, rect.top - 48)
        setPopupState({
          text,
          top: popupTop,
          left: Math.min(Math.max(88, rect.left + rect.width / 2), window.innerWidth - 88),
        })
        return
      }
    }
    setPopupState(null)
  }, [])

  useEffect(() => {
    let selectionTimer: ReturnType<typeof setTimeout> | undefined

    const clearSelectionTimer = () => {
      if (selectionTimer !== undefined) {
        clearTimeout(selectionTimer)
        selectionTimer = undefined
      }
    }

    const isPopupTarget = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest('#flashcard-popup'))

    const handleMouseDown = (e: MouseEvent) => {
      if (isPopupTarget(e.target)) return
      const button = typeof e.button === 'number' ? e.button : 0
      const buttons = typeof e.buttons === 'number' ? e.buttons : 0
      if (button === 0 || (buttons & 1) === 1) {
        isMouseDraggingRef.current = true
        clearSelectionTimer()
      }
    }

    const handlePointerDown = (e: PointerEvent) => {
      if (isPopupTarget(e.target)) return
      if (e.pointerType !== 'mouse') {
        isMouseDraggingRef.current = false
        return
      }
      const button = typeof e.button === 'number' ? e.button : 0
      const buttons = typeof e.buttons === 'number' ? e.buttons : 0
      if (button === 0 || (buttons & 1) === 1) {
        isMouseDraggingRef.current = true
        clearSelectionTimer()
      }
    }

    const handleTouchStart = (e: TouchEvent) => {
      if (isPopupTarget(e.target)) return
      isMouseDraggingRef.current = false
    }

    const handleMouseMove = (e: MouseEvent) => {
      if (!isMouseDraggingRef.current) return
      if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
        finishMouseDrag()
      }
    }

    const finishMouseDrag = (e?: Event) => {
      if (e && 'pointerType' in e) {
        const pt = (e as PointerEvent).pointerType
        if (pt && pt !== 'mouse') return
      }
      if (e && 'buttons' in e && e.type !== 'pointercancel' && e.type !== 'dragend') {
        const buttons = (e as MouseEvent).buttons
        if (typeof buttons === 'number' && (buttons & 1) === 1) return
      }
      const wasDragging = isMouseDraggingRef.current
      isMouseDraggingRef.current = false
      if (wasDragging) {
        clearSelectionTimer()
        checkSelection(e instanceof MouseEvent ? e : null)
      }
    }

    const handleDirectMouseUp = (e: MouseEvent) => {
      if ((e.buttons & 1) === 1) return
      isMouseDraggingRef.current = false
      clearSelectionTimer()
      checkSelection(e)
    }

    const handleWindowBlur = () => {
      isMouseDraggingRef.current = false
      clearSelectionTimer()
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        isMouseDraggingRef.current = false
        clearSelectionTimer()
      }
    }

    const handleSelectionChange = () => {
      if (popupInteractingRef.current || isMouseDraggingRef.current) {
        clearSelectionTimer()
        return
      }
      clearSelectionTimer()
      selectionTimer = setTimeout(() => {
        selectionTimer = undefined
        if (popupInteractingRef.current || isMouseDraggingRef.current) return
        checkSelection(null)
      }, 300)
    }
    const schedulePopupRelease = () => {
      if (!popupInteractingRef.current) return
      if (popupReleaseTimerRef.current) clearTimeout(popupReleaseTimerRef.current)
      popupReleaseTimerRef.current = setTimeout(() => {
        popupInteractingRef.current = false
        popupReleaseTimerRef.current = null
      }, 80)
    }
    document.addEventListener('mousedown', handleMouseDown, true)
    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('touchstart', handleTouchStart, true)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    document.addEventListener('mouseup', handleDirectMouseUp)
    document.addEventListener('selectionchange', handleSelectionChange)
    window.addEventListener('mousemove', handleMouseMove, true)
    window.addEventListener('mouseup', finishMouseDrag, true)
    window.addEventListener('pointerup', finishMouseDrag, true)
    window.addEventListener('pointercancel', finishMouseDrag, true)
    window.addEventListener('dragend', finishMouseDrag, true)
    window.addEventListener('blur', handleWindowBlur)
    window.addEventListener('pointerup', schedulePopupRelease)
    window.addEventListener('pointercancel', schedulePopupRelease)
    window.addEventListener('touchend', schedulePopupRelease)
    window.addEventListener('touchcancel', schedulePopupRelease)
    window.addEventListener('mouseup', schedulePopupRelease)

    return () => {
      isMouseDraggingRef.current = false
      document.removeEventListener('mousedown', handleMouseDown, true)
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('touchstart', handleTouchStart, true)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      document.removeEventListener('mouseup', handleDirectMouseUp)
      document.removeEventListener('selectionchange', handleSelectionChange)
      window.removeEventListener('mousemove', handleMouseMove, true)
      window.removeEventListener('mouseup', finishMouseDrag, true)
      window.removeEventListener('pointerup', finishMouseDrag, true)
      window.removeEventListener('pointercancel', finishMouseDrag, true)
      window.removeEventListener('dragend', finishMouseDrag, true)
      window.removeEventListener('blur', handleWindowBlur)
      window.removeEventListener('pointerup', schedulePopupRelease)
      window.removeEventListener('pointercancel', schedulePopupRelease)
      window.removeEventListener('touchend', schedulePopupRelease)
      window.removeEventListener('touchcancel', schedulePopupRelease)
      window.removeEventListener('mouseup', schedulePopupRelease)
      clearSelectionTimer()
      if (popupReleaseTimerRef.current) {
        clearTimeout(popupReleaseTimerRef.current)
        popupReleaseTimerRef.current = null
      }
    }
  }, [checkSelection])

  const handleGenerateAdHocFlashcard = async () => {
    if (!popupState?.text) return
    popupInteractingRef.current = false
    setIsGeneratingCards(true)
    const textToGen = popupState.text
    setPopupState(null)

    try {
      const topicName = activeTopic?.topic?.name || currentSession?.topicName || undefined

      let sessionContext = ''
      if (messages.length > 0) {
        const recentMsgs = messages.slice(-4)
        sessionContext = recentMsgs
          .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content.slice(0, 300)}`)
          .join('\n')
      }

      const res = await chatApi.generateFlashcards({
        text: textToGen,
        topicName,
        model: selectedModel,
        sessionContext,
      })
      if (res.cards && res.cards.length > 0) {
        setGeneratedCards(res.cards)
        setShowReviewModal(true)
      } else {
        addToast({
          type: 'info',
          message: 'No flashcards could be generated from that selection.',
        })
      }
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to generate flashcard.',
      })
    } finally {
      setIsGeneratingCards(false)
    }
  }

  const handleGenerateSessionFlashcards = async () => {
    if (messages.length === 0 || isGeneratingCards) return
    setIsGeneratingCards(true)

    try {
      const topicName = activeTopic?.topic?.name || currentSession?.topicName || undefined

      const fullSessionText = messages
        .filter((m) => m.content.trim().length > 0)
        .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content}`)
        .join('\n\n')

      const res = await chatApi.generateFlashcards({
        text: fullSessionText,
        topicName,
        model: selectedModel,
        sessionContext: '',
      })

      if (res.cards && res.cards.length > 0) {
        setGeneratedCards(res.cards)
        setShowReviewModal(true)
      } else {
        addToast({ type: 'info', message: 'No flashcards could be generated from this session.' })
      }
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to generate flashcards.',
      })
    } finally {
      setIsGeneratingCards(false)
    }
  }

  // Update messages for a specific session (prevents cross-session bleed if user switches mid-stream)
  const updateSessionMessages = useCallback(
    (
      targetSessionId: string,
      updaterOrMessages: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[]),
    ) => {
      setSessions((prev) => {
        const session = prev[targetSessionId]
        if (!session) return prev
        const newMessages =
          typeof updaterOrMessages === 'function'
            ? updaterOrMessages(session.messages)
            : updaterOrMessages
        return {
          ...prev,
          [targetSessionId]: {
            ...session,
            messages: newMessages.slice(-MAX_MESSAGES),
          },
        }
      })
    },
    [],
  )

  const setMessages = useCallback(
    (updaterOrMessages: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => {
      const targetId = currentIdRef.current
      if (!targetId) return
      updateSessionMessages(targetId, updaterOrMessages)
    },
    [updateSessionMessages],
  )

  const abortActiveStream = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
    setIsLoading(false)
    setActiveTool(null)
    const activeId = currentIdRef.current
    if (activeId) {
      updateSessionMessages(activeId, (prev) => {
        const last = prev[prev.length - 1]
        return last && last.role === 'ai' && !last.content.trim() ? prev.slice(0, -1) : prev
      })
    }
  }, [updateSessionMessages])

  const handleSend = useCallback(
    async (customText?: string, overrideHistory: ChatMessage[] | null = null) => {
      const baseText = typeof customText === 'string' ? customText.trim() : input.trim()
      const attachQuote = overrideHistory === null ? quotedSnippet : null
      const targetSessionId = currentIdRef.current
      if ((!baseText && !attachQuote) || isLoading || !targetSessionId) return

      const text = attachQuote
        ? `> ${attachQuote}\n\n${baseText || 'Explain this passage.'}`
        : baseText

      const currentHistory = overrideHistory || messages
      const currentPersonaObj = activePersonas[personaId] || activePersonas.socratic
      const userMessage: ChatMessage = {
        role: 'user',
        content: text,
        model: selectedModel,
        persona: currentPersonaObj,
      }
      const newMessages = [...currentHistory, userMessage]
      updateSessionMessages(targetSessionId, newMessages)
      if (typeof customText !== 'string') setInput('')
      if (attachQuote) clearQuote()
      setIsLoading(true)
      setActiveTool(null)
      setErrorMsg(null)

      const controller = new AbortController()
      abortControllerRef.current = controller
      const signal = controller.signal

      try {
        const aiPlaceholder: ChatMessage = {
          role: 'ai',
          content: '',
          model: selectedModel,
          persona: currentPersonaObj,
        }
        updateSessionMessages(targetSessionId, [...newMessages, aiPlaceholder])

        let currentPersona = currentPersonaObj.context
        if (
          sectionStatus &&
          (sectionStatus.emptySections.length > 0 || sectionStatus.completedSections.length > 0)
        ) {
          const topicName =
            currentSession?.topicName || resolvedTopicName || 'this topic'
          currentPersona += `\n\n[STUDY SESSION CONTEXT]\nThe student is studying: "${topicName}".`
          if (sectionStatus.completedSections.length > 0) {
            currentPersona += `\nSections already covered in their guide (they have notes on these): ${sectionStatus.completedSections.join(', ')}.`
          }
          if (sectionStatus.emptySections.length > 0) {
            currentPersona += `\nSections NOT yet covered (empty, no notes): ${sectionStatus.emptySections.join(', ')}.`
            currentPersona += `\n\n[STEERING INSTRUCTION]\n${currentPersonaObj.steeringStyle || 'When the current topic is exhausted, naturally guide the conversation toward the first uncovered section. Only introduce ONE new section at a time.'}`
            currentPersona += `\nIMPORTANT: Do NOT dump all uncovered sections at once. Address them naturally, one at a time, as the conversation flows. Always respond to the user's immediate question first, then steer if appropriate.`
          }
        }

        let streamedCitations: ChatCitation[] = []

        const fullText = (await chatApi.stream(
          {
            message: text,
            context: currentPersona,
            persona: personaId,
            history: currentHistory,
            model: selectedModel,
          },
          (partialText: string) => {
            if (signal.aborted) return
            if (partialText) setActiveTool(null)
            updateSessionMessages(targetSessionId, (prev) => {
              const updated = [...prev]
              const existing = updated[updated.length - 1]
              updated[updated.length - 1] = {
                role: 'ai',
                content: partialText,
                model: selectedModel,
                persona: currentPersonaObj,
                ...(existing?.citations?.length ? { citations: existing.citations } : {}),
              }
              return updated
            })
          },
          (toolName: string) => {
            if (!signal.aborted) setActiveTool(toolName)
          },
          signal,
          (cits) => {
            if (signal.aborted) return
            const seen = new Set(streamedCitations.map((c) => c.url))
            for (const c of cits) {
              if (c?.url && !seen.has(c.url)) {
                seen.add(c.url)
                streamedCitations = [...streamedCitations, c]
              }
            }
            updateSessionMessages(targetSessionId, (prev) => {
              const updated = [...prev]
              const existing = updated[updated.length - 1]
              if (existing?.role === 'ai') {
                updated[updated.length - 1] = { ...existing, citations: streamedCitations }
              }
              return updated
            })
          },
        )) as string

        if (signal.aborted) return

        updateSessionMessages(targetSessionId, (prev) => {
          const updated = [...prev]
          const existing = updated[updated.length - 1]
          const finalCits = streamedCitations.length > 0 ? streamedCitations : existing?.citations
          updated[updated.length - 1] = {
            role: 'ai',
            content: fullText,
            model: selectedModel,
            persona: currentPersonaObj,
            ...(finalCits?.length ? { citations: finalCits } : {}),
          }
          return updated
        })
      } catch (err) {
        if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return
        const msg = err instanceof Error ? err.message : 'Request failed'
        setErrorMsg(msg)
        updateSessionMessages(targetSessionId, [
          ...newMessages,
          { role: 'ai', content: `Error: ${msg}. Please check your API key in Settings.` },
        ])
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null
          setIsLoading(false)
          setActiveTool(null)
        }
      }
    },
    [
      input,
      quotedSnippet,
      clearQuote,
      isLoading,
      messages,
      selectedModel,
      updateSessionMessages,
      personaId,
      activePersonas,
      sectionStatus,
      resolvedTopicName,
      currentSession,
    ],
  )

  // Bind or create a topic-scoped session once sessions have finished loading
  useEffect(() => {
    if (!isLoaded || !activeTopic) return

    const targetKey = `${activeTopic.pillar.id}:${activeTopic.topic.id}`
    if (activeTopicIdRef.current === targetKey) return
    activeTopicIdRef.current = targetKey

    const topicCtx: CommitTopicContext = {
      pillarId: activeTopic.pillar.id,
      topicId: activeTopic.topic.id,
      topicName: activeTopic.topic.name,
    }

    const currId = currentIdRef.current
    const session = currId ? sessionsRef.current[currId] : undefined

    if (
      session &&
      session.pillarId === topicCtx.pillarId &&
      session.topicId === topicCtx.topicId
    ) {
      return
    }

    if (session && currId && session.messages.length === 0 && !session.topicId) {
      const tagged: ChatSession = {
        ...session,
        name: `Study: ${activeTopic.topic.name}`,
        persona: session.persona ?? personaIdRef.current,
        pillarId: topicCtx.pillarId,
        topicId: topicCtx.topicId,
        topicName: topicCtx.topicName,
      }
      sessionsRef.current = { ...sessionsRef.current, [currId]: tagged }
      setSessions((prev) => ({ ...prev, [currId]: tagged }))
      lastSavedSnapshotsRef.current.set(currId, JSON.stringify(tagged))
      void Promise.resolve(chatApi.saveSession(tagged)).catch(() => null)
      return
    }

    let s = makeSession(`Study: ${activeTopic.topic.name}`, topicCtx, personaIdRef.current)
    if (sessionsRef.current[s.id]) {
      s = { ...s, id: `${s.id}-${Object.keys(sessionsRef.current).length + 1}` }
    }
    sessionsRef.current = { ...sessionsRef.current, [s.id]: s }
    currentIdRef.current = s.id
    setSessions((prev) => ({ ...prev, [s.id]: s }))
    setCurrentId(s.id)
    saveCurrentId(storageScope, s.id)
    lastSavedSnapshotsRef.current.set(s.id, JSON.stringify(s))
    void Promise.resolve(chatApi.saveSession(s)).catch(() => null)
  }, [isLoaded, activeTopic, storageScope])

  // Handle resolvedTopic starters and section completion status (works on topic reload too)
  useEffect(() => {
    if (!resolvedPillarId || !resolvedTopicId) {
      setSectionStatus(null)
      setTimeout(() => setStarters(defaultStarters), 0)
      return
    }

    const pillarSections = sectionsByPillar[resolvedPillarId] || []
    if (pillarSections.length > 0) {
      Promise.resolve(
        guideContentApi?.getForTopic?.(resolvedPillarId, resolvedTopicId),
      )
        .then((data: Record<string, { content?: string }> | null | undefined) => {
          const completed: string[] = []
          const empty: string[] = []
          pillarSections.forEach((sec) => {
            if (data?.[sec.id]?.content?.trim()) {
              completed.push(sec.name)
            } else {
              empty.push(sec.name)
            }
          })
          setSectionStatus({ completedSections: completed, emptySections: empty })
        })
        .catch(() => setSectionStatus(null))
    } else {
      setSectionStatus(null)
    }

    let active = true
    let settled = false
    const loadingTimer = setTimeout(() => {
      if (active && !settled) setLoadingStarters(true)
    }, 0)
    const activeSlug = effectiveKitSlug
    const params = new URLSearchParams({
      pillarId: resolvedPillarId,
      topicId: resolvedTopicId,
      topicName: resolvedTopicName || resolvedTopicId,
      model: selectedModel,
    })
    Promise.resolve(
      fetch(`/api/chat/starters?${params.toString()}`, {
        cache: 'no-store',
        headers: activeSlug ? { 'X-Toolbox-Kit': activeSlug } : undefined,
      }),
    )
      .then((res) => (res?.ok ? res.json() : null))
      .then((data: { suggestions?: string[] } | null) => {
        if (active && data?.suggestions) {
          setStarters(data.suggestions.slice(0, 3))
        }
      })
      .catch((err: unknown) => console.error('Failed to fetch starters', err))
      .finally(() => {
        settled = true
        clearTimeout(loadingTimer)
        if (active) setLoadingStarters(false)
      })

    return () => {
      active = false
      clearTimeout(loadingTimer)
    }
  }, [
    resolvedPillarId,
    resolvedTopicId,
    resolvedTopicName,
    selectedModel,
    sectionsByPillar,
    defaultStarters,
    effectiveKitSlug,
  ])

  const handleStop = () => {
    abortActiveStream()
  }

  const handleRetry = (index: number) => {
    const userMsg = messages[index]
    if (userMsg && userMsg.role === 'user') {
      const newHistory = messages.slice(0, index)
      setMessages(newHistory)
      setTimeout(() => {
        void handleSend(userMsg.content, newHistory)
      }, 50)
    }
  }

  const handleGenerateConceptMap = async () => {
    if (messages.length < 2 || generatingMap) return
    setGeneratingMap(true)
    setErrorMsg(null)

    try {
      const { response } = (await chatApi.generateConceptMap({
        history: messages,
        model: selectedModel,
      })) as { response: string }
      setMessages((prev) => [
        ...prev,
        {
          role: 'ai',
          content: `Here's a concept map summarizing what we just discussed:\n\n${response}`,
        },
      ])
    } catch (err) {
      setErrorMsg(
        `Failed to generate concept map: ${err instanceof Error ? err.message : 'Unknown error'}`,
      )
    } finally {
      setGeneratingMap(false)
    }
  }

  // ── Session management ──────────────────────────────────────────────────────
  const createSession = useCallback(
    (name?: string) => {
      abortActiveStream()
      flushPendingSessionSaves()
      onClearTopicOverride?.()
      activeTopicIdRef.current = undefined
      const s = makeSession(name, undefined, personaIdRef.current)
      currentIdRef.current = s.id
      setSessions((prev) => ({ ...prev, [s.id]: s }))
      setCurrentId(s.id)
      setInput('')
      setErrorMsg(null)
      lastSavedSnapshotsRef.current.set(s.id, JSON.stringify(s))
      Promise.resolve(chatApi.saveSession(s)).catch(() => {})
      addToast({ type: 'info', message: `Started "${s.name}"` })
    },
    [abortActiveStream, flushPendingSessionSaves, addToast, onClearTopicOverride],
  )

  const switchSession = useCallback(
    (id: string) => {
      if (id === currentIdRef.current) return
      abortActiveStream()
      flushPendingSessionSaves()
      onClearTopicOverride?.()
      activeTopicIdRef.current = undefined
      currentIdRef.current = id
      setCurrentId(id)
      const target = sessionsRef.current[id]
      setPersonaId(normalizePersonaId(target?.persona))
      setInput('')
      setErrorMsg(null)
    },
    [abortActiveStream, flushPendingSessionSaves, onClearTopicOverride],
  )

  const handleSelectPersona = useCallback((nextPersona: PersonaId) => {
    setPersonaId(nextPersona)
    const currId = currentIdRef.current
    if (!currId) return
    setSessions((prev) => {
      const existing = prev[currId]
      if (!existing) return prev
      return { ...prev, [currId]: { ...existing, persona: nextPersona } }
    })
  }, [])

  const renameSession = useCallback((id: string, name: string) => {
    setSessions((prev) => {
      const existing = prev[id]
      if (!existing) return prev
      const nextSession = { ...existing, name }
      lastSavedSnapshotsRef.current.set(id, JSON.stringify(nextSession))
      Promise.resolve(chatApi.saveSession(nextSession)).catch(() => {})
      return { ...prev, [id]: nextSession }
    })
  }, [])

  const deleteSession = useCallback(
    (id: string) => {
      const pending = pendingSavesRef.current.get(id)
      if (pending) {
        clearTimeout(pending.timer)
        pendingSavesRef.current.delete(id)
      }
      lastSavedSnapshotsRef.current.delete(id)
      if (id === currentIdRef.current) {
        abortActiveStream()
        onClearTopicOverride?.()
        activeTopicIdRef.current = undefined
      }
      Promise.resolve(chatApi.deleteSession(id)).catch((err: unknown) =>
        console.error('Failed to delete session', err),
      )
      setSessions((prev) => {
        const next = { ...prev }
        delete next[id]
        if (id === currentIdRef.current) {
          const remaining = Object.keys(next).sort(
            (a, b) =>
              new Date(next[b]?.createdAt ?? 0).getTime() -
              new Date(next[a]?.createdAt ?? 0).getTime(),
          )
          if (remaining.length > 0) {
            const nextId = remaining[0]
            currentIdRef.current = nextId
            setCurrentId(nextId)
            setPersonaId(normalizePersonaId(next[nextId]?.persona))
          } else {
            const fresh = makeSession(undefined, undefined, personaIdRef.current)
            next[fresh.id] = fresh
            currentIdRef.current = fresh.id
            setCurrentId(fresh.id)
            lastSavedSnapshotsRef.current.set(fresh.id, JSON.stringify(fresh))
            Promise.resolve(chatApi.saveSession(fresh)).catch(() => {})
          }
        }
        return next
      })
    },
    [abortActiveStream, onClearTopicOverride],
  )

  const [showActionsMenu, setShowActionsMenu] = useState(false)
  const actionsMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        actionsMenuRef.current &&
        e.target instanceof Node &&
        !actionsMenuRef.current.contains(e.target)
      ) {
        setShowActionsMenu(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const aiMessages = messages.filter((m) => m.role === 'ai' && m.content.trim().length > 0)
  const visibleStarters = starters.slice(0, 3)

  return (
    <div className="learning-chat bg-[var(--color-surface)]" id="learning-chat">
      {/* ── Header ── */}
      <div className="learning-chat-header border-b border-[var(--color-line)] bg-[var(--color-surface)] py-2 pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:py-2.5 sm:pl-[max(1rem,env(safe-area-inset-left,0px))] sm:pr-[max(1rem,env(safe-area-inset-right,0px))]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          <span className="hide-on-mobile shrink-0">
            <KitAvatar size={20} state={isLoading ? 'thinking' : 'idle'} />
          </span>
          {onOpenTopics && (
            <button
              type="button"
              onClick={onOpenTopics}
              data-testid="mobile-chat-topics-btn"
              aria-label={activeTopicLabel ? `Topics: ${activeTopicLabel}` : 'Open study topics'}
              className="inline-flex min-h-[36px] max-w-[116px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-2.5 text-[12px] font-medium text-[var(--color-ink)] transition-colors hover:bg-[var(--color-surface-hover)] active:scale-[0.98]"
            >
              <ListChecks size={13} className="shrink-0 text-[var(--color-brand)]" />
              <span className="truncate">{activeTopicLabel || 'Topics'}</span>
            </button>
          )}
          <SessionPicker
            sessions={sessions}
            currentId={currentId}
            onSelect={switchSession}
            onCreate={() => createSession()}
            onRename={renameSession}
            onDelete={deleteSession}
          />
          <PersonaPicker
            personas={activePersonas}
            activeId={personaId}
            onSelect={handleSelectPersona}
          />
          {messages.length > 0 && (
            <span className="hide-on-mobile shrink-0 rounded-full border border-[var(--color-line)] bg-[var(--color-surface-low)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--color-ink-faint)] tabular-nums">
              {messages.length} msg
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {capabilities.calculator !== false && (
            <button
              type="button"
              className="btn btn-ghost btn-icon h-9 w-9 sm:h-8 sm:w-8"
              onClick={() => useAppStore.getState().setCalcModalOpen(true)}
              title="BotE Calculator (⌘E)"
              aria-label="Open BotE Calculator"
              id="chat-calc-btn"
            >
              <Calculator size={15} />
            </button>
          )}

          {messages.length > 0 && (
            <div className="relative" ref={actionsMenuRef}>
              <button
                type="button"
                className="btn btn-ghost btn-icon h-9 w-9 sm:h-8 sm:w-8"
                onClick={() => setShowActionsMenu((p) => !p)}
                title="More Actions"
                aria-label="More Actions"
              >
                <MoreHorizontal size={16} />
              </button>
              {showActionsMenu && (
                <div className="animate-popover-enter absolute top-[calc(100%+4px)] right-0 z-50 flex min-w-[184px] flex-col overflow-hidden rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-card)] p-1 shadow-[var(--shadow-float)]">
                  <button
                    type="button"
                    className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] text-[var(--color-ink)] transition-colors hover:bg-[var(--color-surface-hover)] disabled:opacity-50"
                    onClick={() => {
                      setShowActionsMenu(false)
                      void handleGenerateConceptMap()
                    }}
                    disabled={generatingMap}
                  >
                    <MapIcon size={14} className="text-[var(--color-ink-muted)]" />
                    {generatingMap ? 'Generating Map...' : 'Generate Map'}
                  </button>
                  <button
                    type="button"
                    className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] text-[var(--color-ink)] transition-colors hover:bg-[var(--color-surface-hover)] disabled:opacity-50"
                    onClick={() => {
                      setShowActionsMenu(false)
                      void handleGenerateSessionFlashcards()
                    }}
                    disabled={isGeneratingCards}
                  >
                    <Layers size={14} className="text-[var(--color-ink-muted)]" />
                    {isGeneratingCards ? 'Generating Cards...' : 'Generate Flashcards'}
                  </button>
                </div>
              )}
            </div>
          )}

          {aiMessages.length > 0 && (
            <button
              type="button"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--color-accent-fill)] px-3 text-[12.5px] font-semibold text-[var(--color-accent-ink)] transition-opacity hover:bg-[var(--color-accent-fill-hover)] disabled:cursor-not-allowed disabled:opacity-45 sm:h-8"
              onClick={() =>
                onCommitClick?.(
                  messages,
                  currentSession?.pillarId && currentSession?.topicId
                    ? {
                        pillarId: currentSession.pillarId,
                        topicId: currentSession.topicId,
                        topicName: currentSession.topicName || '',
                        kitSlug: effectiveKitSlug ?? null,
                      }
                    : null,
                )
              }
              disabled={!currentSession?.pillarId}
              title={
                currentSession?.pillarId
                  ? `Commit session to ${currentSession.topicName} guide`
                  : 'Start a session from the Study Plan to enable commit'
              }
              aria-label="Commit to Guide"
              id="commit-to-guide-btn"
            >
              <GitCommit size={13} />
              <span className="hide-on-mobile">Commit to Guide</span>
            </button>
          )}

          {onToggleNotebook && (
            <button
              type="button"
              aria-pressed={Boolean(notebookOpen)}
              data-testid="chat-notebook-toggle"
              onClick={onToggleNotebook}
              className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium transition-colors active:scale-[0.98] sm:h-8 ${
                notebookOpen
                  ? 'border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] text-[var(--color-ink)]'
                  : 'border-transparent text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-ink)]'
              }`}
            >
              <BookOpen size={14} />
              <span>Notebook</span>
            </button>
          )}
        </div>
      </div>

      {/* ── Selection Flashcard Popup ── */}
      {popupState && (
        <div
          id="flashcard-popup"
          onPointerDown={markPopupInteracting}
          onTouchStart={markPopupInteracting}
          onMouseDown={(e) => {
            markPopupInteracting()
            e.preventDefault()
          }}
          onMouseUp={(e) => e.stopPropagation()}
          className="flashcard-modal-ignore fixed z-50 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] p-1.5 shadow-[var(--shadow-float)]"
          style={{ top: popupState.top, left: popupState.left }}
        >
          <button
            type="button"
            className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--color-accent-fill)] px-3 text-[12px] font-semibold whitespace-nowrap text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-fill-hover)] disabled:opacity-50 sm:min-h-0 sm:h-8"
            onClick={() => {
              void handleGenerateAdHocFlashcard()
            }}
            disabled={isGeneratingCards}
          >
            <Layers size={13} />
            {isGeneratingCards ? 'Generating...' : 'Make Flashcard'}
          </button>
        </div>
      )}

      <FlashcardReviewModal
        open={showReviewModal}
        onClose={() => setShowReviewModal(false)}
        cards={generatedCards}
        topicName={activeTopic?.topic?.name || currentSession?.topicName || undefined}
        pillarId={activeTopic?.pillar?.id || currentSession?.pillarId || undefined}
        topicId={activeTopic?.topic?.id || currentSession?.topicId || undefined}
      />

      {/* ── Messages ── */}
      <div
        className="learning-chat-messages px-4 py-6 sm:px-8"
        id="learning-chat-messages"
        ref={messagesContainerRef}
      >
        {messages.length === 0 && (
          <div className="learning-chat-empty mx-auto flex w-full max-w-2xl flex-col justify-center py-8">
            <div className="mb-5 flex items-center gap-3.5">
              <KitAvatar size={28} state="idle" />
              <div>
                <h2 className="font-serif text-[23px] leading-snug font-normal text-[var(--color-ink)]">
                  {apiKeyConfigured ? 'What are we working through?' : 'Configure API Key First'}
                </h2>
                <p className="mt-0.5 text-[13.5px] text-[var(--color-ink-muted)]">
                  {apiKeyConfigured
                    ? resolvedTopicName
                      ? `Focused session on ${resolvedTopicName}.`
                      : 'Ask a question, test an idea, or synthesize Guide notes.'
                    : 'Add your API key in Settings to study with Kit.'}
                </p>
              </div>
            </div>

            {apiKeyConfigured && (
              <div className="learning-starter-prompts flex flex-wrap gap-2">
                {loadingStarters
                  ? Array.from({ length: 3 }).map((_, i) => (
                      <div
                        key={i}
                        className="h-9 w-56 animate-pulse rounded-full border border-[var(--color-line)] bg-[var(--color-surface-low)]"
                      />
                    ))
                  : visibleStarters.map((p, i) => (
                      <button
                        key={i}
                        type="button"
                        className="learning-starter-btn cursor-pointer rounded-full border border-[var(--color-line-strong)] bg-[var(--color-surface-card)] px-3.5 py-2 text-left text-[13px] text-[var(--color-ink-muted)] transition-[transform,color,border-color] duration-120 hover:border-[var(--color-ink-faint)] hover:text-[var(--color-ink)] active:scale-[0.98]"
                        onClick={() => {
                          void handleSend(p)
                        }}
                      >
                        {p}
                      </button>
                    ))}
              </div>
            )}
          </div>
        )}

        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
          {messages.map((msg, i) => {
            const isLast = i === messages.length - 1
            if (msg.role === 'user') {
              return (
                <div
                  key={i}
                  className="learning-message user ml-auto flex max-w-[85%] flex-col items-end !border-0 !bg-transparent !p-0"
                  data-role="user"
                >
                  <div className="rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-surface-elevated)] px-4 py-3 text-[15px] leading-relaxed text-[var(--color-ink)]">
                    <div className="learning-message-text">
                      <MdContent text={msg.content} />
                    </div>
                  </div>
                  {!isLoading && (
                    <div className="mt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleRetry(i)}
                        className="inline-flex cursor-pointer items-center rounded p-1 text-[var(--color-ink-faint)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-ink)]"
                        title="Retry this prompt"
                        aria-label="Retry this prompt"
                      >
                        <RotateCcw size={12} />
                      </button>
                    </div>
                  )}
                </div>
              )
            }

            const streamingThis = isLoading && isLast
            return (
              <div
                key={i}
                className="learning-message ai flex w-full items-start gap-3.5 !border-0 !bg-transparent !p-0"
                data-role="ai"
              >
                <div className="mt-0.5 shrink-0">
                  <KitAvatar size={24} state={streamingThis ? 'thinking' : 'idle'} />
                </div>
                <div className="learning-message-body min-w-0 flex-1 !border-0 !bg-transparent !p-0">
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--color-ink-faint)]">
                    <span className="font-semibold text-[var(--color-ink)]">Kit</span>
                    {msg.persona?.name && (
                      <>
                        <span>·</span>
                        <span>{msg.persona.name}</span>
                      </>
                    )}
                    {msg.model && (
                      <span className="rounded bg-[var(--color-surface-low)] px-1.5 py-0.5 font-mono text-[10.5px]">
                        {msg.model}
                      </span>
                    )}
                  </div>

                  {streamingThis && activeTool && (
                    <div
                      data-testid="learning-chat-tool-status"
                      className="mb-2 inline-flex items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-surface-low)] px-2.5 py-1 text-[11.5px] text-[var(--color-ink-muted)]"
                    >
                      <Loader2 size={12} className="animate-spin text-[var(--color-brand)]" />
                      <span>{activeTool}</span>
                    </div>
                  )}

                  {streamingThis && !msg.content ? (
                    <div className="flex flex-col gap-2 py-1">
                      <Skeleton style={{ width: '88%', height: 15 }} />
                      <Skeleton style={{ width: '94%', height: 15 }} />
                      <Skeleton style={{ width: '72%', height: 15 }} />
                    </div>
                  ) : (
                    <div className="learning-message-text text-[15.5px] leading-[1.72] text-[var(--color-ink)]">
                      <MdContent text={msg.content} />
                    </div>
                  )}

                  {msg.citations && msg.citations.length > 0 && (
                    <div
                      data-testid="learning-chat-citations"
                      className="mt-2.5 flex flex-wrap gap-1.5 border-t border-[var(--color-line)] pt-2"
                    >
                      {msg.citations.map((cit) => (
                        <a
                          key={cit.url}
                          href={cit.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--color-line-strong)] bg-[var(--color-surface-low)] px-2 py-0.5 text-[11.5px] text-[var(--color-ink-muted)] transition-colors hover:text-[var(--color-ink)]"
                        >
                          <ExternalLink size={11} className="shrink-0" />
                          <span className="truncate">{cit.title || cit.url}</span>
                        </a>
                      ))}
                    </div>
                  )}

                  {msg.content && (
                    <div className="mt-1.5 flex justify-end">
                      <CopyButton text={msg.content} />
                    </div>
                  )}
                </div>
              </div>
            )
          })}

          {isLoading && (messages.length === 0 || messages[messages.length - 1]?.role !== 'ai') && (
            <div
              className="learning-message ai flex w-full items-start gap-3.5 !border-0 !bg-transparent !p-0"
              data-role="ai"
            >
              <div className="mt-0.5 shrink-0">
                <KitAvatar size={24} state="thinking" />
              </div>
              <div className="learning-message-body min-w-0 flex-1">
                <div className="flex flex-col gap-2 py-1">
                  <Skeleton style={{ width: '88%', height: 15 }} />
                  <Skeleton style={{ width: '94%', height: 15 }} />
                  <Skeleton style={{ width: '72%', height: 15 }} />
                </div>
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-[var(--color-err)]/30 bg-[var(--color-diff-del-bg)] px-4 py-2.5 text-[12.5px] text-[var(--color-err)]"
            >
              {errorMsg}
            </div>
          )}
        </div>
        <div ref={messagesEndRef} />
      </div>

      {/* ── Spacious Inviting Composer ── */}
      <div className="learning-chat-input-area relative border-t border-[var(--color-line)] bg-[var(--color-surface)] py-3 pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] sm:pl-[max(2rem,env(safe-area-inset-left,0px))] sm:pr-[max(2rem,env(safe-area-inset-right,0px))]">
        <div className="mx-auto w-full max-w-3xl">
          <InvitingComposer
            value={input}
            onChange={setInput}
            onSubmit={() => {
              void handleSend()
            }}
            placeholder="Ask Kit a question, test an idea, or request an example..."
            textareaId="learning-chat-input"
            textareaRef={inputRef}
            textareaClassName="learning-chat-input"
            sendButtonClassName="chat-send-btn"
            submitLabel="Ask Kit"
            streaming={isLoading}
            onStop={handleStop}
            quotedHighlight={quotedSnippet}
            quoteTestId="learning-chat-quote"
            onClearQuote={clearQuote}
          />

          <div className="mt-1.5 text-center text-[11px] text-[var(--color-ink-faint)]">
            Enter to send · Shift+Enter for new line
          </div>
        </div>
      </div>
    </div>
  )
}
