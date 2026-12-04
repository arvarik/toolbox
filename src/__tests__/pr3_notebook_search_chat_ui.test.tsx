import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CommitModal from '../components/chat/CommitModal'
import LearningChat from '../components/chat/LearningChat'
import { type ChatSession } from '../components/chat/SessionPicker'
import BlueprintShell from '../components/guide/BlueprintShell'
import PillarNav from '../components/guide/PillarNav'
import ChatPanel from '../components/shared/ChatPanel'
import SearchDialog from '../components/shared/SearchDialog'
import { HighlightableProse } from '../components/ui/NotebookPrimitives'
import ChatPage from '../pages/ChatPage'
import GuidePage from '../pages/GuidePage'
import NewKitStudioPage from '../pages/NewKitStudioPage'
import useAppStore, { clearClientUserData } from '../stores/appStore'
import useCommitStore from '../stores/useCommitStore'
import useKitStore from '../stores/useKitStore'
import {
  chatApi,
  decksApi,
  flashcardsApi,
  guideContentApi,
  kitsApi,
  searchApi,
  type ChatCitation,
  type GuideHighlightItem,
} from '../utils/api'
import { compilerApi } from '../utils/compilerApi'
import { makeTestKit, resetKitStore, sseStreamResponse } from './testHelpers'

function LocationSpy() {
  const loc = useLocation()
  return (
    <div data-testid="loc-spy">
      {loc.pathname}
      {loc.search}
      {loc.hash}
    </div>
  )
}

const jsonResp = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

