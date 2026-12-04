import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { MessageSquare, Save, Layout, Download, Calculator, ShieldCheck } from 'lucide-react'
import Toolbox from '../components/builder/Toolbox'
import Canvas from '../components/builder/Canvas'
import BoardList, { type BoardTabItem } from '../components/builder/BoardList'
import TemplateGallery, { type CanvasTemplateItem } from '../components/builder/TemplateGallery'
import ArchitectureAuditModal from '../components/builder/ArchitectureAuditModal'
import ChatPanel from '../components/shared/ChatPanel'
import useAppStore from '../stores/appStore'
import { useActiveKit, useKitRoutePrefix } from '../stores/useKitStore'
import useIsMobile from '../hooks/useIsMobile'
import '@xyflow/react/dist/style.css'
import '../components/graph/graph-flow.css'
import { boardsApi } from '../utils/api'
import { auditArchitecture, type AuditReport } from '../utils/architectureLinter'
import {
  toFlowNodes,
  toFlowEdges,
  toBoardData,
  categoryColor,
  DEFAULT_CONCEPT_PROTOCOLS,
  readStoreEdges,
  readStoreNodes,
  writeStoreGraph,
  type PersistedBoardData,
} from '../components/builder/boardModel'

// Auto-save debounce interval (ms)
const AUTO_SAVE_DELAY = 3000

interface ServerBoardDetail {
  id: string
  name: string
  data?: Partial<PersistedBoardData>
}

