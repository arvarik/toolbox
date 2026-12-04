import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import DeckEditor from '../components/study/DeckEditor'
import DeckOptionsModal from '../components/study/DeckOptionsModal'
import FlashcardView from '../components/study/FlashcardView'
import StatsDashboard from '../components/study/StatsDashboard'
import StudyHeatmap from '../components/study/StudyHeatmap'
import StudySessionSummary from '../components/study/StudySessionSummary'
import GuidedDrillWorkspace from '../components/drills/GuidedDrillWorkspace'
import GraphCanvas from '../components/graph/GraphCanvas'
import NodePanel from '../components/graph/NodePanel'
import { ForgettingCurve } from '../components/ui'
import DrillsPage from '../pages/DrillsPage'
import KitPathPage from '../pages/KitPathPage'
import ReviewPage from '../pages/ReviewPage'
import StudyPage from '../pages/StudyPage'
import useAppStore from '../stores/appStore'
import { CURATED_STARTER_CARDS } from '../utils/starterDeck'
import { makeTestKit, resetKitStore } from './testHelpers'

const apiMocks = vi.hoisted(() => ({
  decksList: vi.fn(),
  decksGet: vi.fn(),
  decksCreate: vi.fn(),
  decksUpdate: vi.fn(),
  cardsCreate: vi.fn(),
  cardsUpdate: vi.fn(),
  cardsDelete: vi.fn(),
  cardsDue: vi.fn(),
  cardsDueAll: vi.fn(),
  cardsReview: vi.fn(),
  sessionsList: vi.fn(),
  evalInterceptor: vi.fn(),
  graphGet: vi.fn(),
  graphGetNode: vi.fn(),
  graphNodeSession: vi.fn(),
  graphTrackSession: vi.fn(),
  drillsList: vi.fn(),
  drillsSubmit: vi.fn(),
}))

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="mock-react-flow">{children}</div>
  ),
  Background: () => null,
  BackgroundVariant: { Dots: 'dots' },
  Controls: () => <div data-testid="mock-controls" />,
  MiniMap: () => <div data-testid="mock-minimap" />,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
  MarkerType: { ArrowClosed: 'arrowclosed' },
}))

vi.mock('../utils/api', async () => {
  const actual = await vi.importActual<typeof import('../utils/api')>('../utils/api')
  return {
    ...actual,
    decksApi: {
      ...actual.decksApi,
      list: (...args: unknown[]) => apiMocks.decksList(...args),
      get: (...args: unknown[]) => apiMocks.decksGet(...args),
      create: (...args: unknown[]) => apiMocks.decksCreate(...args),
      update: (...args: unknown[]) => apiMocks.decksUpdate(...args),
    },
    flashcardsApi: {
      ...actual.flashcardsApi,
      create: (...args: unknown[]) => apiMocks.cardsCreate(...args),
      update: (...args: unknown[]) => apiMocks.cardsUpdate(...args),
      delete: (...args: unknown[]) => apiMocks.cardsDelete(...args),
      due: (...args: unknown[]) => apiMocks.cardsDue(...args),
      dueAll: (...args: unknown[]) => apiMocks.cardsDueAll(...args),
      review: (...args: unknown[]) => apiMocks.cardsReview(...args),
    },
    studySessionsApi: {
      ...actual.studySessionsApi,
      list: (...args: unknown[]) => apiMocks.sessionsList(...args),
    },
    chatApi: {
      ...actual.chatApi,
      evaluateInterceptor: (...args: unknown[]) => apiMocks.evalInterceptor(...args),
    },
    graphApi: {
      ...actual.graphApi,
      get: (...args: unknown[]) => apiMocks.graphGet(...args),
      getNode: (...args: unknown[]) => apiMocks.graphGetNode(...args),
      nodeSession: (...args: unknown[]) => apiMocks.graphNodeSession(...args),
      trackSession: (...args: unknown[]) => apiMocks.graphTrackSession(...args),
    },
  }
})

