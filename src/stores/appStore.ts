/**
 * @fileoverview Global Application Store
 * Manages UI state (theme, chat overlays), API configuration (model selection, API key presence),
 * and shared workspace data (diagram nodes/edges).
 */
import { create } from 'zustand'
import { configApi } from '../utils/api'
import type { AvailableModelsResponse, ModelGroup } from '../utils/api'
import useKitStore from './useKitStore'
import useCalcStore from './useCalcStore'
import useTimerStore from './useTimerStore'

export type ThemeMode = 'dark' | 'light'
export type ToastType = 'success' | 'error' | 'info' | 'warning'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastInput {
  type?: ToastType
  message: string
  action?: ToastAction
}

export interface ToastItem extends ToastInput {
  id: string
}

export interface CanvasNode {
  id: string
  type?: string
  position?: { x: number; y: number }
  data?: {
    name?: string
    icon?: string
    category?: string
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface CanvasEdge {
  id: string
  source?: string
  target?: string
  from?: string
  to?: string
  label?: string
  data?: {
    label?: string
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface PendingCanvasExport {
  kitSlug: string | null
  node: CanvasNode
}

export interface AppStoreState {
  theme: ThemeMode
  toggleTheme: () => void

  model: string
  setModel: (model: string) => void

  sidebarCollapsed: boolean
  toggleSidebar: () => void

  chatOpen: Record<string, boolean>
  toggleChat: (page: string) => void

  apiKeyConfigured: boolean
  setApiKeysConfigured: (status: Record<string, boolean>, configured?: boolean) => void

  availableModels: ModelGroup[]
  fetchAvailableModels: () => Promise<void>
  refreshModels: () => Promise<AvailableModelsResponse>
  applyModelGroups: (groups: ModelGroup[]) => void

  toasts: ToastItem[]
  addToast: (toast: ToastInput) => void
  removeToast: (id: string) => void

  calcModalOpen: boolean
  setCalcModalOpen: (open: boolean) => void
  toggleCalcModal: () => void

  pomodoroModalOpen: boolean
  setPomodoroModalOpen: (open: boolean) => void
  togglePomodoroModal: () => void

  searchOpen: boolean
  setSearchOpen: (open: boolean) => void
  toggleSearch: () => void

  srsVersion: number
  bumpSrsVersion: () => void

  nodes: CanvasNode[]
  edges: CanvasEdge[]
  pendingCanvasExports: PendingCanvasExport[]
  queueCanvasExport: (kitSlug: string | null, node: CanvasNode) => void
  consumeCanvasExports: (kitSlug: string | null) => CanvasNode[]

  ahaMomentActive: boolean
  triggerAhaMoment: () => void

  scheduleAction: (id: string, executeFn: () => void, delay?: number) => void
  cancelAction: (id: string) => boolean

  resetWorkspaceState: () => void
}

const getInitialTheme = (): ThemeMode => {
  try {
    const saved = localStorage.getItem('toolbox_theme')
    if (saved === 'light' || saved === 'dark') return saved
  } catch { /* ignore */ }
  return 'dark'
}

const applyTheme = (theme: ThemeMode): void => {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme)
  }
  try { localStorage.setItem('toolbox_theme', theme) } catch { /* ignore */ }
}

const getInitialModel = (): string => {
  try {
    const saved = localStorage.getItem('toolbox_model')
    if (saved) return saved
  } catch { /* ignore */ }
  return 'gemini-3.5-flash'
}

const initialTheme = getInitialTheme()
applyTheme(initialTheme)

let toastCounter = 0
// Undo-able delete timers, keyed by action id. Nothing renders them, so they stay out of store state.
const pendingActions = new Map<string, ReturnType<typeof setTimeout>>()

const useAppStore = create<AppStoreState>((set, get) => ({
  theme: initialTheme,
  toggleTheme: () =>
    set((s) => {
      const next: ThemeMode = s.theme === 'dark' ? 'light' : 'dark'
      applyTheme(next)
      return { theme: next }
    }),

  model: getInitialModel(),
  setModel: (model) => {
    try { localStorage.setItem('toolbox_model', model) } catch { /* ignore */ }
    set({ model })
  },

  sidebarCollapsed: false,
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  chatOpen: {
    chat: false,
    guide: false,
    builder: false,
    study: false,
  },
  toggleChat: (page) =>
    set((s) => ({
      chatOpen: { ...s.chatOpen, [page]: !s.chatOpen[page] },
    })),

  apiKeyConfigured: false,
  setApiKeysConfigured: (status, configured) =>
    set({
      apiKeyConfigured:
        typeof configured === 'boolean'
          ? configured
          : Object.values(status).some(Boolean),
    }),

  availableModels: [],
  fetchAvailableModels: async () => {
    try {
      const data = await configApi.getAvailableModels()
      get().applyModelGroups(data.groups || [])
    } catch {
      // Silently fail — models will just show as empty
    }
  },

  refreshModels: async () => {
    const data = await configApi.refreshModels()
    get().applyModelGroups(data.groups || [])
    return data
  },

  applyModelGroups: (groups) => {
    set({ availableModels: groups })
    const allIds = groups.flatMap((g) => g.models.map((m) => m.id))
    if (allIds.length > 0 && !allIds.includes(get().model)) {
      get().setModel(allIds[0])
    }
  },

  toasts: [],
  addToast: (toast) =>
    set((s) => {
      toastCounter += 1
      return {
        toasts: [...s.toasts, { id: `${Date.now()}-${toastCounter}`, ...toast }],
      }
    }),
  removeToast: (id) =>
    set((s) => ({
      toasts: s.toasts.filter((t) => t.id !== id),
    })),

  calcModalOpen: false,
  setCalcModalOpen: (open) => set({ calcModalOpen: open }),
  toggleCalcModal: () => set((s) => ({ calcModalOpen: !s.calcModalOpen })),

  pomodoroModalOpen: false,
  setPomodoroModalOpen: (open) => set({ pomodoroModalOpen: open }),
  togglePomodoroModal: () => set((s) => ({ pomodoroModalOpen: !s.pomodoroModalOpen })),

  searchOpen: false,
  setSearchOpen: (open) => set({ searchOpen: open }),
  toggleSearch: () => set((s) => ({ searchOpen: !s.searchOpen })),

  srsVersion: 0,
  bumpSrsVersion: () => set((s) => ({ srsVersion: s.srsVersion + 1 })),

  nodes: [],
  edges: [],
  pendingCanvasExports: [],
  queueCanvasExport: (kitSlug, node) =>
    set((s) => ({
      pendingCanvasExports: [...s.pendingCanvasExports, { kitSlug, node }],
    })),
  consumeCanvasExports: (kitSlug) => {
    const all = get().pendingCanvasExports
    if (all.length === 0) return []
    const matched: CanvasNode[] = []
    const remaining: PendingCanvasExport[] = []
    for (const item of all) {
      if (item.kitSlug === kitSlug) {
        matched.push(item.node)
      } else {
        remaining.push(item)
      }
    }
    if (matched.length > 0) {
      set({ pendingCanvasExports: remaining })
    }
    return matched
  },

  ahaMomentActive: false,
  triggerAhaMoment: () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([40, 60, 100])
      }
    } catch {
      // Ignore haptic errors on unsupported devices
    }
    set({ ahaMomentActive: true })
    setTimeout(() => set({ ahaMomentActive: false }), 2000)
  },

  scheduleAction: (id, executeFn, delay = 5000) => {
    clearTimeout(pendingActions.get(id))
    pendingActions.set(id, setTimeout(() => {
      executeFn()
      pendingActions.delete(id)
    }, delay))
  },
  cancelAction: (id) => {
    clearTimeout(pendingActions.get(id))
    return pendingActions.delete(id)
  },

  resetWorkspaceState: () => {
    for (const timer of pendingActions.values()) clearTimeout(timer)
    pendingActions.clear()
    set({
      chatOpen: {
        chat: false,
        guide: false,
        builder: false,
        study: false,
      },
      nodes: [],
      edges: [],
      pendingCanvasExports: [],
      toasts: [],
      calcModalOpen: false,
      pomodoroModalOpen: false,
      searchOpen: false,
      availableModels: [],
      apiKeyConfigured: false,
    })
  },
}))