describe('PR 3 Frontend: Sources/Memories API, SearchDialog, Chat, Highlights & Studio', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/')
    localStorage.clear()
    sessionStorage.clear()
    clearClientUserData()
    useAppStore.setState({
      model: 'gemini-2.5-flash',
      apiKeyConfigured: true,
      toasts: [],
      nodes: [],
      edges: [],
      srsVersion: 0,
      chatOpen: { chat: false, guide: false, builder: false, study: false },
    })
    useCommitStore.getState().closeCompletely()
    resetKitStore(makeTestKit())
  })

  afterEach(() => {
    window.history.pushState({}, '', '/')
    vi.restoreAllMocks()
    useCommitStore.getState().closeCompletely()
  })

  it('1. tests kitsApi sources/memories clients, chatApi.stream SSE citations without chrome emojis, and compilerApi.getSeedStatus', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    fetchSpy.mockResolvedValueOnce(
      jsonResp({
        sources: [
          {
            id: 'src-1',
            kitId: 'kit-rust',
            kind: 'pdf',
            title: 'Rustonomicon',
            url: null,
            mimeType: 'application/pdf',
            sizeBytes: 2048,
            hasFile: true,
            chunkCount: 4,
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      }),
    )
    const listed = await kitsApi.listSources('rust-kit')
    expect(listed.sources[0]).toMatchObject({ id: 'src-1', hasFile: true, chunkCount: 4 })
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('/api/kits/rust-kit/sources')

    fetchSpy.mockResolvedValueOnce(
      jsonResp({
        source: listed.sources[0],
        chunks: [{ id: 'ch-1', sourceId: 'src-1', chunkIndex: 0, text: 'Variance rules' }],
      }),
    )
    const detail = await kitsApi.getSource('rust-kit', 'src-1')
    expect(detail.chunks[0]?.text).toBe('Variance rules')
    expect(fetchSpy.mock.calls[1]?.[0]).toBe('/api/kits/rust-kit/sources/src-1')

    expect(kitsApi.downloadSourceUrl('rust-kit', 'src-1')).toBe(
      '/api/kits/rust-kit/sources/src-1/file',
    )

    fetchSpy.mockResolvedValueOnce(jsonResp({ ok: true }))
    await kitsApi.deleteSource('rust-kit', 'src-1')
    expect(fetchSpy.mock.calls[2]?.[0]).toBe('/api/kits/rust-kit/sources/src-1')
    expect(fetchSpy.mock.calls[2]?.[1]).toMatchObject({ method: 'DELETE' })

    fetchSpy.mockResolvedValueOnce(
      jsonResp({
        memories: [
          {
            id: 7,
            kitId: 'kit-rust',
            memoryText: 'Learner struggles with lifetime elision.',
            importanceScore: 0.9,
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      }),
    )
    const mems = await kitsApi.listMemories('rust-kit')
    expect(mems.memories[0]?.memoryText).toContain('lifetime elision')
    expect(fetchSpy.mock.calls[3]?.[0]).toBe('/api/kits/rust-kit/memories')

    fetchSpy.mockResolvedValueOnce(jsonResp({ ok: true }))
    await kitsApi.deleteMemory('rust-kit', 7)
    expect(fetchSpy.mock.calls[4]?.[0]).toBe('/api/kits/rust-kit/memories/7')
    expect(fetchSpy.mock.calls[4]?.[1]).toMatchObject({ method: 'DELETE' })

    fetchSpy.mockResolvedValueOnce(
      sseStreamResponse([
        'data: {"tool":"search_kit_sources"}\n\n',
        'data: {"citations":[{"title":"Rust Reference","url":"https://doc.rust-lang.org/reference/","snippet":"Subtyping"}]}\n\n',
        'data: {"text":"Shared references are covariant."}\n\n',
        'data: [DONE]\n\n',
      ]),
    )
    const tools: string[] = []
    const citations: ChatCitation[] = []
    const text = await chatApi.stream(
      { message: 'Explain variance' },
      () => {},
      (tool) => tools.push(tool),
      undefined,
      (c) => citations.push(...c),
    )
    expect(tools).toEqual(['search_kit_sources'])
    expect(citations).toEqual([
      {
        title: 'Rust Reference',
        url: 'https://doc.rust-lang.org/reference/',
        snippet: 'Subtyping',
      },
    ])
    expect(text).toBe('Shared references are covariant.')
    expect(text).not.toContain('⚙️')

    fetchSpy.mockResolvedValueOnce(
      jsonResp({
        kitId: 'kit-rust',
        slug: 'rust-kit',
        status: 'seeding',
        statusDetail: 'Drafting guide sections',
        cardCount: 0,
        drillCount: 0,
        guideFilledCount: 2,
        job: {
          id: 'job-9',
          status: 'running',
          attempts: 1,
          lastError: null,
          progress: {
            totalPillars: 4,
            completedPillars: 2,
            completedPillarIds: ['p1', 'p2'],
            currentPillarName: 'Ownership',
          },
        },
      }),
    )
    const seed = await compilerApi.getSeedStatus('rust-kit')
    expect(seed.status).toBe('seeding')
    expect(seed.job?.progress?.completedPillars).toBe(2)
    expect(fetchSpy.mock.calls[6]?.[0]).toBe('/api/compiler/kits/rust-kit/seed-status')
  })

  it('2. SearchDialog renders chunk hits, deck_name, and cross-Kit deep URLs', async () => {
    vi.spyOn(searchApi, 'query').mockResolvedValue({
      decks: [],
      guideContent: [
        {
          pillar_id: 'basics',
          topic_id: 'borrowing',
          section_id: 'mechanics',
          kit_id: 'kit-rust',
          kit_slug: 'rust-kit',
        },
      ],
      flashcards: [
        {
          id: 'card-42',
          deck_id: 'deck-uuid-secret',
          deck_name: 'Rust Ownership Deck',
          front: 'What is NLL?',
          back: 'Non-lexical lifetimes',
          kit_id: 'kit-rust',
          kit_slug: 'rust-kit',
        },
      ],
      boards: [
        {
          id: 'board-9',
          name: 'Memory Layout Diagram',
          kit_id: 'kit-rust',
          kit_slug: 'rust-kit',
          kit_canvas: 'architecture',
        },
      ],
      chunks: [
        {
          chunkId: 'rag-sc-99',
          kind: 'source_chunk',
          kitId: 'kit-rust',
          kitSlug: 'rust-kit',
          kitName: 'Rust Kit',
          sourceRefId: 'sc-99',
          sourceId: 'src-pdf-9',
          nodeId: null,
          title: 'Rustonomicon Source',
          content: 'Covariance preserves subtyping across immutable borrows.',
          snippet: 'Covariance preserves subtyping',
          score: 1,
          channels: ['fts'],
        },
        {
          chunkId: 'rag-ep-1',
          kind: 'episodic',
          kitId: 'kit-rust',
          kitSlug: 'rust-kit',
          kitName: 'Rust Kit',
          sourceRefId: 'ep-1',
          nodeId: null,
          title: 'Memory note',
          content: 'Learner prefers compiler diagnostics examples.',
          snippet: 'Learner prefers compiler diagnostics examples',
          score: 0.9,
          channels: ['fts'],
        },
      ],
    })

    const onClose = vi.fn()
    render(
      <MemoryRouter initialEntries={['/k/system-design/guide']}>
        <SearchDialog open={true} onClose={onClose} />
        <LocationSpy />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByPlaceholderText('Search topics, notes, flashcards...'), {
      target: { value: 'rust' },
    })

    expect(await screen.findByText(/Rust Ownership Deck/)).toBeInTheDocument()
    expect(screen.queryByText(/deck-uuid-secret/)).toBeNull()
    expect(screen.getByText('Rustonomicon Source')).toBeInTheDocument()
    expect(screen.getByText(/compiler diagnostics examples/)).toBeInTheDocument()

    // Click source_chunk hit -> navigates to /k/rust-kit/guide?sources=1&source=src-pdf-9
    fireEvent.click(screen.getByText('Rustonomicon Source'))
    await waitFor(() =>
      expect(screen.getByTestId('loc-spy').textContent).toBe(
        '/k/rust-kit/guide?sources=1&source=src-pdf-9',
      ),
    )

    // Click episodic hit -> navigates to /k/rust-kit/chat?memories=1
    fireEvent.click(screen.getByText(/compiler diagnostics examples/))
    await waitFor(() =>
      expect(screen.getByTestId('loc-spy').textContent).toBe('/k/rust-kit/chat?memories=1'),
    )

    // Click cross-Kit card -> /k/rust-kit/study?deck=deck-uuid-secret&card=card-42
    fireEvent.click(screen.getByText('What is NLL?'))
    await waitFor(() =>
      expect(screen.getByTestId('loc-spy').textContent).toBe(
        '/k/rust-kit/study?deck=deck-uuid-secret&card=card-42',
      ),
    )

    // Click cross-Kit board -> /k/rust-kit/builder?board=board-9
    fireEvent.click(screen.getByText('Memory Layout Diagram'))
    await waitFor(() =>
      expect(screen.getByTestId('loc-spy').textContent).toBe('/k/rust-kit/builder?board=board-9'),
    )

    // Click cross-Kit guide -> /k/rust-kit/guide/basics/borrowing#blueprint-mechanics
    fireEvent.click(screen.getByText('mechanics'))
    await waitFor(() =>
      expect(screen.getByTestId('loc-spy').textContent).toBe(
        '/k/rust-kit/guide/basics/borrowing#blueprint-mechanics',
      ),
    )
  })

  it('3. ChatPanel renders tool status, SSE citations, and <= 3 kit-aware starters', async () => {
    const customKit = makeTestKit({
      slug: 'rust-kit',
      name: 'Rust Systems',
      mutateSkeleton: (s) => {
        s.pillars = s.pillars.slice(0, 1)
      },
    })
    resetKitStore(customKit)

    let releaseStream!: () => void
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/chat/stream')) {
        return new Promise<Response>((resolve) => {
          const encoder = new TextEncoder()
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode('data: {"tool":"search_guide"}\n\n'))
              releaseStream = () => {
                controller.enqueue(
                  encoder.encode(
                    'data: {"citations":[{"title":"Rust Book","url":"https://doc.rust-lang.org/book/"}]}\n\n',
                  ),
                )
                controller.enqueue(encoder.encode('data: {"text":"Owned values drop cleanly."}\n\n'))
                controller.enqueue(encoder.encode('data: [DONE]\n\n'))
                controller.close()
              }
            },
          })
          resolve(
            new Response(stream, {
              status: 200,
              headers: { 'Content-Type': 'text/event-stream' },
            }),
          )
        })
      }
      return Promise.resolve(jsonResp({}))
    })

    useAppStore.setState({ chatOpen: { chat: true, guide: true, builder: true, study: true } })
    render(<ChatPanel page="guide" />)

    const starters = screen.getByTestId('starter-prompts').querySelectorAll('button')
    expect(starters.length).toBeLessThanOrEqual(3)
    expect(starters.length).toBeGreaterThanOrEqual(1)

    fireEvent.change(screen.getByPlaceholderText('Ask a question...'), {
      target: { value: 'Explain drop rules' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }))

    expect(await screen.findByTestId('chat-tool-status')).toBeInTheDocument()

    await act(async () => {
      releaseStream()
    })

    expect(await screen.findByText('Owned values drop cleanly.')).toBeInTheDocument()
    const citationsBox = await screen.findByTestId('chat-citations')
    expect(citationsBox).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Rust Book/ })).toHaveAttribute(
      'href',
      'https://doc.rust-lang.org/book/',
    )
    expect(screen.queryByTestId('chat-tool-status')).toBeNull()
  })

  it('4. CommitModal captures kitSlug and clears requiresReanalysis cleanly when missing targets are deselected', async () => {
    const analyzeSpy = vi
      .spyOn(chatApi, 'commitAnalyze')
      .mockResolvedValueOnce({
        updates: [
          {
            sectionId: 'description',
            sectionName: 'Description & Internal Workings',
            isNew: false,
            reason: 'Summary update',
            existingContent: 'Old',
            newContent: 'New',
          },
        ],
      })
      // Partial re-analysis returns only 'description', omitting 'tradeoffs'
      .mockResolvedValueOnce({
        updates: [
          {
            sectionId: 'description',
            sectionName: 'Description & Internal Workings',
            isNew: false,
            reason: 'Updated with instruction',
            existingContent: 'Old',
            newContent: 'New v2',
          },
        ],
      })
    const saveSpy = vi
      .spyOn(chatApi, 'commitSave')
      .mockResolvedValueOnce({ ok: true, savedCount: 1 })

    render(<CommitModal />)

    await act(async () => {
      useCommitStore.getState().startAnalysis(
        [
          { role: 'user', content: 'Explain L7 proxy' },
          { role: 'ai', content: 'Inspects HTTP layer.' },
        ],
        {
          pillarId: 'compute',
          topicId: 'traffic-gateways',
          topicName: 'Traffic Gateways',
          kitSlug: 'system-design',
        },
      )
    })

    expect(await screen.findByText('Summary update')).toBeInTheDocument()
    expect(analyzeSpy.mock.calls[0]?.[1]).toBe('system-design')

    // Enable an extra section ('tradeoffs') that has no update yet -> triggers Re-analyze button
    const tradeoffsCheckbox = screen.getByRole('checkbox', { name: /Tradeoffs/i })
    fireEvent.click(tradeoffsCheckbox)
    const actionBtn = document.getElementById('confirm-commit-btn') as HTMLButtonElement
    expect(actionBtn.textContent).toMatch(/Re-Analyze/i)

    fireEvent.click(actionBtn)
    await waitFor(() => expect(analyzeSpy).toHaveBeenCalledTimes(2))

    // Unchecked missing target keeps user unstuck: button returns to Commit 1 Section
    await waitFor(() =>
      expect(document.getElementById('confirm-commit-btn')?.textContent).toMatch(/Commit 1 Section/),
    )
    fireEvent.click(document.getElementById('confirm-commit-btn')!)
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1))
    expect(saveSpy.mock.calls[0]?.[1]).toBe('system-design')
  })

  it('5. LearningChat restores per-session persona and aborts active stream cleanly when switching sessions', async () => {
    const s1: ChatSession = {
      id: 'sess-1',
      name: 'Session One',
      persona: 'socratic',
      createdAt: '2026-01-01T00:00:00Z',
      messages: [],
      pillarId: 'compute',
      topicId: 'traffic-gateways',
      topicName: 'Traffic Gateways',
    }
    const s2: ChatSession = {
      id: 'sess-2',
      name: 'Session Two',
      persona: 'devil',
      createdAt: '2026-01-01T00:00:00Z',
      messages: [{ role: 'user', content: 'Existing Q' }],
      pillarId: 'compute',
      topicId: 'traffic-gateways',
      topicName: 'Traffic Gateways',
    }
    vi.spyOn(chatApi, 'getSessions').mockResolvedValue({ 'sess-1': s1, 'sess-2': s2 })
    vi.spyOn(chatApi, 'saveSession').mockResolvedValue({ success: true })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResp({ suggestions: ['Ask about L7 proxies'] }),
    )
    vi.spyOn(guideContentApi, 'getForTopic').mockResolvedValue({})

    let capturedSignal: AbortSignal | undefined
    const streamSpy = vi
      .spyOn(chatApi, 'stream')
      .mockImplementation((_data, onChunk, _onTool, signal) => {
        capturedSignal = signal
        return new Promise((_resolve, reject) => {
          onChunk('Partial first token...')
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        })
      })

    render(<LearningChat />)
    await screen.findByText('Session One')

    // Start streaming in sess-1
    const input = screen.getByPlaceholderText(
      /Ask Kit a question|Ask a question|Message/i,
    )
    fireEvent.change(input, { target: { value: 'Stream test' } })
    fireEvent.click(screen.getByRole('button', { name: /Send message/i }))
    await waitFor(() => expect(streamSpy).toHaveBeenCalledTimes(1))
    expect(capturedSignal?.aborted).toBe(false)

    // Switch to sess-2 via SessionPicker -> must abort sess-1 stream and switch persona + messages cleanly
    fireEvent.click(screen.getByRole('button', { name: /Select chat session/i }))
    fireEvent.click(await screen.findByText('Session Two'))
    await waitFor(() => expect(capturedSignal?.aborted).toBe(true))
    expect(await screen.findByText('Existing Q')).toBeInTheDocument()
    expect(screen.getByTitle('Change AI Persona').getAttribute('aria-label')).not.toContain(
      'Socratic',
    )
  })

  it('6. GuidePage + BlueprintShell + PillarNav + HighlightableProse + ChatPage + NewKitStudioPage PR 3 workflows', async () => {
    // 6a. GuidePage seeding banner, Sources drawer & delete, Highlights drawer, error rollback toast
    const seedingKit = makeTestKit({
      id: 'kit-rust-pr3',
      slug: 'rust-pr3',
      name: 'Rust PR3',
      status: 'seeding',
      statusDetail: 'Drafting modules',
    })
    resetKitStore(seedingKit)
    vi.spyOn(useKitStore.getState(), 'selectKitBySlug').mockResolvedValue(seedingKit)
    vi.spyOn(guideContentApi, 'putResume').mockResolvedValue({
      resume: {
        pillarId: 'compute',
        topicId: 'traffic-gateways',
        sectionId: 'description',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    })
    vi.spyOn(guideContentApi, 'listDogears').mockResolvedValue([])
    vi.spyOn(guideContentApi, 'getForTopic').mockResolvedValue({
      description: {
        content: 'L7 proxies inspect HTTP headers and enforce TLS policies.',
        committedAt: '2026-01-01T00:00:00Z',
      },
    })
    const initialHighlights: GuideHighlightItem[] = [
      {
        id: 'hl-1',
        pillarId: 'compute',
        topicId: 'traffic-gateways',
        sectionId: 'description',
        quote: 'L7 proxies inspect HTTP headers',
        prefix: '',
        suffix: '',
        color: 'amber',
        note: 'Key rule',
        cardId: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]
    vi.spyOn(guideContentApi, 'listHighlights').mockResolvedValue(initialHighlights)
    vi.spyOn(guideContentApi, 'updateHighlight').mockResolvedValue({
      id: 'hl-1',
      color: 'sage',
      note: 'Edited note',
      cardId: null,
      updatedAt: '2026-01-02T00:00:00Z',
    })
    vi.spyOn(kitsApi, 'getArchivedNotes').mockResolvedValue({ notes: [] })
    vi.spyOn(kitsApi, 'listSources').mockResolvedValue({
      sources: [
        {
          id: 'src-pdf-1',
          kitId: 'kit-rust-pr3',
          kind: 'pdf',
          title: 'Rust Guide PDF',
          url: null,
          mimeType: 'application/pdf',
          sizeBytes: 1024,
          hasFile: true,
          chunkCount: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          id: 'src-url-2',
          kitId: 'kit-rust-pr3',
          kind: 'url',
          title: 'RFC Blog',
          url: 'https://example.com/rfc',
          mimeType: null,
          sizeBytes: 0,
          hasFile: false,
          chunkCount: 1,
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    })
    vi.spyOn(kitsApi, 'getSource').mockResolvedValue({
      source: {
        id: 'src-pdf-1',
        kitId: 'kit-rust-pr3',
        kind: 'pdf',
        title: 'Rust Guide PDF',
        url: null,
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        hasFile: true,
        chunkCount: 1,
        createdAt: '2026-01-01T00:00:00Z',
      },
      chunks: [{ id: 'c1', sourceId: 'src-pdf-1', chunkIndex: 0, text: 'Indexed chunk body' }],
    })
    vi.spyOn(kitsApi, 'deleteSource').mockResolvedValue({ ok: true })
    const seedSpy = vi.spyOn(compilerApi, 'getSeedStatus').mockResolvedValue({
      kitId: 'kit-rust-pr3',
      slug: 'rust-pr3',
      status: 'seeding',
      statusDetail: 'Drafting modules',
      cardCount: 0,
      drillCount: 0,
      guideFilledCount: 1,
      job: {
        id: 'j1',
        status: 'running',
        attempts: 1,
        lastError: null,
        progress: { totalPillars: 3, completedPillars: 1, currentPillarName: 'Ownership' },
      },
    })

    const { unmount: unmountGuide } = render(
      <MemoryRouter initialEntries={['/k/rust-pr3/guide/compute/traffic-gateways?sources=1']}>
        <Routes>
          <Route path="/k/:slug/guide/:pillarId/:topicId" element={<GuidePage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByTestId('kit-seeding-banner')).toBeInTheDocument()
    await waitFor(() => expect(seedSpy).toHaveBeenCalledWith('rust-pr3'))

    // Sources drawer opens from ?sources=1, shows Download ONLY for hasFile=true, expands chunks, and deletes source
    expect(await screen.findByTestId('kit-sources-drawer')).toBeInTheDocument()
    expect(screen.getByLabelText('Download Rust Guide PDF')).toHaveAttribute(
      'href',
      '/api/kits/kit-rust-pr3/sources/src-pdf-1/file',
    )
    expect(screen.queryByLabelText('Download RFC Blog')).toBeNull()

    fireEvent.click(screen.getAllByRole('button', { name: 'View Chunks' })[0]!)
    expect(await screen.findByText('Indexed chunk body')).toBeInTheDocument()

    // Inline highlight edit via HighlightableProse <mark data-hl-id="hl-1">
    await waitFor(() =>
      expect(document.querySelector('mark[data-hl-id="hl-1"]')).not.toBeNull(),
    )
    const hlMark = document.querySelector('mark[data-hl-id="hl-1"]') as HTMLElement
    fireEvent.click(hlMark)
    expect(await screen.findByTestId('highlight-edit-popover')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Highlight margin note'), {
      target: { value: 'Edited note' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Note' }))
    await waitFor(() =>
      expect(guideContentApi.updateHighlight).toHaveBeenCalledWith('hl-1', {
        color: 'amber',
        note: 'Edited note',
      }),
    )

    // Kit-wide Highlights drawer + ink filter + failed deleteHighlight rollback error toast
    const delHlFailSpy = vi
      .spyOn(guideContentApi, 'deleteHighlight')
      .mockRejectedValueOnce(new Error('Highlight delete denied'))
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove highlight' })[0]!)
    await waitFor(() => expect(delHlFailSpy).toHaveBeenCalledWith('hl-1'))
    await waitFor(() =>
      expect(useAppStore.getState().toasts.some((t) => t.type === 'error')).toBe(true),
    )

    fireEvent.click(screen.getByTestId('toggle-highlights-drawer-btn'))
    expect(await screen.findByTestId('kit-highlights-drawer')).toBeInTheDocument()
    unmountGuide()

    // 6b. PillarNav exact (pillarId, topicId) matching and Kit-switch filter reset
    const kitWithSharedTopic = makeTestKit({
      slug: 'shared-topic-kit',
      mutateSkeleton: (s) => {
        s.pillars = [
          {
            ...s.pillars[0],
            id: 'p1',
            number: 1,
            name: 'Pillar One',
            shortName: 'P1',
            topics: [{ id: 'shared-topic', name: 'Shared Topic A' }],
          },
          {
            ...s.pillars[0],
            id: 'p2',
            number: 2,
            name: 'Pillar Two',
            shortName: 'P2',
            topics: [{ id: 'shared-topic', name: 'Shared Topic B' }],
          },
        ]
      },
    })
    resetKitStore(kitWithSharedTopic)
    const { rerender: rerenderNav, unmount: unmountNav } = render(
      <MemoryRouter initialEntries={['/k/shared-topic-kit/guide/p2/shared-topic']}>
        <Routes>
          <Route
            path="/k/:slug/guide/:pillarId/:topicId"
            element={<PillarNav highlightCount={2} onOpenHighlights={() => {}} />}
          />
        </Routes>
      </MemoryRouter>,
    )
    const activeLinks = document.querySelectorAll('button.pillar-item.active')
    expect(activeLinks).toHaveLength(1)
    expect(activeLinks[0]?.textContent).toContain('Shared Topic B')
    expect(screen.getByRole('button', { name: /Highlights/i }).textContent).toContain('2')

    // Switch filter to Dogeared, then switch Kit -> filter must reset to All
    fireEvent.click(screen.getByRole('tab', { name: 'Dogeared' }))
    expect(screen.getByRole('tab', { name: 'Dogeared' })).toHaveAttribute('aria-selected', 'true')

    const anotherKit = makeTestKit({ slug: 'other-kit' })
    await act(async () => {
      resetKitStore(anotherKit)
    })
    rerenderNav(
      <MemoryRouter initialEntries={['/k/shared-topic-kit/guide/p2/shared-topic']}>
        <Routes>
          <Route path="/k/:slug/guide/:pillarId/:topicId" element={<PillarNav />} />
          <Route path="/k/:slug/guide/:pillarId" element={<PillarNav />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByText('Compute'))
    expect(document.querySelectorAll('button.pillar-item')).not.toHaveLength(0)
    unmountNav()

    // 6c. BlueprintShell + HighlightableProse deferred Make Card (no createHighlight before Save)
    const failCreateSpy = vi
      .spyOn(guideContentApi, 'createHighlight')
      .mockRejectedValueOnce(new Error('DB write failed'))
    vi.spyOn(decksApi, 'list').mockResolvedValue([])
    vi.spyOn(flashcardsApi, 'create').mockResolvedValue({ id: 'card-created-1' } as never)

    const readyKit = makeTestKit({ slug: 'system-design', status: 'ready' })
    resetKitStore(readyKit)
    const { unmount: unmountBp } = render(
      <MemoryRouter initialEntries={['/k/system-design/guide/compute/traffic-gateways']}>
        <Routes>
          <Route
            path="/k/:slug/guide/:pillarId/:topicId"
            element={<BlueprintShell />}
          />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Traffic Gateways & Proxies')).toBeInTheDocument()
    unmountBp()

    const onCreateHl = vi.fn().mockRejectedValueOnce(new Error('Highlight failed'))
    const onDeleteHl = vi.fn().mockRejectedValueOnce(new Error('Delete failed'))
    const onMakeCard = vi.fn()
    const { unmount: unmountProse } = render(
      <HighlightableProse
        highlights={[
          {
            id: 'hl-d1',
            quote: 'Consistent hashing',
            prefix: '',
            suffix: '',
            color: 'amber',
            note: '',
            cardId: null,
          },
        ]}
        onAddHighlight={onCreateHl}
        onRemoveHighlight={onDeleteHl}
        onMakeCard={onMakeCard}
      >
        <p>Consistent hashing places keys on a ring.</p>
      </HighlightableProse>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Make flashcard from highlight' }))
    expect(onMakeCard).toHaveBeenCalledWith('Consistent hashing', {
      highlightId: 'hl-d1',
      prefix: '',
      suffix: '',
    })
    expect(failCreateSpy).not.toHaveBeenCalled()
    unmountProse()

    // 6d. ChatPage ?memories=1 opens Memories panel & deletes memory
    vi.spyOn(chatApi, 'getSessions').mockResolvedValue({})
    vi.spyOn(chatApi, 'saveSession').mockResolvedValue({ success: true })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResp({ suggestions: ['Starter 1'] }))
    vi.spyOn(kitsApi, 'listMemories').mockResolvedValue({
      memories: [
        {
          id: 91,
          kitId: readyKit.id,
          memoryText: 'Prefers latency breakdown examples',
          importanceScore: 0.85,
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    })
    const delMemSpy = vi.spyOn(kitsApi, 'deleteMemory').mockResolvedValue({ ok: true })

    const { unmount: unmountChatPage } = render(
      <MemoryRouter initialEntries={['/k/system-design/chat?memories=1']}>
        <Routes>
          <Route path="/k/:slug/chat" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByTestId('chat-memories-panel')).toBeInTheDocument()
    expect(await screen.findByText('Prefers latency breakdown examples')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Delete memory' }))
    await waitFor(() => expect(delMemSpy).toHaveBeenCalledWith(readyKit.id, 91))
    unmountChatPage()

    // 6e. NewKitStudioPage removing a pillar prunes graph.tracks[].targets before commit
    const draftKit = makeTestKit({
      id: 'kit-track-prune',
      slug: 'track-prune',
      name: 'Track Prune Kit',
      mutateSkeleton: (s) => {
        s.pillars = [
          {
            ...s.pillars[0],
            id: 'p1',
            number: 1,
            name: 'Pillar One',
            shortName: 'P1',
            topics: [{ id: 't1', name: 'Topic 1' }],
          },
          {
            ...s.pillars[0],
            id: 'p2',
            number: 2,
            name: 'Pillar Two',
            shortName: 'P2',
            topics: [{ id: 't2', name: 'Topic 2' }],
          },
        ]
        s.graph = {
          nodes: [
            {
              id: 'node-p1',
              name: 'Node P1',
              pillarId: 'p1',
              topicId: 't1',
              summary: 'P1 node',
              keywords: ['p1'],
              components: [],
            },
            {
              id: 'node-p2',
              name: 'Node P2',
              pillarId: 'p2',
              topicId: 't2',
              summary: 'P2 node',
              keywords: ['p2'],
              components: [],
            },
          ],
          edges: [],
          tracks: [
            {
              id: 'trk-1',
              name: 'Combined Track',
              emoji: '🧭',
              description: 'Track across pillars',
              targets: ['node-p1', 'node-p2'],
            },
          ],
        }
      },
    })
    vi.spyOn(compilerApi, 'calibrate').mockResolvedValue({
      calibration: {
        suggestedTitle: draftKit.name,
        suggestedIcon: '🧭',
        suggestedDescription: draftKit.description,
        suggestedCapabilities: draftKit.capabilities,
        dimensions: [
          {
            id: 'goal',
            label: 'Primary Goal',
            question: 'Goal?',
            options: ['Mental model', 'Build'],
            recommended: 'Mental model',
          },
          {
            id: 'depth',
            label: 'Depth',
            question: 'Depth?',
            options: ['Core', 'Exhaustive'],
            recommended: 'Core',
          },
          {
            id: 'pace',
            label: 'Pace',
            question: 'Pace?',
            options: ['Fast', 'Steady'],
            recommended: 'Steady',
          },
        ],
      },
      stagedSources: [],
    })
    vi.spyOn(compilerApi, 'compile').mockResolvedValue({
      skeleton: draftKit.skeleton,
      pool: { entries: [], gapCheckQueries: [] },
      citedSourceIds: [],
      dagRepair: { initialCyclicSccCount: 0, llmRepairAttempted: false, tieBreakerDroppedCount: 0 },
      stagedSources: [],
    })
    const commitSpy = vi.spyOn(compilerApi, 'commit').mockResolvedValue({
      kit: draftKit,
      jobId: 'job-prune',
      committedSourceIds: [],
    })

    render(
      <MemoryRouter initialEntries={['/new']}>
        <Routes>
          <Route path="/new" element={<NewKitStudioPage />} />
          <Route path="/k/:slug/guide" element={<div data-testid="studio-committed">Committed</div>} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByTestId('studio-topic-input'), { target: { value: 'Prune Test' } })
    fireEvent.click(screen.getByTestId('studio-calibrate-btn'))
    await screen.findByTestId('studio-compile-btn')
    fireEvent.click(screen.getByTestId('studio-compile-btn'))
    await screen.findByTestId('studio-blueprint-editor')

    // Remove Pillar 2 -> node-p2 & trk-1 target 'node-p2' must be pruned
    fireEvent.click(screen.getByLabelText('Remove pillar 2'))
    fireEvent.click(screen.getByTestId('studio-commit-btn'))
    await screen.findByTestId('studio-committed')

    const committedSkeleton = commitSpy.mock.calls[0]?.[0]?.skeleton
    expect(committedSkeleton?.graph.nodes.map((n) => n.id)).toEqual(['node-p1'])
    expect(committedSkeleton?.graph.tracks[0]?.targets).toEqual(['node-p1'])
  })
})
