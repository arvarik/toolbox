import { useState } from 'react'
import { Plus, Trash2, Save, X, GripVertical } from 'lucide-react'

export interface EditableCardItem {
  id: string
  front: string
  back: string
  prerequisite_id?: string | null
  node_id?: string | null
}

export interface DeckSavePayload {
  name: string
  description: string
  tags: string
  cards: EditableCardItem[]
}

export interface DeckEditorProps {
  deck?: {
    id: string
    name: string
    description?: string
    tags?: string
  } | null
  cards?: ReadonlyArray<EditableCardItem>
  nodes?: ReadonlyArray<{ id: string; name: string }>
  onSave: (payload: DeckSavePayload) => void
  onCancel: () => void
}

let nextCardSeq = 0
const makeCardId = () => `card-${Date.now()}-${++nextCardSeq}`

/**
 * Deck editor for creating/editing deck metadata and cards.
 */
export default function DeckEditor({
  deck,
  cards: initialCards = [],
  nodes = [],
  onSave,
  onCancel,
}: DeckEditorProps) {
  const [name, setName] = useState(deck?.name || '')
  const [description, setDescription] = useState(deck?.description || '')
  const [tags, setTags] = useState(deck?.tags || '')
  const [cards, setCards] = useState<EditableCardItem[]>(() =>
    initialCards.length > 0
      ? initialCards.map((c) => ({
          id: c.id,
          front: c.front,
          back: c.back,
          prerequisite_id: c.prerequisite_id ?? null,
          node_id: c.node_id ?? null,
        }))
      : [{ id: makeCardId(), front: '', back: '', node_id: null }]
  )

  const addCard = () => {
    setCards((prev) => [
      ...prev,
      { id: makeCardId(), front: '', back: '', node_id: null },
    ])
  }

  const updateCard = (
    id: string,
    field: 'front' | 'back' | 'prerequisite_id' | 'node_id',
    value: string
  ) => {
    setCards((prev) =>
      prev.map((c) =>
        c.id === id
          ? {
              ...c,
              [field]:
                field === 'prerequisite_id' || field === 'node_id'
                  ? value || null
                  : value,
            }
          : c
      )
    )
  }

  const removeCard = (id: string) => {
    if (cards.length <= 1) return
    setCards((prev) => prev.filter((c) => c.id !== id))
  }

  const handleSave = () => {
    if (!name.trim()) return
    onSave({
      name: name.trim(),
      description: description.trim(),
      tags: tags.trim(),
      cards: cards.filter((c) => c.front.trim() || c.back.trim()),
    })
  }

  return (
    <div className="p-4 sm:p-6 md:px-8 max-w-[800px]" id="deck-editor">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h2 className="font-serif text-xl font-normal text-on-surface">
          {deck ? 'Edit Deck' : 'New Deck'}
        </h2>
        <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
          <button className="btn btn-ghost" onClick={onCancel}>
            <X size={14} />
            Cancel
          </button>
          <button className="btn btn-primary" onClick={handleSave} disabled={!name.trim()}>
            <Save size={14} />
            Save Deck
          </button>
        </div>
      </div>

      {/* Deck info */}
      <div style={{ marginBottom: 'var(--space-6)' }}>
        <div className="settings-field">
          <label className="settings-label">Deck Name</label>
          <input
            className="input"
            placeholder="e.g., Caching Strategies"
            value={name}
            onChange={(e) => setName(e.target.value)}
            id="deck-name-input"
          />
        </div>
        <div className="settings-field">
          <label className="settings-label">Description (optional)</label>
          <textarea
            className="input"
            placeholder="Brief description of this deck..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            id="deck-desc-input"
          />
        </div>
        <div className="settings-field">
          <label className="settings-label">Tags (comma-separated)</label>
          <input
            className="input"
            placeholder="e.g., databases, caching, fundamentals"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            id="deck-tags-input"
          />
          {tags && (
            <div className="flex gap-1 flex-wrap mt-2">
              {tags.split(',').filter(Boolean).map((tag, i) => (
                <span
                  key={i}
                  className="text-xs px-2 py-0.5 rounded-full bg-surface-container-high border border-outline-variant text-on-surface-variant font-medium"
                >
                  {tag.trim()}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Cards */}
      <div style={{ marginBottom: 'var(--space-4)' }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 'var(--space-4)',
        }}>
          <h3 style={{ fontSize: 'var(--text-md)', fontWeight: 600 }}>
            Cards ({cards.length})
          </h3>
          <button className="btn btn-secondary btn-sm" onClick={addCard} id="add-card-btn">
            <Plus size={14} />
            Add Card
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          {cards.map((card, index) => (
            <div
              key={card.id}
              className="card"
              style={{ padding: 'var(--space-4)' }}
            >
              <div className="flex items-center gap-3 mb-3">
                <GripVertical
                  size={14}
                  className="text-on-surface-variant cursor-grab shrink-0 opacity-60"
                />
                <span className="text-xs font-semibold text-on-surface-variant flex-1">
                  Card {index + 1}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon min-w-[44px] min-h-[44px]"
                  onClick={() => removeCard(card.id)}
                  disabled={cards.length <= 1}
                  aria-label="Remove card"
                  style={{ opacity: cards.length <= 1 ? 0.3 : 0.7 }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="deck-card-fields grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    className="settings-label"
                    style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--space-1)' }}
                  >
                    Front (Question)
                  </label>
                  <textarea
                    className="input"
                    placeholder="Enter question..."
                    value={card.front}
                    onChange={(e) => updateCard(card.id, 'front', e.target.value)}
                    rows={2}
                  />
                </div>
                <div>
                  <label
                    className="settings-label"
                    style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--space-1)' }}
                  >
                    Back (Answer)
                  </label>
                  <textarea
                    className="input"
                    placeholder="Enter answer..."
                    value={card.back}
                    onChange={(e) => updateCard(card.id, 'back', e.target.value)}
                    rows={2}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                <div>
                  <label
                    className="settings-label text-xs mb-1"
                    htmlFor={`card-prereq-${card.id}`}
                  >
                    Prerequisite Card (optional)
                  </label>
                  <select
                    id={`card-prereq-${card.id}`}
                    className="input h-9 px-2"
                    value={card.prerequisite_id || ''}
                    onChange={(e) => updateCard(card.id, 'prerequisite_id', e.target.value)}
                  >
                    <option value="">None</option>
                    {cards
                      .filter((c) => c.id !== card.id && (c.front.trim() || c.id.startsWith('card-')))
                      .map((c, i) => (
                        <option key={c.id} value={c.id}>
                          {c.front ? c.front.slice(0, 40) + (c.front.length > 40 ? '...' : '') : `Card ${i + 1}`}
                        </option>
                      ))}
                  </select>
                  <p className="text-xs text-on-surface-variant mt-1">
                    Unlocks once prerequisite reaches Review state (interval ≥ 1 day).
                  </p>
                </div>
                {nodes.length > 0 && (
                  <div>
                    <label
                      className="settings-label text-xs mb-1"
                      htmlFor={`card-node-${card.id}`}
                    >
                      Graph Node (optional)
                    </label>
                    <select
                      id={`card-node-${card.id}`}
                      className="input h-9 px-2"
                      value={card.node_id || ''}
                      onChange={(e) => updateCard(card.id, 'node_id', e.target.value)}
                    >
                      <option value="">Auto-match by keywords</option>
                      {card.node_id && !nodes.some((n) => n.id === card.node_id) && (
                        <option value={card.node_id}>{card.node_id}</option>
                      )}
                      {nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.name}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-on-surface-variant mt-1">
                      Links card health directly to a Knowledge Graph node.
                    </p>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Add more button at bottom */}
      <button
        className="btn btn-ghost"
        onClick={addCard}
        style={{ width: '100%', justifyContent: 'center', borderStyle: 'dashed', border: '1px dashed var(--color-border)' }}
      >
        <Plus size={14} />
        Add Another Card
      </button>
    </div>
  )
}