/**
 * Purges all authenticated user workspace state and user-scoped storage entries.
 * Preserves UI theme and model display preferences (`toolbox_theme`, `toolbox_model`).
 */
export function clearClientUserData(): void {
  useAppStore.getState().resetWorkspaceState()
  useKitStore.getState().resetSessionData()
  useCalcStore.getState().reset()
  useTimerStore.getState().reset()

  if (typeof window === 'undefined') return
  try {
    const exactLocalKeys = [
      'toolbox_calc_state',
      'toolbox_timer_settings',
      'toolbox_chat_history',
      'toolbox_chat_quote',
    ]
    for (const key of exactLocalKeys) {
      window.localStorage.removeItem(key)
    }
    const dynamicLocalPrefixes = [
      'toolbox_learning_sessions',
      'toolbox_learning_current',
    ]
    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
      const key = window.localStorage.key(i)
      if (key && dynamicLocalPrefixes.some((prefix) => key.startsWith(prefix))) {
        window.localStorage.removeItem(key)
      }
    }
    window.sessionStorage.removeItem('toolbox_chat_draft')
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
}

// Clear cross-Kit canvas/modal state whenever the active Kit changes.
useKitStore.subscribe((state, prevState) => {
  if (state.activeKitSlug !== prevState.activeKitSlug) {
    useAppStore.setState({
      nodes: [],
      edges: [],
      calcModalOpen: false,
      searchOpen: false,
    })
  }
})

// Clear sensitive/pending workspace state on session expiration or sign-out.
if (typeof window !== 'undefined') {
  window.addEventListener('toolbox:unauthorized', () => {
    clearClientUserData()
  })
}

export default useAppStore