export default function BuilderPage() {
  const toggleChat = useAppStore((s) => s.toggleChat)
  const setCalcModalOpen = useAppStore((s) => s.setCalcModalOpen)
  const pendingCanvasExports = useAppStore((s) => s.pendingCanvasExports)
  const consumeCanvasExports = useAppStore((s) => s.consumeCanvasExports)
  const [searchParams] = useSearchParams()
  const requestedBoardId = searchParams.get('board')
  const nodes = useAppStore((s) => readStoreNodes(s))
  const edges = useAppStore((s) => readStoreEdges(s))
  const addToast = useAppStore((s) => s.addToast)
  const { kit, kitSlug, skeleton, capabilities } = useActiveKit()
  const prefix = useKitRoutePrefix()

  const canvasMode: 'concept' | 'architecture' =
    capabilities?.canvas === 'concept' ? 'concept' : 'architecture'
  const isConceptMode = canvasMode === 'concept'

  const protocolOptions = useMemo(() => {
    const configured = skeleton?.canvasConfig?.protocols || []
    if (configured.length > 0) return configured
    return isConceptMode ? DEFAULT_CONCEPT_PROTOCOLS : []
  }, [skeleton, isConceptMode])

  const [activeEdgeLabel, setActiveEdgeLabel] = useState('')
  useEffect(() => {
    setActiveEdgeLabel(isConceptMode ? (protocolOptions[0] || 'implies') : '')
  }, [isConceptMode, protocolOptions])

  const [boards, setBoards] = useState<BoardTabItem[]>([])
  const [activeBoard, setActiveBoard] = useState<string | null>(null)
  const [showTemplates, setShowTemplates] = useState(false)
  const [showAuditModal, setShowAuditModal] = useState(false)
  const [boardSettledSeq, setBoardSettledSeq] = useState(0)
  const auditReport = useMemo<AuditReport>(
    () => auditArchitecture(nodes, edges, { mode: canvasMode }),
    [nodes, edges, canvasMode]
  )
  const isMobile = useIsMobile()
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastSavedData = useRef<string | null>(null)
  const boardOwnerKitRef = useRef<string | null | undefined>(undefined)
  const boardSettledKitRef = useRef<string | null | undefined>(undefined)
  const currentKitSlugRef = useRef<string | null>(kitSlug ?? null)
  currentKitSlugRef.current = kitSlug ?? null
  const localDraftsRef = useRef<Map<string, PersistedBoardData>>(new Map())

  // Track which board IDs are local-only (not yet saved to DB)
  const [unsavedIds, setUnsavedIds] = useState<Set<string>>(() => new Set())

  // Latest active board snapshot for synchronous auto-save flush on switch/unmount
  const flushContextRef = useRef<{
    boardId: string | null
    boardName: string | undefined
    kitSlug: string | null
    isUnsaved: boolean
  }>({
    boardId: null,
    boardName: undefined,
    kitSlug: kitSlug ?? null,
    isUnsaved: true,
  })
  flushContextRef.current = {
    boardId: activeBoard,
    boardName: boards.find((b) => b.id === activeBoard)?.name,
    kitSlug: kitSlug ?? null,
    isUnsaved: activeBoard ? unsavedIds.has(activeBoard) : true,
  }

  const flushPendingSave = useCallback(() => {
    if (autoSaveTimer.current) {
      clearTimeout(autoSaveTimer.current)
      autoSaveTimer.current = null
    }
    const { boardId, boardName, kitSlug: flushKitSlug, isUnsaved } = flushContextRef.current
    if (!boardId || !boardName || isUnsaved) return
    if (boardOwnerKitRef.current !== flushKitSlug) return
    const state = useAppStore.getState()
    const boardData = toBoardData(readStoreNodes(state), readStoreEdges(state))
    const serialized = JSON.stringify(boardData)
    if (serialized === lastSavedData.current) return
    lastSavedData.current = serialized
    boardsApi.update(boardId, { name: boardName, data: boardData }, flushKitSlug).catch(() => {})
  }, [])

  // Prevent the board-load effect from clearing canvas when we just dropped a node
  const skipNextLoad = useRef(false)

  // Flush pending saved-board edits if navigating away from /builder before debounce fires
  useEffect(() => () => flushPendingSave(), [flushPendingSave])

  // ─── Initial Load (and reload when active Kit changes) ───
  useEffect(() => {
    let cancelled = false
    const targetKitSlug = kitSlug ?? null

    flushPendingSave()
    boardOwnerKitRef.current = undefined
    boardSettledKitRef.current = undefined
    localDraftsRef.current.clear()
    skipNextLoad.current = false
    lastSavedData.current = null
    setActiveBoard(null)
    setBoards([])
    setUnsavedIds(new Set())
    setShowTemplates(false)
    setShowAuditModal(false)
    writeStoreGraph({ nodes: [], edges: [] })

    // No saved boards, or the list request failed: start a default local board
    const startLocalBoard = () => {
      const newBoard: BoardTabItem = {
        id: `local-${Date.now()}`,
        name: isConceptMode ? 'Untitled Concept Map' : 'Untitled Board',
      }
      boardOwnerKitRef.current = targetKitSlug
      skipNextLoad.current = true
      setBoards([newBoard])
      setActiveBoard(newBoard.id)
      setUnsavedIds(new Set([newBoard.id]))
    }

    boardsApi.list<BoardTabItem>(targetKitSlug).then((rawList) => {
      if (cancelled) return
      const list = Array.isArray(rawList) ? rawList : []
      if (list.length > 0) {
        boardOwnerKitRef.current = targetKitSlug
        setBoards(list)
        // Deep link support: /builder?board=<id> (e.g. from the Knowledge Graph)
        const match = requestedBoardId ? list.find((b) => b.id === requestedBoardId) : undefined
        setActiveBoard((match ?? list[0]).id)
      } else {
        startLocalBoard()
      }
    }).catch(() => {
      if (!cancelled) startLocalBoard()
    })

    return () => { cancelled = true }
    // Reload boards if the active Kit or route prefix changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit?.id, kitSlug, prefix])

  // ─── Load board data when activeBoard changes ───
  useEffect(() => {
    if (!activeBoard) return
    const requestKitSlug = kitSlug ?? null
    const markSettled = () => {
      boardSettledKitRef.current = requestKitSlug
      setBoardSettledSeq((n) => n + 1)
    }

    // Skip if flagged (e.g., after a save promotion or duplicate that shouldn't trigger reload)
    if (skipNextLoad.current) {
      skipNextLoad.current = false
      markSettled()
      return
    }

    // Local (unsaved) boards live in localDraftsRef until saved
    if (unsavedIds.has(activeBoard)) {
      const draft = localDraftsRef.current.get(activeBoard)
      writeStoreGraph({
        nodes: draft ? toFlowNodes(draft.nodes) : [],
        edges: draft ? toFlowEdges(draft.edges, draft.nodes) : [],
      })
      lastSavedData.current = null
      markSettled()
      return
    }

    let cancelled = false
    // Load from server (persisted board shape → React Flow shape)
    boardsApi.get<ServerBoardDetail | null>(activeBoard, requestKitSlug).then((board) => {
      if (cancelled) return
      if (board && board.data) {
        const boardNodes = board.data.nodes || []
        const boardEdges = board.data.edges || []
        writeStoreGraph({
          nodes: toFlowNodes(boardNodes),
          edges: toFlowEdges(boardEdges, boardNodes),
        })
        lastSavedData.current = JSON.stringify({ nodes: boardNodes, edges: boardEdges })
      } else {
        writeStoreGraph({ nodes: [], edges: [] })
        lastSavedData.current = null
      }
      markSettled()
    }).catch(() => {
      if (cancelled) return
      writeStoreGraph({ nodes: [], edges: [] })
      lastSavedData.current = null
      markSettled()
    })

    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBoard])

  // ─── Consume queued calculator/canvas exports once board load settles ───
  useEffect(() => {
    const currentKit = kitSlug ?? null
    if (boardSettledKitRef.current !== currentKit) return
    if (!activeBoard || pendingCanvasExports.length === 0) return

    const queued = consumeCanvasExports(currentKit)
    if (queued.length === 0) return

    const state = useAppStore.getState()
    const existingNodes = readStoreNodes(state)
    const existingIds = new Set(existingNodes.map((n) => n.id))
    const toAppend = queued
      .filter((n) => !existingIds.has(n.id))
      .map((n, idx) => ({
        ...n,
        type: 'component' as const,
        position: n.position ?? { x: 260, y: 140 + ((existingNodes.length + idx) % 6) * 60 },
      })) as typeof existingNodes

    if (toAppend.length > 0) {
      const nextNodes = [...existingNodes, ...toAppend]
      writeStoreGraph({ nodes: nextNodes })
      if (unsavedIds.has(activeBoard)) {
        localDraftsRef.current.set(activeBoard, toBoardData(nextNodes, readStoreEdges(state)))
      }
    }
  }, [pendingCanvasExports, boardSettledSeq, activeBoard, kitSlug, unsavedIds, consumeCanvasExports])

  // Keep current local unsaved board draft synced while user edits it
  useEffect(() => {
    if (!activeBoard || !unsavedIds.has(activeBoard)) return
    if (boardSettledKitRef.current !== (kitSlug ?? null)) return
    localDraftsRef.current.set(activeBoard, toBoardData(nodes, edges))
  }, [nodes, edges, activeBoard, unsavedIds, kitSlug])

  // ─── Auto-save: debounced save when nodes or edges change ───
  // Compare and persist in the board shape, so selection/drag churn in
  // the React Flow state never triggers a save on its own.
  useEffect(() => {
    const saveKitSlug = kitSlug ?? null
    // Skip local (unsaved) boards or stale board state while switching Kits
    if (!activeBoard || unsavedIds.has(activeBoard)) return
    if (boardOwnerKitRef.current !== saveKitSlug) return

    const boardData = toBoardData(nodes, edges)
    const currentData = JSON.stringify(boardData)
    if (currentData === lastSavedData.current) return

    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current)

    const currentBoard = boards.find((b) => b.id === activeBoard)
    if (!currentBoard) return
    const saveBoardId = activeBoard
    const saveBoardName = currentBoard.name

    autoSaveTimer.current = setTimeout(async () => {
      autoSaveTimer.current = null
      try {
        await boardsApi.update(
          saveBoardId,
          { name: saveBoardName, data: boardData },
          saveKitSlug,
        )
        if (currentKitSlugRef.current === saveKitSlug) {
          lastSavedData.current = currentData
        }
      } catch {
        // Silent fail for auto-save
      }
    }, AUTO_SAVE_DELAY)

    return () => {
      if (autoSaveTimer.current) {
        clearTimeout(autoSaveTimer.current)
        autoSaveTimer.current = null
      }
    }
  }, [nodes, edges, activeBoard, boards, unsavedIds, kitSlug])

  // ─── Board Management Handlers ───

  const snapshotOrFlushActiveBoard = useCallback(() => {
    if (!activeBoard) return
    if (unsavedIds.has(activeBoard)) {
      const state = useAppStore.getState()
      localDraftsRef.current.set(activeBoard, toBoardData(readStoreNodes(state), readStoreEdges(state)))
    } else {
      flushPendingSave()
    }
  }, [activeBoard, unsavedIds, flushPendingSave])

  const handleSelectBoard = useCallback((id: string) => {
    if (id === activeBoard) return
    snapshotOrFlushActiveBoard()
    boardSettledKitRef.current = undefined
    setActiveBoard(id)
  }, [activeBoard, snapshotOrFlushActiveBoard])

  // React to ?board=<id> deep link changes while already mounted
  useEffect(() => {
    if (!requestedBoardId || boards.length === 0) return
    if (requestedBoardId === activeBoard) return
    if (boards.some((b) => b.id === requestedBoardId)) {
      handleSelectBoard(requestedBoardId)
    }
  }, [requestedBoardId, boards, activeBoard, handleSelectBoard])

  const handleNewBoard = useCallback(() => {
    snapshotOrFlushActiveBoard()
    const newId = `local-${Date.now()}`
    const newBoard: BoardTabItem = { id: newId, name: `Board ${boards.length + 1}` }
    localDraftsRef.current.set(newId, { nodes: [], edges: [] })
    boardSettledKitRef.current = undefined
    setBoards((prev) => [...prev, newBoard])
    setUnsavedIds((prev) => new Set([...prev, newId]))
    setActiveBoard(newId)
  }, [boards.length, snapshotOrFlushActiveBoard])

  const ensureSavedBoard = useCallback(async ({ silent = false }: { silent?: boolean } = {}): Promise<string | null> => {
    if (!activeBoard) return null
    const currentBoard = boards.find((b) => b.id === activeBoard)
    if (!currentBoard) return null

    const saveKitSlug = kitSlug ?? null
    const targetBoardId = activeBoard
    const name = currentBoard.name
    const data = toBoardData(nodes, edges)
    const isLocal = unsavedIds.has(targetBoardId)

    if (isLocal) {
      const saved = (await boardsApi.create({ name, data }, saveKitSlug)) as BoardTabItem
      if (currentKitSlugRef.current !== saveKitSlug) {
        return saved.id
      }
      localDraftsRef.current.delete(targetBoardId)
      setBoards((prev) =>
        prev.map((b) => (b.id === targetBoardId ? { ...b, id: saved.id, name: saved.name } : b))
      )
      setUnsavedIds((prev) => {
        const next = new Set(prev)
        next.delete(targetBoardId)
        return next
      })
      skipNextLoad.current = true
      setActiveBoard(saved.id)
      lastSavedData.current = JSON.stringify(data)
      if (!silent) addToast({ type: 'success', message: 'Board created and saved' })
      return saved.id
    }

    await boardsApi.update(targetBoardId, { name, data }, saveKitSlug)
    if (currentKitSlugRef.current === saveKitSlug) {
      lastSavedData.current = JSON.stringify(data)
      if (!silent) addToast({ type: 'success', message: 'Board saved' })
    }
    return targetBoardId
  }, [activeBoard, boards, nodes, edges, unsavedIds, addToast, kitSlug])

  const handleSaveBoard = useCallback(async () => {
    try {
      await ensureSavedBoard({ silent: false })
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error && err.message ? err.message : 'Failed to save board',
      })
    }
  }, [ensureSavedBoard, addToast])

  const handleRenameBoard = useCallback(async (id: string, newName: string) => {
    // Update local state immediately
    setBoards((prev) => prev.map((b) => (b.id === id ? { ...b, name: newName } : b)))

    // If saved, also update on server
    if (!unsavedIds.has(id)) {
      try {
        await boardsApi.rename(id, newName)
      } catch {
        addToast({ type: 'error', message: 'Failed to rename board' })
      }
    }
  }, [unsavedIds, addToast])

  const handleDeleteBoard = useCallback(async (id: string) => {
    // Don't delete the last board
    if (boards.length <= 1) {
      addToast({ type: 'warning', message: 'Cannot delete the last board' })
      return
    }

    // If saved, delete from server
    if (!unsavedIds.has(id)) {
      try {
        await boardsApi.delete(id)
      } catch {
        addToast({ type: 'error', message: 'Failed to delete board' })
        return
      }
    }

    // Remove from local state
    localDraftsRef.current.delete(id)
    setBoards((prev) => prev.filter((b) => b.id !== id))
    setUnsavedIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })

    // If deleting the active board, switch to another
    if (id === activeBoard) {
      const remaining = boards.filter((b) => b.id !== id)
      if (remaining[0]) {
        boardSettledKitRef.current = undefined
        setActiveBoard(remaining[0].id)
      }
    }

    addToast({ type: 'success', message: 'Board deleted' })
  }, [boards, activeBoard, unsavedIds, addToast])

  const handleDuplicateBoard = useCallback(async (id: string) => {
    const source = boards.find((b) => b.id === id)
    if (!source) return

    snapshotOrFlushActiveBoard()
    const requestKitSlug = kitSlug ?? null
    let sourceData: PersistedBoardData

    if (id === activeBoard) {
      const state = useAppStore.getState()
      sourceData = toBoardData(readStoreNodes(state), readStoreEdges(state))
    } else if (unsavedIds.has(id)) {
      sourceData = localDraftsRef.current.get(id) ?? { nodes: [], edges: [] }
    } else {
      try {
        const board = await boardsApi.get<ServerBoardDetail | null>(id, requestKitSlug)
        if (currentKitSlugRef.current !== requestKitSlug) return
        sourceData = {
          nodes: board?.data?.nodes || [],
          edges: board?.data?.edges || [],
        }
      } catch {
        addToast({ type: 'error', message: 'Failed to duplicate board' })
        return
      }
    }

    const clonedData: PersistedBoardData = {
      nodes: sourceData.nodes.map((n) => ({ ...n })),
      edges: sourceData.edges.map((e) => ({ ...e })),
    }
    const newId = `local-${Date.now()}`
    const newBoard: BoardTabItem = { id: newId, name: `${source.name} (copy)` }

    localDraftsRef.current.set(newId, clonedData)
    skipNextLoad.current = true
    lastSavedData.current = null
    setBoards((prev) => {
      const idx = prev.findIndex((b) => b.id === id)
      const next = [...prev]
      next.splice(idx + 1, 0, newBoard)
      return next
    })
    setUnsavedIds((prev) => new Set([...prev, newId]))
    writeStoreGraph({
      nodes: toFlowNodes(clonedData.nodes),
      edges: toFlowEdges(clonedData.edges, clonedData.nodes),
    })
    setActiveBoard(newId)

    addToast({ type: 'success', message: `Duplicated "${source.name}"` })
  }, [boards, activeBoard, unsavedIds, kitSlug, snapshotOrFlushActiveBoard, addToast])

  const handleReorderBoards = useCallback(async (reorderedBoards: BoardTabItem[]) => {
    setBoards(reorderedBoards)

    // Only persist order for saved boards
    const savedIds = reorderedBoards
      .filter((b) => !unsavedIds.has(b.id))
      .map((b) => b.id)

    if (savedIds.length > 0) {
      try {
        await boardsApi.reorder(savedIds)
      } catch {
        // Silent fail for reorder
      }
    }
  }, [unsavedIds])

  // ─── Canvas Handlers ───

  // Load template onto canvas (templates ship in the persisted board shape)
  const handleLoadTemplate = (template: CanvasTemplateItem) => {
    const ts = Date.now()
    const idMap: Record<string, string> = {}
    const newNodes = template.nodes.map((n) => {
      const newId = `${n.id}-${ts}`
      idMap[n.id] = newId
      return { ...n, id: newId }
    })
    const newEdges = template.edges.map((e) => ({
      ...e,
      id: `${e.id}-${ts}`,
      from: idMap[e.from] || e.from,
      to: idMap[e.to] || e.to,
    }))
    writeStoreGraph({
      nodes: toFlowNodes(newNodes),
      edges: toFlowEdges(newEdges, newNodes),
    })
    setShowTemplates(false)
    addToast({ type: 'success', message: `Loaded "${template.name}" template` })
  }

  // Export board as PNG image (fits all nodes/edges, draws edge arrows/labels & category colors)
  const handleExportImage = useCallback(() => {
    const canvasEl = document.getElementById('builder-canvas')
    if (!canvasEl) return

    try {
      const { nodes: boardNodes, edges: boardEdges } = toBoardData(nodes, edges)
      const canvas2d = document.createElement('canvas')
      const nodeW = 160
      const nodeH = 52
      const pad = 48

      let minX = 0
      let minY = 0
      let exportW = 640
      let exportH = 400
      if (boardNodes.length > 0) {
        minX = Math.min(...boardNodes.map((n) => n.x || 0))
        minY = Math.min(...boardNodes.map((n) => n.y || 0))
        const maxX = Math.max(...boardNodes.map((n) => (n.x || 0) + nodeW))
        const maxY = Math.max(...boardNodes.map((n) => (n.y || 0) + nodeH))
        exportW = Math.max(480, maxX - minX + pad * 2)
        exportH = Math.max(320, maxY - minY + pad * 2)
      } else {
        const rect = canvasEl.getBoundingClientRect()
        if (rect.width > 0) exportW = rect.width
        if (rect.height > 0) exportH = rect.height
      }
      const offsetX = boardNodes.length > 0 ? pad - minX : 0
      const offsetY = boardNodes.length > 0 ? pad - minY : 0

      const scale = 2
      canvas2d.width = exportW * scale
      canvas2d.height = exportH * scale
      const ctx = canvas2d.getContext('2d')
      if (!ctx) return

      const rootStyle = typeof getComputedStyle === 'function'
        ? getComputedStyle(document.documentElement)
        : null
      const token = (name: string, fallback: string) =>
        rootStyle?.getPropertyValue(name).trim() || fallback
      const isDark = document.documentElement.getAttribute('data-theme') !== 'light'
      const bgSurface = token('--color-surface', isDark ? '#191816' : '#f5f2ea')
      const cardFill = token('--color-surface-container', isDark ? '#22211e' : '#fcfaf5')
      const cardBorder = token('--color-outline-variant', isDark ? '#38352f' : '#cfc8b9')
      const inkPrimary = token('--color-on-surface', isDark ? '#ebe7e0' : '#1e1c19')
      const edgeStroke = token('--color-outline', isDark ? '#857f74' : '#6e685e')
      const inkLabel = token('--color-on-surface-variant', isDark ? '#b5afa4' : '#4f4a42')

      const drawRoundedRect = (x: number, y: number, w: number, h: number, r: number | number[]) => {
        ctx.beginPath()
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(x, y, w, h, r)
        } else {
          ctx.rect(x, y, w, h)
        }
      }

      ctx.fillStyle = bgSurface
      ctx.fillRect(0, 0, canvas2d.width, canvas2d.height)

      // Draw dot grid
      ctx.fillStyle = isDark ? 'rgba(235,231,224,0.09)' : 'rgba(30,28,25,0.12)'
      for (let x = 0; x < canvas2d.width; x += 24 * scale) {
        for (let y = 0; y < canvas2d.height; y += 24 * scale) {
          ctx.beginPath()
          ctx.arc(x, y, 1 * scale, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      ctx.scale(scale, scale)

      // Draw edges before nodes so cards layer cleanly on top
      boardEdges.forEach((edge) => {
        const fromNode = boardNodes.find((n) => n.id === edge.from)
        const toNode = boardNodes.find((n) => n.id === edge.to)
        if (!fromNode || !toNode) return

        const fx = (fromNode.x || 0) + offsetX
        const fy = (fromNode.y || 0) + offsetY
        const tx = (toNode.x || 0) + offsetX
        const ty = (toNode.y || 0) + offsetY
        const dx = tx - fx
        const dy = ty - fy

        let fromX = fx + nodeW / 2
        let fromY = fy + nodeH
        let toX = tx + nodeW / 2
        let toY = ty
        let cp1X = fromX
        let cp1Y = (fromY + toY) / 2
        let cp2X = toX
        let cp2Y = (fromY + toY) / 2

        if (Math.abs(dx) >= Math.abs(dy)) {
          fromX = dx >= 0 ? fx + nodeW : fx
          fromY = fy + nodeH / 2
          toX = dx >= 0 ? tx : tx + nodeW
          toY = ty + nodeH / 2
          cp1X = (fromX + toX) / 2
          cp1Y = fromY
          cp2X = (fromX + toX) / 2
          cp2Y = toY
        } else if (dy < 0) {
          fromY = fy
          toY = ty + nodeH
          cp1Y = (fromY + toY) / 2
          cp2Y = (fromY + toY) / 2
        }

        ctx.strokeStyle = edgeStroke
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(fromX, fromY)
        ctx.bezierCurveTo(cp1X, cp1Y, cp2X, cp2Y, toX, toY)
        ctx.stroke()

        // Arrowhead at target
        const angle = Math.atan2(toY - cp2Y, toX - cp2X)
        const arrowLen = 7
        ctx.fillStyle = edgeStroke
        ctx.beginPath()
        ctx.moveTo(toX, toY)
        ctx.lineTo(toX - arrowLen * Math.cos(angle - Math.PI / 6), toY - arrowLen * Math.sin(angle - Math.PI / 6))
        ctx.lineTo(toX - arrowLen * Math.cos(angle + Math.PI / 6), toY - arrowLen * Math.sin(angle + Math.PI / 6))
        ctx.closePath()
        ctx.fill()

        if (edge.label) {
          const midX = (fromX + 3 * cp1X + 3 * cp2X + toX) / 8
          const midY = (fromY + 3 * cp1Y + 3 * cp2Y + toY) / 8
          ctx.font = '10px Inter, sans-serif'
          const measured = typeof ctx.measureText === 'function' ? ctx.measureText(edge.label).width : edge.label.length * 6
          const pillW = measured + 12
          const pillH = 18
          ctx.fillStyle = cardFill
          ctx.strokeStyle = cardBorder
          ctx.lineWidth = 1
          drawRoundedRect(midX - pillW / 2, midY - pillH / 2, pillW, pillH, 4)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = inkLabel
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(edge.label, midX, midY)
          ctx.textAlign = 'left'
        }
      })

      boardNodes.forEach((node) => {
        const x = (node.x || 0) + offsetX
        const y = (node.y || 0) + offsetY

        ctx.fillStyle = cardFill
        ctx.strokeStyle = cardBorder
        ctx.lineWidth = 1.5
        drawRoundedRect(x, y, nodeW, nodeH, 8)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = categoryColor(node.category, node.color)
        drawRoundedRect(x, y, 4, nodeH, [4, 0, 0, 4])
        ctx.fill()

        ctx.fillStyle = inkPrimary
        ctx.font = '12px Inter, sans-serif'
        ctx.textBaseline = 'middle'
        ctx.fillText(node.name || 'Node', x + 14, y + nodeH / 2, nodeW - 22)
      })

      canvas2d.toBlob((blob) => {
        if (!blob) return
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `${boards.find((b) => b.id === activeBoard)?.name || 'board'}.png`
        a.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        addToast({ type: 'success', message: 'Board exported as image' })
      })
    } catch {
      addToast({ type: 'error', message: 'Failed to export board' })
    }
  }, [nodes, edges, boards, activeBoard, addToast])

  return (
    <div className="builder-layout" id="builder-page">
      {/* Left: Component toolbox */}
      <Toolbox />

      {/* Center: Canvas area */}
      <div className="builder-canvas-area">
        {/* Board tabs */}
        <BoardList
          boards={boards}
          activeId={activeBoard}
          unsavedIds={unsavedIds}
          onSelect={handleSelectBoard}
          onNew={handleNewBoard}
          onRename={handleRenameBoard}
          onDelete={handleDeleteBoard}
          onDuplicate={handleDuplicateBoard}
          onReorder={handleReorderBoards}
        />

        {/* Toolbar */}
        <div className="builder-toolbar">
          <div className="builder-toolbar-group builder-toolbar-hint">
            <span>
              Drag to connect anchors · Click an edge to remove it · <kbd>⌫</kbd> deletes selection
            </span>
          </div>

          <div className="builder-toolbar-group">
            {protocolOptions.length > 0 && (
              <select
                className="builder-protocol-select"
                aria-label={isConceptMode ? 'Linking phrase' : 'Edge protocol'}
                value={activeEdgeLabel}
                onChange={(e) => setActiveEdgeLabel(e.target.value)}
                title={isConceptMode ? 'Default linking phrase for new propositions' : 'Default protocol label for new edges'}
              >
                <option value="">
                  {isConceptMode ? 'No linking phrase' : 'Protocol (optional)'}
                </option>
                {protocolOptions.map((proto) => (
                  <option key={proto} value={proto}>
                    {proto}
                  </option>
                ))}
              </select>
            )}
            <button
              className="btn btn-ghost btn-sm relative"
              onClick={() => setShowAuditModal(true)}
              title={isConceptMode ? 'Audit Concept Map & Run AI Critique' : 'Audit Architecture (Linter & AI Critique)'}
              id="builder-audit-btn"
            >
              <ShieldCheck size={14} />
              Audit
              {auditReport.stats.criticalCount > 0 && (
                <span className="builder-audit-badge">
                  {auditReport.stats.criticalCount}
                </span>
              )}
            </button>
            {capabilities?.calculator !== false && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setCalcModalOpen(true)}
                title="BotE Calculator (⌘E)"
                id="builder-calc-btn"
              >
                <Calculator size={14} />
                Estimate
              </button>
            )}
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setShowTemplates((prev) => !prev)}
              title="Load Template"
              id="template-btn"
            >
              <Layout size={14} />
              Templates
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={handleExportImage}
              title="Export as Image"
              id="export-image-btn"
            >
              <Download size={14} />
              Export
            </button>
            <button className="btn btn-secondary btn-sm" id="save-board-btn" onClick={handleSaveBoard}>
              <Save size={14} />
              Save
            </button>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => toggleChat('builder')}
              id="builder-chat-btn"
            >
              <MessageSquare size={14} />
              {isConceptMode ? 'Verify Map' : 'Verify Design'}
            </button>
          </div>
        </div>

        {/* Canvas */}
        <div style={{ position: 'relative', flex: 1 }}>
          <Canvas defaultEdgeLabel={activeEdgeLabel} isConceptMode={isConceptMode} />
          {showTemplates && (
            <TemplateGallery
              onSelect={handleLoadTemplate}
              onClose={() => setShowTemplates(false)}
            />
          )}
          <ArchitectureAuditModal
            open={showAuditModal}
            onClose={() => setShowAuditModal(false)}
            audit={auditReport}
            mode={canvasMode}
            boardId={activeBoard}
            onEnsureSavedBoard={() => ensureSavedBoard({ silent: true })}
            boardData={toBoardData(nodes, edges)}
          />
        </div>
      </div>

      {/* Right: AI Chat panel */}
      {!isMobile && (
        <ChatPanel
          page="builder"
          title={isConceptMode ? 'Verify Concept Map' : 'Verify Architecture'}
          placeholder={
            isConceptMode
              ? 'Describe your concept map or ask to stress-test propositions...'
              : 'Describe your system for AI review...'
          }
        />
      )}
    </div>
  )
}
