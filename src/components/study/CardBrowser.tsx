import { useState } from 'react'
import { Search, Edit2, Trash2, Plus, ArrowLeft } from 'lucide-react'
import MarkdownRenderer from '../shared/MarkdownRenderer'
import type { FlashcardItem } from './FlashcardView'

export interface CardBrowserDeck {
  id: string
  name: string
  cards?: ReadonlyArray<FlashcardItem>
}

export interface CardBrowserProps {
  deck: CardBrowserDeck
  nodes?: ReadonlyArray<{ id: string; name: string }>
  onBack: () => void
  onSaveCard: (
    cardId: string,
    cardData: { front: string; back: string; node_id?: string | null },
  ) => void
  onDeleteCard: (cardId: string) => void
  onAddCard: () => void
}

type CardStateFilter = 'all' | 'new' | 'learning' | 'review'

const FILTER_OPTIONS: ReadonlyArray<CardStateFilter> = ['all', 'new', 'learning', 'review']

export default function CardBrowser({
  deck,
  nodes = [],
  onBack,
  onSaveCard,
  onDeleteCard,
  onAddCard,
}: CardBrowserProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [activeFilter, setActiveFilter] = useState<CardStateFilter>('all')
  const [editingCardId, setEditingCardId] = useState<string | null>(null)
  const [editFront, setEditFront] = useState('')
  const [editBack, setEditBack] = useState('')
  const [editNodeId, setEditNodeId] = useState<string>('')
  const nodeNameById = new Map(nodes.map((n) => [n.id, n.name]))

  const getCardStateLabel = (state?: number): { label: string; color: string } => {
    switch (state) {
      case 1:
      case 3:
        return { label: 'Learning', color: 'var(--color-warning)' }
      case 2:
        return { label: 'Review', color: 'var(--color-success)' }
      default:
        return { label: 'New', color: 'var(--color-info)' }
    }
  }

  const allCards = deck.cards || []

  const filteredCards = allCards.filter((c) => {
    const matchesSearch =
      c.front.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.back.toLowerCase().includes(searchQuery.toLowerCase())

    let matchesFilter = true
    if (activeFilter === 'new') matchesFilter = (c.state || 0) === 0
    else if (activeFilter === 'learning') matchesFilter = c.state === 1 || c.state === 3
    else if (activeFilter === 'review') matchesFilter = c.state === 2

    return matchesSearch && matchesFilter
  })

  const startEdit = (c: FlashcardItem) => {
    setEditingCardId(c.id)
    setEditFront(c.front)
    setEditBack(c.back)
    setEditNodeId(c.node_id || '')
  }

  const saveEdit = (cardId: string) => {
    if (!editFront.trim() || !editBack.trim()) return
    onSaveCard(cardId, {
      front: editFront.trim(),
      back: editBack.trim(),
      node_id: editNodeId || null,
    })
    setEditingCardId(null)
  }

  return (
    <div className="p-4 sm:p-6 md:px-8" id="card-browser">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <button className="btn btn-ghost btn-sm min-h-[44px]" onClick={onBack}>
          <ArrowLeft size={14} />
          {deck.name}
        </button>
        <h2 className="font-serif text-lg font-normal text-on-surface">Browse Cards</h2>
        <button className="btn btn-primary btn-sm min-h-[44px] gap-1.5" onClick={onAddCard}>
          <Plus size={14} /> Add Card
        </button>
      </div>

      {/* Toolbar */}
      <div style={{
        display: 'flex',
        gap: 'var(--space-4)',
        marginBottom: 'var(--space-6)',
        flexWrap: 'wrap',
        alignItems: 'center',
      }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 260 }}>
          <Search size={16} style={{
            position: 'absolute',
            left: 12,
            top: '50%',
            transform: 'translateY(-50%)',
            color: 'var(--color-text-tertiary)',
            pointerEvents: 'none',
          }} />
          <input
            className="input"
            style={{ paddingLeft: 38 }}
            placeholder="Search questions or answers..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {FILTER_OPTIONS.map((f) => (
            <button
              key={f}
              className={`btn btn-sm ${activeFilter === f ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveFilter(f)}
              style={{ textTransform: 'capitalize' }}
            >
              {f} ({allCards.filter((c) => {
                if (f === 'all') return true
                if (f === 'new') return (c.state || 0) === 0
                if (f === 'learning') return c.state === 1 || c.state === 3
                if (f === 'review') return c.state === 2
                return false
              }).length})
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-surface-container-low rounded-xl border border-outline-variant overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm min-w-[600px]">
          <thead>
            <tr className="border-b border-outline-variant bg-surface-container">
              <th className="py-3 px-4 w-[35%] text-on-surface-variant font-medium">Front</th>
              <th className="py-3 px-4 w-[35%] text-on-surface-variant font-medium">Back</th>
              <th className="py-3 px-4 w-[10%] text-on-surface-variant font-medium">State</th>
              <th className="py-3 px-4 w-[10%] text-on-surface-variant font-medium">Interval</th>
              <th className="py-3 px-4 w-[10%] text-right text-on-surface-variant font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredCards.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-8 text-center text-on-surface-variant">
                  No cards found matching current search/filters.
                </td>
              </tr>
            ) : (
              filteredCards.map((c) => {
                const isEditing = editingCardId === c.id
                const stateInfo = getCardStateLabel(c.state)
                const nodeLabel = c.node_id ? nodeNameById.get(c.node_id) || c.node_id : null
                return (
                  <tr key={c.id} className="border-b border-outline-variant align-top">
                    <td className="py-3 px-4">
                      {isEditing ? (
                        <div className="space-y-2">
                          <textarea
                            className="input"
                            rows={2}
                            value={editFront}
                            onChange={(e) => setEditFront(e.target.value)}
                          />
                          {nodes.length > 0 && (
                            <select
                              aria-label="Graph Node"
                              className="input h-9 px-2 text-xs"
                              value={editNodeId}
                              onChange={(e) => setEditNodeId(e.target.value)}
                            >
                              <option value="">Auto-match graph node</option>
                              {editNodeId && !nodes.some((n) => n.id === editNodeId) && (
                                <option value={editNodeId}>{editNodeId}</option>
                              )}
                              {nodes.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.name}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <MarkdownRenderer content={c.front} className="flashcard-compact-md" />
                          {nodeLabel && (
                            <span className="inline-block text-xs px-2 py-0.5 rounded-full bg-surface-container-high border border-outline-variant text-on-surface-variant font-mono">
                              {nodeLabel}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {isEditing ? (
                        <textarea
                          className="input"
                          rows={2}
                          value={editBack}
                          onChange={(e) => setEditBack(e.target.value)}
                        />
                      ) : (
                        <MarkdownRenderer content={c.back} className="flashcard-compact-md" />
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className="text-xs font-semibold px-2 py-0.5 rounded-full bg-surface-container-high border border-outline-variant inline-block"
                        style={{ color: stateInfo.color }}
                      >
                        {stateInfo.label}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-on-surface-variant">
                      {c.state === 2 ? `${c.interval || 0}d` : '-'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex gap-1.5 justify-end">
                        {isEditing ? (
                          <>
                            <button className="btn btn-ghost btn-sm min-h-[44px]" onClick={() => setEditingCardId(null)}>
                              Cancel
                            </button>
                            <button className="btn btn-primary btn-sm min-h-[44px]" onClick={() => saveEdit(c.id)}>
                              Save
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon min-w-[44px] min-h-[44px]"
                              onClick={() => startEdit(c)}
                              title="Edit Card"
                              aria-label="Edit Card"
                            >
                              <Edit2 size={14} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon min-w-[44px] min-h-[44px] text-error"
                              onClick={() => onDeleteCard(c.id)}
                              title="Delete Card"
                              aria-label="Delete Card"
                            >
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