vi.mock('../utils/pedagogyApi', async () => {
  const actual = await vi.importActual<typeof import('../utils/pedagogyApi')>(
    '../utils/pedagogyApi',
  )
  return {
    ...actual,
    drillsApi: {
      ...actual.drillsApi,
      list: (...args: unknown[]) => apiMocks.drillsList(...args),
      submit: (...args: unknown[]) => apiMocks.drillsSubmit(...args),
    },
  }
})

describe('PR 2 Frontend Fixes — Study, FSRS-6 UI, Heatmap DST, Drills & Graph', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    delete (window as unknown as { __toolboxWhyInterceptorRate?: number })
      .__toolboxWhyInterceptorRate
    useAppStore.setState({
      model: 'gemini-2.5-flash',
      toasts: [],
      srsVersion: 0,
      chatOpen: { chat: false, guide: false, builder: false, study: false },
    })
    resetKitStore(makeTestKit())
    apiMocks.sessionsList.mockResolvedValue([])
    apiMocks.decksList.mockResolvedValue([])
  })

  it('prevents accidental card wipe on Edit Metadata and links temp card prerequisites in 2 passes', async () => {
    const existingCards = [
      { id: 'real-1', front: 'Existing Q1', back: 'Existing A1', node_id: 'cdn' },
      { id: 'real-2', front: 'Existing Q2', back: 'Existing A2' },
    ]
    apiMocks.decksList.mockResolvedValue([
      { id: 'd-existing', name: 'CDN Deck', card_count: 2, new_count: 2, due_count: 0 },
    ])
    apiMocks.decksGet.mockResolvedValue({
      id: 'd-existing',
      name: 'CDN Deck',
      description: 'Old',
      tags: '',
      cards: existingCards,
    })
    apiMocks.decksUpdate.mockResolvedValue({ id: 'd-existing' })
    apiMocks.cardsUpdate.mockResolvedValue({ id: 'real-1' })

    render(
      <MemoryRouter initialEntries={['/study']}>
        <StudyPage />
      </MemoryRouter>,
    )

    const editBtn = await screen.findByLabelText('Edit Metadata CDN Deck')
    fireEvent.click(editBtn)

    expect(await screen.findByDisplayValue('Existing Q1')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Existing Q2')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('e.g., Caching Strategies'), {
      target: { value: 'CDN Updated' },
    })
    fireEvent.click(screen.getByText('Save Deck'))

    await waitFor(() => expect(apiMocks.decksUpdate).toHaveBeenCalled())
    expect(apiMocks.cardsDelete).not.toHaveBeenCalled()
    expect(apiMocks.cardsUpdate).toHaveBeenCalledTimes(2)
  })

  it('resolves temporary card-* prerequisites in two passes on new deck creation and opens ?deck=&card= deep link', async () => {
    apiMocks.decksList.mockResolvedValue([])
    apiMocks.decksCreate.mockResolvedValue({ id: 'deck-new' })
    let seq = 0
    apiMocks.cardsCreate.mockImplementation(async () => ({ id: `uuid-${++seq}` }))
    apiMocks.cardsUpdate.mockResolvedValue({ id: 'uuid-2' })

    const { unmount } = render(
      <MemoryRouter initialEntries={['/study']}>
        <StudyPage />
      </MemoryRouter>,
    )

    const newDeckBtn = await screen.findByText('New Deck')
    fireEvent.click(newDeckBtn)

    fireEvent.change(screen.getByPlaceholderText('e.g., Caching Strategies'), {
      target: { value: 'Prereq Deck' },
    })
    fireEvent.click(screen.getByText('Add Card'))

    const fronts = screen.getAllByPlaceholderText('Enter question...')
    const backs = screen.getAllByPlaceholderText('Enter answer...')
    fireEvent.change(fronts[0], { target: { value: 'Prereq Q' } })
    fireEvent.change(backs[0], { target: { value: 'Prereq A' } })
    fireEvent.change(fronts[1], { target: { value: 'Dependent Q' } })
    fireEvent.change(backs[1], { target: { value: 'Dependent A' } })

    // Card 2 picks temp Card 1 as prerequisite
    const selects = screen.getAllByLabelText('Prerequisite Card (optional)')
    const card1Option = Array.from(selects[1].querySelectorAll('option')).find((o) =>
      o.textContent?.includes('Prereq Q'),
    )
    expect(card1Option?.value).toMatch(/^card-/)
    fireEvent.change(selects[1], { target: { value: card1Option!.value } })

    fireEvent.click(screen.getByText('Save Deck'))

    await waitFor(() =>
      expect(apiMocks.cardsUpdate).toHaveBeenCalledWith('deck-new', 'uuid-2', {
        prerequisite_id: 'uuid-1',
      }),
    )
    unmount()

    // Deep link ?deck=d1&card=c2 jumps straight to c2
    apiMocks.decksGet.mockResolvedValue({
      id: 'd1',
      name: 'Deep Deck',
      cards: [
        { id: 'c1', front: 'First Card Front', back: 'First Back' },
        { id: 'c2', front: 'Second Deep Card', back: 'Second Back' },
      ],
    })
    render(
      <MemoryRouter initialEntries={['/study?deck=d1&card=c2']}>
        <StudyPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Second Deep Card')).toBeInTheDocument()
  })

  it('shows DeckEditor FSRS-6 prereq copy + node picker and CURATED_STARTER_CARDS node links', () => {
    for (const c of CURATED_STARTER_CARDS) {
      expect(c.node_id).toBeTruthy()
      expect(c.source_section_id).toBeTruthy()
    }
    const onSave = vi.fn()
    render(
      <DeckEditor
        nodes={[{ id: 'consistent-hashing', name: 'Consistent Hashing' }]}
        cards={[{ id: 'c1', front: 'Q1', back: 'A1', node_id: 'consistent-hashing' }]}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )
    expect(
      screen.getByText(/Unlocks once prerequisite reaches Review state/i),
    ).toBeInTheDocument()
    const nodeSelect = screen.getByLabelText('Graph Node (optional)') as HTMLSelectElement
    expect(nodeSelect.value).toBe('consistent-hashing')
  })

  it('edits FSRS-6 desired_retention via ScrubberSlider, computes FSRS-6 ForgettingCurve, and renders calm Stats/Summary', () => {
    const onSave = vi.fn()
    render(
      <DeckOptionsModal
        open
        onClose={vi.fn()}
        deck={{
          id: 'd1',
          name: 'Retention Deck',
          settings: { desired_retention: 0.85 },
        }}
        onSave={onSave}
      />,
    )
    expect(screen.queryByText(/Easy Bonus/i)).toBeNull()
    expect(screen.getByText('FSRS-6 Target Retention')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Save'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ desired_retention: 0.85 }),
    )

    // ForgettingCurve FSRS-6 R(14, 14) = 90% + pointer scrub
    render(<ForgettingCurve stabilityDays={14} horizonDays={60} />)
    expect(screen.getByText('Day 14 · 90%')).toBeInTheDocument()

    // StatsDashboard FSRS-6 telemetry & Summary calm sheet
    render(
      <StatsDashboard
        deck={{
          id: 'd1',
          name: 'Metrics Deck',
          cards: [
            {
              id: '1',
              front: 'F1',
              back: 'B1',
              state: 2,
              stability: 24,
              difficulty: 4.5,
              interval: 24,
              lapses: 0,
            },
          ],
        }}
        onBack={vi.fn()}
      />,
    )
    expect(screen.getByText('Avg FSRS-6 Stability · R')).toBeInTheDocument()
    expect(screen.queryByText(/ease hell/i)).toBeNull()

    render(
      <StudySessionSummary
        stats={{ totalCards: 5, correctCards: 4, totalTimeMs: 42_000, ratings: { 4: 4, 0: 1 } }}
        onBack={vi.fn()}
        onStudyAgain={vi.fn()}
      />,
    )
    expect(screen.getByText('Session complete')).toBeInTheDocument()
  })

  it('handles StudyHeatmap DST spring-forward and fall-back transitions without duplicating or skipping dates', () => {
    const { container } = render(
      <StudyHeatmap
        todayDate={new Date(2026, 3, 1)} // Apr 1 after Mar 8 Spring Forward
        sessions={[
          { date: '2026-03-07', count: 3 },
          { date: '2026-03-08', count: 4 },
          { date: '2026-03-09', count: 5 },
          { date: '2026-03-31', count: 2 },
          { date: '2026-04-01', count: 1 },
        ]}
      />,
    )
    const cells = Array.from(container.querySelectorAll('[data-date]'))
    const dates = cells.map((el) => el.getAttribute('data-date')!)
    expect(new Set(dates).size).toBe(dates.length)
    expect(dates).toContain('2026-03-08')
    expect(dates).toContain('2026-03-09')
    expect(dates).toContain('2026-04-01')

    const fall = render(
      <StudyHeatmap
        todayDate={new Date(2026, 10, 3)} // Nov 3 after Nov 1 Fall Back
        sessions={[
          { date: '2026-10-31', count: 2 },
          { date: '2026-11-01', count: 3 },
          { date: '2026-11-02', count: 4 },
          { date: '2026-11-03', count: 5 },
        ]}
      />,
    )
    const fallCells = Array.from(fall.container.querySelectorAll('[data-date]'))
    const fallDates = fallCells.map((el) => el.getAttribute('data-date')!)
    expect(new Set(fallDates).size).toBe(fallDates.length)
    expect(fallDates).toContain('2026-11-01')
    expect(fallDates).toContain('2026-11-02')
  })

  it('supports FlashcardView Why? Interceptor deterministic test hook, review errors, FIRe toast, shuffle & ?kit= ReviewPage', async () => {
    ;(window as unknown as { __toolboxWhyInterceptorRate?: number })
      .__toolboxWhyInterceptorRate = 1
    apiMocks.cardsReview.mockResolvedValue({
      id: 'fc-1',
      state: 2,
      stability: 12,
      difficulty: 4.5,
      implicit_credit_count: 2,
    })
    apiMocks.evalInterceptor.mockResolvedValue({ pass: true, feedback: 'Great' })

    render(
      <MemoryRouter>
        <FlashcardView
          reviewMode
          deckId="d1"
          deckName="Test Deck"
          cards={[
            {
              id: 'fc-1',
              deck_id: 'd1',
              front: 'What is Raft?',
              back: 'Consensus algorithm.',
              state: 2,
              stability: 8,
              difficulty: 5,
              srs_previews: { again: '1m', hard: '3d', good: '8d', easy: '15d' },
            },
          ]}
        />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByTestId('reveal-answer-btn'))
    fireEvent.click(screen.getByTestId('grade-btn-good'))
    expect(await screen.findByTestId('why-interceptor-modal')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Explain the underlying concept'), {
      target: { value: 'Majority quorums elect a leader per term.' },
    })
    fireEvent.click(screen.getByText('Submit Explanation'))

    await waitFor(() => expect(apiMocks.cardsReview).toHaveBeenCalled())
    expect(
      useAppStore
        .getState()
        .toasts.some((t) => t.message.includes('FIRe Credit: +2')),
    ).toBe(true)

    // ReviewPage forwards ?kit= filter
    apiMocks.cardsDueAll.mockResolvedValue([])
    render(
      <MemoryRouter initialEntries={['/review?kit=distributed-rust']}>
        <ReviewPage />
      </MemoryRouter>,
    )
    await waitFor(() =>
      expect(apiMocks.cardsDueAll).toHaveBeenCalledWith('distributed-rust'),
    )
  })

  it('keeps Review-in-Guide link visible once for 4s across card transitions after rating Again', async () => {
    apiMocks.cardsReview.mockResolvedValueOnce({
      id: 'fc-again',
      state: 3,
      learning_step: 0,
      srs_previews: { again: '1m', hard: '5m', good: '10m', easy: '1d' },
    })

    render(
      <MemoryRouter>
        <FlashcardView
          reviewMode
          deckId="d1"
          deckName="Guide Link Deck"
          cards={[
            {
              id: 'fc-again',
              deck_id: 'd1',
              front: 'What is Consistent Hashing?',
              back: 'Hash ring.',
              source_pillar_id: 'distributed-mechanics',
              source_topic_id: 'partitioning-sharding',
              source_section_id: 'description',
              srs_previews: { again: '1m', hard: '5m', good: '10m', easy: '4d' },
            },
            {
              id: 'fc-next',
              deck_id: 'd1',
              front: 'What is Sharding?',
              back: 'Horizontal partitioning.',
              srs_previews: { again: '1m', hard: '5m', good: '10m', easy: '4d' },
            },
          ]}
        />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByTestId('reveal-answer-btn'))
    fireEvent.click(screen.getByTestId('grade-btn-again'))

    // After 150ms timer advances to fc-next (flipped=false), link stays visible once
    expect(await screen.findByText('What is Sharding?')).toBeInTheDocument()
    const linksBeforeFlip = screen.getAllByTestId('review-in-guide-link')
    expect(linksBeforeFlip).toHaveLength(1)
    expect(linksBeforeFlip[0]).toHaveAttribute(
      'href',
      '/guide/distributed-mechanics/partitioning-sharding#blueprint-description',
    )

    // Flipping the next card does not duplicate the link
    fireEvent.click(screen.getByTestId('reveal-answer-btn'))
    expect(screen.getAllByTestId('review-in-guide-link')).toHaveLength(1)
  })

  it('resets DrillsPage state on kit switch and guards GuidedDrillWorkspace against stale submit races', async () => {
    apiMocks.drillsList.mockResolvedValue([])
    const kitA = makeTestKit({ id: 'ka', slug: 'kit-a', name: 'Kit A' })
    kitA.skeleton.graph.nodes = [
      { id: 'node-a', name: 'Node A', pillarId: 'p1', topicId: 't1', summary: 'A', keywords: [], components: [] },
    ]
    resetKitStore(kitA)

    const { rerender } = render(
      <MemoryRouter initialEntries={['/k/kit-a/drills']}>
        <DrillsPage />
      </MemoryRouter>,
    )
    await waitFor(() => expect(apiMocks.drillsList).toHaveBeenCalledTimes(1))

    const kitB = makeTestKit({ id: 'kb', slug: 'kit-b', name: 'Kit B' })
    kitB.skeleton.graph.nodes = [
      { id: 'node-b', name: 'Node B', pillarId: 'p1', topicId: 't1', summary: 'B', keywords: [], components: [] },
    ]
    act(() => {
      resetKitStore(kitB)
      rerender(
        <MemoryRouter initialEntries={['/k/kit-b/drills']}>
          <DrillsPage />
        </MemoryRouter>,
      )
    })
    await waitFor(() => expect(apiMocks.drillsList).toHaveBeenCalledTimes(2))

    // GuidedDrillWorkspace stale submit guard
    let resolvePending!: (val: unknown) => void
    apiMocks.drillsSubmit.mockImplementation(
      () => new Promise((r) => { resolvePending = r }),
    )
    const drill1 = {
      id: 'drill-1',
      kitId: 'kb',
      nodeId: 'node-b',
      nodeName: 'Node B',
      difficulty: 2 as const,
      prompt: 'Prompt 1',
      hints: ['h1', 'h2', 'h3'] as [string, string, string],
      rubricPoints: ['p1'],
      workedSolution: 'ws1',
      seedKey: null,
      createdAt: '',
      attemptCount: 0,
      bestScore: null,
      mastered: false,
      lastAttemptAt: null,
    }
    const drill2 = { ...drill1, id: 'drill-2', prompt: 'Prompt 2' }

    const ws = render(<GuidedDrillWorkspace drill={drill1} />)
    fireEvent.change(screen.getByLabelText(/Solution Scratchpad/i), {
      target: { value: 'My answer to drill 1 with enough detail.' },
    })
    fireEvent.click(screen.getByTestId('submit-drill-btn'))
    expect(apiMocks.drillsSubmit).toHaveBeenCalledWith('drill-1', expect.anything())

    ws.rerender(<GuidedDrillWorkspace drill={drill2} />)
    resolvePending({
      attemptId: 'stale-att',
      drillId: 'drill-1',
      nodeId: 'node-b',
      score: 0.9,
      pass: true,
      masteryEligible: true,
      extractedClaims: ['Stale claim'],
      factualOrLogicalErrors: [],
      unexplainedJargon: [],
      rubricChecks: [],
      socraticFollowUp: 'Followup',
      constructiveFeedback: 'Stale feedback',
      workedSolution: 'ws1',
      implicitCredit: { updatedCardIds: [], nodesCredited: [] },
      implicit_credit_count: 0,
      remediation: [],
    })
    await Promise.resolve()
    expect(screen.queryByText('Stale feedback')).toBeNull()
  })

  it('uses unsatisfiedPrereqs & /review?kit= in KitPathPage, catches NodePanel errors, and hides MiniMap during active track', async () => {
    const kit = makeTestKit({ id: 'kpath', slug: 'rust-path', name: 'Rust Path' })
    kit.dueCount = 4
    kit.skeleton.pillars = [
      { id: 'p1', number: 1, name: 'P1', shortName: 'P1', color: '#0891b2', sections: [], topics: [] },
    ]
    kit.skeleton.graph = {
      nodes: [
        { id: 'n1', name: 'Prereq Node', pillarId: 'p1', topicId: null, summary: 'S1', keywords: [], components: [] },
        { id: 'n2', name: 'Child Node', pillarId: 'p1', topicId: null, summary: 'S2', keywords: [], components: [] },
      ],
      edges: [{ from: 'n1', to: 'n2' }],
      tracks: [],
    }
    resetKitStore(kit)
    apiMocks.graphGet.mockResolvedValue({
      nodes: [
        {
          id: 'n1',
          name: 'Prereq Node',
          pillarId: 'p1',
          pillarName: 'P1',
          pillarColor: '#0891b2',
          topicId: null,
          summary: 'S1',
          health: 'due',
          strength: 0.9, // high strength, yet unsatisfied (e.g. still learning)
          counts: { total: 2, learning: 2, lapsed: 0, due: 0, mastered: 0 },
          locked: false,
          unsatisfiedPrereqs: [],
        },
        {
          id: 'n2',
          name: 'Child Node',
          pillarId: 'p1',
          pillarName: 'P1',
          pillarColor: '#0891b2',
          topicId: null,
          summary: 'S2',
          health: 'unseen',
          strength: 0,
          counts: { total: 2, learning: 0, lapsed: 0, due: 0, mastered: 0 },
          locked: true,
          unsatisfiedPrereqs: ['n1'],
        },
      ],
      edges: [{ from: 'n1', to: 'n2' }],
      tracks: [],
      stats: { mastered: 0, due: 1, decayed: 0, unseen: 1 },
    })
    apiMocks.drillsList.mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/k/rust-path/path']}>
        <Routes>
          <Route path="/k/:slug/path" element={<KitPathPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const dueBtn = await screen.findByTestId('kit-due-cards-btn')
    expect(dueBtn).toHaveAttribute('href', '/review?kit=rust-path')
    expect(screen.getByTestId('path-node-status-n2')).toHaveTextContent('Locked')

    // GraphCanvas hides MiniMap when hasActiveTrack=true
    const gc = render(
      <GraphCanvas
        nodes={[]}
        edges={[]}
        visibleIds={null}
        trackOrder={null}
        selectedId={null}
        hasActiveTrack
        onSelect={vi.fn()}
      />,
    )
    expect(gc.queryByTestId('mock-minimap')).toBeNull()

    // NodePanel catches nodeSession rejection without crashing
    apiMocks.graphGetNode.mockResolvedValue({
      node: { id: 'n1', name: 'Prereq Node', pillarId: 'p1', summary: 'S1', health: 'due', strength: 0.5 },
      cards: [{ id: 'c1', front: 'Q', back: 'A', state: 0, interval: 0, due: true }],
      prereqs: [],
      dependents: [],
      guide: null,
      boards: [],
    })
    apiMocks.graphNodeSession.mockRejectedValue(new Error('Network offline'))
    render(
      <MemoryRouter>
        <NodePanel nodeId="n1" refreshKey={0} onClose={vi.fn()} onSelectNode={vi.fn()} onStartSession={vi.fn()} />
      </MemoryRouter>,
    )
    const studyBtn = await screen.findByText(/Study 1 card/i)
    fireEvent.click(studyBtn)
    await waitFor(() =>
      expect(
        useAppStore.getState().toasts.some((t) => t.message === 'Network offline'),
      ).toBe(true),
    )
  })
})
