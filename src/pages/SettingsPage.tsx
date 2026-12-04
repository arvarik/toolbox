import { useState, useEffect, useCallback, useRef, type ChangeEvent } from 'react'
import { Link } from 'react-router'
import { ArrowRight, Blocks, Eye, EyeOff, Download, Upload, Trash2, Sun, Moon, RefreshCw, Plus, Server } from 'lucide-react'
import useAppStore from '../stores/appStore'
import { useKitStore } from '../stores/useKitStore'
import * as apiModule from '../utils/api'
import { configApi, systemApi, profileApi, guideContentApi, endpointsApi } from '../utils/api'
import Modal from '../components/shared/Modal'
import ModelPicker from '../components/shared/ModelPicker'
import { SHORTCUT_SECTIONS, formatShortcutKey } from '../components/shared/KeyboardShortcutsModal'
import { useAuth } from '../components/auth/AuthGate'
import { AccountSecuritySection, InstanceAdminSection } from '../components/settings/AccountAndAdminSections'
import { AiSettingsSection } from '../components/settings/AiSettingsSection'
import { UserByokSection } from '../components/settings/UserByokSection'
import { McpSettingsSection } from '../components/settings/McpSettingsSection'

type KeyConnectionStatus = 'connected' | 'disconnected' | 'error'

interface ProviderDef {
  id: string
  name: string
  shortName: string
  configKey: string
  color: string
  keyPlaceholder: string
  keyHelpUrl?: string
  keyHelpLabel?: string
}

interface EndpointPreset {
  label: string
  name: string
  baseUrl: string
}

interface CustomEndpointRecord {
  id: string
  name: string
  baseUrl: string
  hasApiKey?: boolean
  apiKeyMasked?: string
  models: Array<{ id: string; name?: string }>
}

interface SystemStatsSummary {
  guideCount: number
  flashcardsCount: number
  boardsCount: number
  cachedStartersCount: number
}

interface ConfigApiResponse {
  api_keys_configured?: Record<string, boolean>
  api_key_configured?: boolean
  [key: string]: unknown
}

/**
 * Default fallback provider config (used before server metadata loads).
 */
const DEFAULT_PROVIDER_DEFS: ProviderDef[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    configKey: 'gemini_api_key',
    color: '#857f74',
    keyPlaceholder: 'AIza...',
    keyHelpUrl: 'https://aistudio.google.com/apikey',
    keyHelpLabel: 'Google AI Studio',
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    configKey: 'claude_api_key',
    color: '#857f74',
    keyPlaceholder: 'sk-ant-...',
    keyHelpUrl: 'https://console.anthropic.com/settings/keys',
    keyHelpLabel: 'Anthropic Console',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    configKey: 'openai_api_key',
    color: '#857f74',
    keyPlaceholder: 'sk-...',
    keyHelpUrl: 'https://platform.openai.com/api-keys',
    keyHelpLabel: 'OpenAI Platform',
  },
]

/**
 * Quick-fill presets for popular OpenAI-compatible engines.
 */
const ENDPOINT_PRESETS: EndpointPreset[] = [
  { label: 'Ollama', name: 'Ollama', baseUrl: 'http://localhost:11434/v1' },
  { label: 'LM Studio', name: 'LM Studio', baseUrl: 'http://localhost:1234/v1' },
  { label: 'vLLM', name: 'vLLM', baseUrl: 'http://localhost:8000/v1' },
  { label: 'OpenRouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { label: 'Groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
]

const errMsg = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback

const SectionRule = () => (
  <div className="divider-h" style={{ margin: 'var(--space-6) 0' }} />
)

interface ProviderKeySectionProps {
  providerId: string
  providerDef: ProviderDef
  keyStatus: KeyConnectionStatus
  maskedKey: string
  onKeyStatusChange: (providerId: string, status: KeyConnectionStatus) => void
}

/**
 * Reusable component for managing a single provider's API key.
 */
function ProviderKeySection({
  providerId,
  providerDef,
  keyStatus,
  maskedKey,
  onKeyStatusChange,
}: ProviderKeySectionProps) {
  const addToast = useAppStore((s) => s.addToast)
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [isTesting, setIsTesting] = useState(false)
  const [showConfirmModal, setShowConfirmModal] = useState(false)

  const handleSaveKey = async () => {
    if (!apiKey.trim()) return
    setIsTesting(true)
    try {
      const result = (await configApi.testApiKey(apiKey.trim(), providerId)) as {
        valid?: boolean
        modelsDiscovered?: number
      }
      if (result.valid) {
        onKeyStatusChange(providerId, 'connected')
        setApiKey('')
        const discovered = result.modelsDiscovered
          ? ` — ${result.modelsDiscovered} models discovered`
          : ''
        addToast({ type: 'success', message: `${providerDef.shortName} API key verified${discovered}` })
      } else {
        onKeyStatusChange(providerId, 'error')
        addToast({ type: 'error', message: `Invalid ${providerDef.shortName} API key` })
      }
    } catch (err) {
      onKeyStatusChange(providerId, 'error')
      addToast({
        type: 'error',
        message: errMsg(err, `Failed to verify ${providerDef.shortName} API key`),
      })
    } finally {
      setIsTesting(false)
    }
  }

  const handleClearKey = async () => {
    try {
      await configApi.update({ [providerDef.configKey]: '' })
      setApiKey('')
      onKeyStatusChange(providerId, 'disconnected')
      addToast({ type: 'info', message: `${providerDef.shortName} API key removed` })
    } catch (err) {
      addToast({
        type: 'error',
        message: errMsg(err, `Failed to remove ${providerDef.shortName} API key`),
      })
    }
  }

  return (
    <div className="provider-card" id={`provider-card-${providerId}`}>
      <div className="provider-card-header">
        <span
          className="provider-card-dot"
          style={{
            background:
              keyStatus === 'connected'
                ? 'var(--color-success)'
                : keyStatus === 'error'
                  ? 'var(--color-error)'
                  : 'var(--color-text-tertiary)',
          }}
        />
        <h3 className="provider-card-name">{providerDef.name}</h3>
        <span className={`status-pill ${keyStatus}`}>
          {keyStatus === 'connected' ? 'Connected' : keyStatus === 'error' ? 'Error' : 'Not configured'}
        </span>
      </div>

      <div className="settings-field">
        <div className="api-key-input-wrapper">
          <input
            id={`${providerId}-api-key-input`}
            className="input"
            type={showKey ? 'text' : 'password'}
            placeholder={keyStatus === 'connected' && maskedKey ? maskedKey : providerDef.keyPlaceholder}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
          <button
            className="btn btn-ghost btn-icon"
            onClick={() => setShowKey(!showKey)}
            title={showKey ? 'Hide key' : 'Show key'}
          >
            {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
          <button
            className="btn btn-primary"
            onClick={() => void handleSaveKey()}
            disabled={!apiKey.trim() || isTesting}
          >
            {isTesting ? 'Verifying...' : 'Save & Verify'}
          </button>
        </div>
        {keyStatus === 'error' && (
          <div className="api-key-status error">
            <span className="api-key-status-dot" />
            The key was rejected. Check it and try again.
          </div>
        )}
        <p className="settings-help">
          Get your API key from{' '}
          {providerDef.keyHelpUrl ? (
            <a
              href={providerDef.keyHelpUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--color-accent)', textDecoration: 'underline' }}
            >
              {providerDef.keyHelpLabel}
            </a>
          ) : null}
          . Your key is stored locally and never shared.
        </p>
      </div>

      {keyStatus === 'connected' && (
        <div style={{ marginTop: 'var(--space-2)' }}>
          <button
            className="btn btn-ghost"
            onClick={() => setShowConfirmModal(true)}
            style={{ color: 'var(--color-error)', fontSize: 'var(--text-xs)' }}
          >
            <Trash2 size={12} />
            Remove {providerDef.shortName} Key
          </button>
        </div>
      )}

      <Modal
        open={showConfirmModal}
        onClose={() => setShowConfirmModal(false)}
        title={`Remove ${providerDef.shortName} API Key`}
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setShowConfirmModal(false)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              style={{ background: 'var(--color-error)', color: 'var(--color-on-error, #2b0906)' }}
              onClick={() => {
                void handleClearKey()
                setShowConfirmModal(false)
              }}
            >
              Remove
            </button>
          </>
        }
      >
        <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--text-sm)' }}>
          Are you sure you want to remove your saved {providerDef.name} API Key?
        </p>
      </Modal>
    </div>
  )
}

/**
 * "Bring Your Own Model" — manage custom OpenAI-compatible endpoints
 * (Ollama, LM Studio, vLLM, OpenRouter, Groq, ...).
 */
function CustomEndpointsSection() {
  const addToast = useAppStore((s) => s.addToast)
  const fetchAvailableModels = useAppStore((s) => s.fetchAvailableModels)
  const [endpoints, setEndpoints] = useState<CustomEndpointRecord[]>([])
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', baseUrl: '', apiKey: '' })
  const [isSaving, setIsSaving] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<CustomEndpointRecord | null>(null)

  const loadEndpoints = useCallback(() => {
    endpointsApi
      .list<CustomEndpointRecord>()
      .then((rows) => setEndpoints(Array.isArray(rows) ? rows : []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    loadEndpoints()
  }, [loadEndpoints])

  const openAddForm = () => {
    setEditingId(null)
    setForm({ name: '', baseUrl: '', apiKey: '' })
    setShowForm(true)
  }

  const openEditForm = (ep: CustomEndpointRecord) => {
    setEditingId(ep.id)
    setForm({ name: ep.name, baseUrl: ep.baseUrl, apiKey: '' })
    setShowForm(true)
  }

  const applyPreset = (preset: EndpointPreset) => {
    setForm((f) => ({ ...f, name: f.name || preset.name, baseUrl: preset.baseUrl }))
  }

  const handleTestForm = async () => {
    setTestingId('form')
    try {
      const result = (await endpointsApi.test({
        baseUrl: form.baseUrl,
        apiKey: form.apiKey,
        endpointId: editingId || undefined,
      })) as { modelCount?: number }
      addToast({
        type: 'success',
        message: `Endpoint reachable — ${result.modelCount ?? 0} models found`,
      })
    } catch (err) {
      addToast({ type: 'error', message: errMsg(err, 'Could not reach the endpoint') })
    } finally {
      setTestingId(null)
    }
  }

  const handleSave = async () => {
    setIsSaving(true)
    try {
      const payload = { name: form.name, baseUrl: form.baseUrl, apiKey: form.apiKey }
      if (editingId) {
        await endpointsApi.update(editingId, payload)
        addToast({ type: 'success', message: `Endpoint "${form.name}" updated` })
      } else {
        const created = (await endpointsApi.create(payload)) as CustomEndpointRecord
        addToast({
          type: 'success',
          message: `Endpoint "${created.name}" connected — ${created.models?.length ?? 0} models discovered`,
        })
      }
      setShowForm(false)
      setEditingId(null)
      loadEndpoints()
      void fetchAvailableModels()
    } catch (err) {
      addToast({ type: 'error', message: errMsg(err, 'Failed to save endpoint') })
    } finally {
      setIsSaving(false)
    }
  }

  const handleTestSaved = async (ep: CustomEndpointRecord) => {
    setTestingId(ep.id)
    try {
      const refreshed = (await endpointsApi.refreshModels(ep.id)) as CustomEndpointRecord
      addToast({
        type: 'success',
        message: `"${ep.name}" reachable — ${refreshed.models?.length ?? 0} models`,
      })
      loadEndpoints()
      void fetchAvailableModels()
    } catch (err) {
      addToast({ type: 'error', message: errMsg(err, `Could not reach "${ep.name}"`) })
    } finally {
      setTestingId(null)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await endpointsApi.delete(deleteTarget.id)
      addToast({ type: 'info', message: `Endpoint "${deleteTarget.name}" removed` })
      setDeleteTarget(null)
      loadEndpoints()
      void fetchAvailableModels()
    } catch (err) {
      addToast({ type: 'error', message: errMsg(err, 'Failed to remove endpoint') })
    }
  }

  return (
    <div className="settings-section" id="custom-endpoints-section">
      <h2 className="settings-section-title font-serif">Custom Endpoints — Bring Your Own Model</h2>
      <p className="settings-section-desc">
        Connect any OpenAI-compatible server (Ollama, LM Studio, vLLM, OpenRouter, Groq).
        Discovered models join the global model picker under the endpoint&apos;s name.
      </p>

      {endpoints.length === 0 && !showForm && (
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-tertiary)', fontStyle: 'italic', marginTop: 'var(--space-3)' }}>
          No custom endpoints yet. Add one to run models locally and privately.
        </p>
      )}

      {endpoints.map((ep) => (
        <div key={ep.id} className="provider-card">
          <div className="provider-card-header" style={{ marginBottom: 'var(--space-1)' }}>
            <Server size={14} style={{ color: 'var(--color-text-tertiary)', flexShrink: 0 }} />
            <h3 className="provider-card-name">{ep.name}</h3>
            <span className={`status-pill tabular-nums ${(ep.models?.length ?? 0) > 0 ? 'connected' : 'disconnected'}`}>
              {(ep.models?.length ?? 0) > 0 ? `${ep.models.length} models` : 'No models'}
            </span>
          </div>
          <p className="settings-help" style={{ margin: '0 0 var(--space-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {ep.baseUrl}
            {ep.hasApiKey ? ` · key ${ep.apiKeyMasked}` : ''}
          </p>
          <div style={{ display: 'flex', gap: 'var(--space-1)', flexWrap: 'wrap' }}>
            <button
              className="btn btn-ghost"
              style={{ fontSize: 'var(--text-xs)' }}
              onClick={() => void handleTestSaved(ep)}
              disabled={testingId === ep.id}
            >
              <RefreshCw size={12} />
              {testingId === ep.id ? 'Testing...' : 'Test'}
            </button>
            <button className="btn btn-ghost" style={{ fontSize: 'var(--text-xs)' }} onClick={() => openEditForm(ep)}>
              Edit
            </button>
            <button
              className="btn btn-ghost"
              style={{ color: 'var(--color-error)', fontSize: 'var(--text-xs)' }}
              onClick={() => setDeleteTarget(ep)}
              aria-label={`Remove ${ep.name}`}
            >
              <Trash2 size={12} />
              Remove
            </button>
          </div>
        </div>
      ))}

      {showForm ? (
        <div
          style={{
            marginTop: 'var(--space-3)',
            padding: 'var(--space-4)',
            borderRadius: 'var(--radius-md)',
            border: '1px dashed var(--color-border)',
          }}
        >
          <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', marginBottom: 'var(--space-3)' }}>
            {ENDPOINT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                className="btn btn-secondary"
                style={{ fontSize: 'var(--text-xs)', padding: '2px 10px' }}
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="settings-field" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
            <input
              className="input"
              id="endpoint-name-input"
              placeholder="Name (e.g. Homelab Ollama)"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
            <input
              className="input"
              id="endpoint-url-input"
              placeholder="Base URL (e.g. http://localhost:11434/v1)"
              value={form.baseUrl}
              onChange={(e) => setForm((f) => ({ ...f, baseUrl: e.target.value }))}
            />
            <input
              className="input"
              id="endpoint-key-input"
              type="password"
              placeholder={editingId ? 'API key (leave blank to keep current)' : 'API key (optional)'}
              value={form.apiKey}
              onChange={(e) => setForm((f) => ({ ...f, apiKey: e.target.value }))}
            />
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
            <button
              className="btn btn-secondary"
              onClick={() => void handleTestForm()}
              disabled={!form.baseUrl.trim() || testingId === 'form'}
            >
              {testingId === 'form' ? 'Testing...' : 'Test Connection'}
            </button>
            <button
              className="btn btn-primary"
              onClick={() => void handleSave()}
              disabled={!form.name.trim() || !form.baseUrl.trim() || isSaving}
            >
              {isSaving ? 'Saving...' : editingId ? 'Save Changes' : 'Save & Verify'}
            </button>
            <button className="btn btn-ghost" onClick={() => { setShowForm(false); setEditingId(null) }}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button className="btn btn-secondary" style={{ marginTop: 'var(--space-3)' }} onClick={openAddForm}>
          <Plus size={14} />
          Add Custom Endpoint
        </button>
      )}

      <Modal
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Remove Custom Endpoint"
        footer={
          <>
            <button className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              style={{ background: 'var(--color-error)', color: 'var(--color-on-error)' }}
              onClick={() => void handleDelete()}
            >
              Remove
            </button>
          </>
        }
      >
        <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--text-sm)' }}>
          Remove &quot;{deleteTarget?.name}&quot;? Its models disappear from the model picker.
        </p>
      </Modal>
    </div>
  )
}

export default function SettingsPage() {
  const addToast = useAppStore((s) => s.addToast)
  const theme = useAppStore((s) => s.theme)
  const toggleTheme = useAppStore((s) => s.toggleTheme)
  const model = useAppStore((s) => s.model)
  const fetchAvailableModels = useAppStore((s) => s.fetchAvailableModels)
  const availableModels = useAppStore((s) => s.availableModels)
  const { isResolved, authRequired, isAdmin } = useAuth()
  const canManageInstanceAi = !isResolved || !authRequired || isAdmin
  const isMac = typeof window !== 'undefined' && navigator.userAgent.includes('Mac')
  const [systemStats, setSystemStats] = useState<SystemStatsSummary | null>(null)
  const [profileText, setProfileText] = useState('')
  const [isSavingProfile, setIsSavingProfile] = useState(false)

  const [keyStatuses, setKeyStatuses] = useState<Record<string, KeyConnectionStatus>>({})
  const [providerDefs, setProviderDefs] = useState<ProviderDef[]>(DEFAULT_PROVIDER_DEFS)
  const [maskedKeys, setMaskedKeys] = useState<Record<string, string>>({})
  const [isRefreshingModels, setIsRefreshingModels] = useState(false)
  const [isImporting, setIsImporting] = useState(false)
  const importInputRef = useRef<HTMLInputElement | null>(null)

  const loadSystemStats = useCallback(() => {
    systemApi
      .stats()
      .then((stats) => setSystemStats(stats as SystemStatsSummary))
      .catch(console.error)
  }, [])

  const syncConfiguredMap = useCallback(
    (statuses: Record<string, KeyConnectionStatus>, explicitConfigured?: boolean) => {
      const boolMap = Object.fromEntries(
        Object.entries(statuses).map(([id, s]) => [id, s === 'connected'])
      )
      useAppStore.getState().setApiKeysConfigured(
        boolMap,
        typeof explicitConfigured === 'boolean'
          ? explicitConfigured || Object.values(boolMap).some(Boolean)
          : undefined
      )
    },
    []
  )

  const handleKeyStatusChange = useCallback(
    (providerId: string, status: KeyConnectionStatus) => {
      setKeyStatuses((prev) => {
        const updated = { ...prev, [providerId]: status }
        syncConfiguredMap(updated)
        return updated
      })
      void fetchAvailableModels()
    },
    [fetchAvailableModels, syncConfiguredMap]
  )

  useEffect(() => {
    configApi
      .getAvailableModels()
      .then((data) => {
        const res = data as { providers?: ProviderDef[] } | null
        if (res?.providers && res.providers.length > 0) setProviderDefs(res.providers)
      })
      .catch(() => {})

    configApi
      .get()
      .then((rawConfig) => {
        const config = (rawConfig || {}) as ConfigApiResponse
        const statuses: Record<string, KeyConnectionStatus> = {}
        if (config.api_keys_configured) {
          for (const [providerId, configured] of Object.entries(config.api_keys_configured)) {
            statuses[providerId] = configured ? 'connected' : 'disconnected'
          }
        }
        const masked: Record<string, string> = {}
        for (const def of DEFAULT_PROVIDER_DEFS) {
          const val = config[def.configKey]
          if (typeof val === 'string' && val) masked[def.id] = val
        }
        setMaskedKeys(masked)
        setKeyStatuses(statuses)
        syncConfiguredMap(statuses, config.api_key_configured)
      })
      .catch(() => {})

    void fetchAvailableModels()
    loadSystemStats()
    profileApi
      .get()
      .then((res) => setProfileText((res as { profileText?: string } | null)?.profileText || ''))
      .catch(console.error)
  }, [fetchAvailableModels, loadSystemStats, syncConfiguredMap])

  const handleSaveProfile = async () => {
    setIsSavingProfile(true)
    try {
      await profileApi.update(profileText)
      addToast({ type: 'success', message: 'Shadow memory updated' })
      loadSystemStats()
    } catch (err) {
      addToast({ type: 'error', message: errMsg(err, 'Failed to update shadow memory') })
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleRefreshModels = async () => {
    setIsRefreshingModels(true)
    try {
      const data = await useAppStore.getState().refreshModels()
      const errorEntries = Object.entries(data.errors || {})
      if (errorEntries.length > 0) {
        addToast({
          type: 'error',
          message: `Some catalogs failed to refresh: ${errorEntries.map(([id, msg]) => `${id}: ${msg}`).join('; ')}`,
        })
      } else {
        const total = (data.groups || []).reduce((sum, g) => sum + g.models.length, 0)
        addToast({ type: 'success', message: `Model catalog refreshed — ${total} models available` })
      }
    } catch (err) {
      addToast({ type: 'error', message: errMsg(err, 'Failed to refresh models') })
    } finally {
      setIsRefreshingModels(false)
    }
  }

  const handleClearCache = async () => {
    try {
      await systemApi.clearCache()
      addToast({ type: 'success', message: 'AI starter cache cleared successfully' })
      loadSystemStats()
    } catch (err) {
      addToast({ type: 'error', message: errMsg(err, 'Failed to clear cache') })
    }
  }

  const handleExportGuide = () => {
    const baseUrl = guideContentApi.exportUrl()
    const activeSlug = useKitStore.getState().activeKitSlug
    const exportUrl =
      activeSlug && !baseUrl.includes('kit=')
        ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}kit=${encodeURIComponent(activeSlug)}`
        : baseUrl
    window.open(exportUrl, '_blank')
  }

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    const kitsClient = (apiModule as { kitsApi?: typeof apiModule.kitsApi }).kitsApi
    if (!kitsClient) {
      addToast({ type: 'error', message: 'Kit import API is unavailable' })
      return
    }

    setIsImporting(true)
    try {
      const isZip = file.name.toLowerCase().endsWith('.zip')
      let res: { kit?: unknown; mode?: string }
      if (isZip) {
        res = await kitsClient.importBackupZip(file, 'copy')
      } else {
        const text = await file.text()
        let parsed: unknown
        try {
          parsed = JSON.parse(text)
        } catch {
          throw new Error('Invalid JSON file. Choose a valid .toolbox-kit.json or .toolbox-backup.zip.')
        }
        res = await kitsClient.importKitJson(parsed, 'update')
      }
      await useKitStore.getState().fetchKits()
      systemApi
        .stats()
        .then((stats) => setSystemStats(stats as SystemStatsSummary))
        .catch(() => {})
      const importedName = (res?.kit as { name?: string } | undefined)?.name || file.name
      addToast({
        type: 'success',
        message: `Imported "${importedName}"${res?.mode ? ` (${res.mode})` : ''}`,
      })
    } catch (err) {
      addToast({
        type: 'error',
        message: err instanceof Error && err.message ? err.message : 'Failed to import Kit or backup',
      })
    } finally {
      setIsImporting(false)
    }
  }

  const allModels = availableModels.flatMap((group) =>
    group.models.map((m) => ({
      ...m,
      providerColor: group.provider.color,
      providerName: group.provider.name,
    }))
  )
  const activeModelInfo = allModels.find((m) => m.id === model)

  const activeProviders = Object.entries(keyStatuses)
    .filter(([, s]) => s === 'connected')
    .map(([id]) => {
      const def = providerDefs.find((p) => p.id === id)
      return def?.name || id
    })

  return (
    <div className="page-wrapper" id="settings-page">
      <div className="page-header">
        <h1 className="page-title font-serif">Settings</h1>
        <p className="page-description">
          Configure instance authentication, AI providers, custom model endpoints, and data backups.
        </p>
      </div>

      <div className="settings-content">
        <AccountSecuritySection />
        <InstanceAdminSection />

        {/* API Keys Section (admin-managed when multi-user auth is active) */}
        {canManageInstanceAi && (
          <>
            <div className="settings-section">
              <h2 className="settings-section-title font-serif">AI Provider API Keys</h2>
              <p className="settings-section-desc">
                Configure API keys for AI-powered features. Add keys for one or more providers — models will appear based on which keys are configured.
              </p>

              {providerDefs.map((def) => (
                <ProviderKeySection
                  key={def.id}
                  providerId={def.id}
                  providerDef={def}
                  keyStatus={keyStatuses[def.id] || 'disconnected'}
                  maskedKey={maskedKeys[def.id] || ''}
                  onKeyStatusChange={handleKeyStatusChange}
                />
              ))}
            </div>

              <SectionRule />
            {/* Custom Endpoints (BYOM) */}
            <CustomEndpointsSection />
            <SectionRule />
            <AiSettingsSection />
          </>
        )}

        <UserByokSection />

        <McpSettingsSection />

        {/* AI Shadow Memory */}
        <div className="settings-section">
          <h2 className="settings-section-title font-serif">AI Shadow Memory</h2>
          <p className="settings-section-desc">
            The AI learns facts about you over time (e.g., &quot;Interviewing at Google in 2 weeks&quot;) to tailor its explanations. You can view or manually edit its memory here.
          </p>

          <textarea
            className="input settings-textarea"
            rows={5}
            value={profileText}
            onChange={(e) => setProfileText(e.target.value)}
            placeholder="No profile data learned yet. You can manually type facts about yourself here..."
          />
          <div className="settings-action-bar">
            <button
              className="btn btn-primary"
              onClick={() => void handleSaveProfile()}
              disabled={isSavingProfile}
            >
              {isSavingProfile ? 'Saving...' : 'Save Memory'}
            </button>
          </div>
        </div>

        <SectionRule />

        {/* Model Selection */}
        <div className="settings-section">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)' }}>
            <h2 className="settings-section-title font-serif">AI Model</h2>
            <button
              className="btn btn-secondary"
              id="refresh-models-btn"
              onClick={() => void handleRefreshModels()}
              disabled={isRefreshingModels}
              style={{ fontSize: 'var(--text-xs)' }}
            >
              <RefreshCw size={12} className={isRefreshingModels ? 'spin' : undefined} />
              {isRefreshingModels ? 'Refreshing...' : 'Refresh Models'}
            </button>
          </div>
          <p className="settings-section-desc">
            One model powers every AI feature — chat, whiteboard reviews, Feynman feedback, and flashcard
            generation. Catalogs sync with each provider&apos;s latest releases; only the newest generation of
            each family is shown.
          </p>

          {allModels.length === 0 ? (
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-tertiary)', fontStyle: 'italic', marginTop: 'var(--space-3)' }}>
              No models available yet. Add an API key or a custom endpoint above to unlock AI features.
            </p>
          ) : (
            <div className="active-model-card" id="active-model-card">
              <span
                className="model-trigger-dot"
                style={{
                  width: 10,
                  height: 10,
                  background: activeModelInfo ? 'var(--color-success)' : 'var(--color-text-tertiary)',
                }}
              />
              <div className="active-model-card-info">
                <div className="active-model-card-name">
                  {activeModelInfo?.name ?? model}
                  {activeModelInfo?.family && (
                    <span
                      className="model-trigger-family"
                      style={{ color: 'var(--color-text-secondary)', borderColor: 'var(--color-border)' }}
                    >
                      {activeModelInfo.family}
                    </span>
                  )}
                </div>
                <div className="active-model-card-desc">
                  {activeModelInfo
                    ? `${activeModelInfo.providerName}${activeModelInfo.description ? ` — ${activeModelInfo.description}` : ''}`
                    : 'This model is no longer available — pick another one.'}
                </div>
              </div>
              <ModelPicker variant="settings" />
            </div>
          )}
        </div>

        <SectionRule />

        {/* Appearance & Design System */}
        <div className="settings-section">
          <h2 className="settings-section-title font-serif">Appearance</h2>
          <p className="settings-section-desc">
            Toggle between Warm Charcoal dark mode and Warm Paper light mode.
          </p>

          <button
            className="btn btn-secondary"
            onClick={toggleTheme}
            id="settings-theme-toggle"
            style={{ marginTop: 'var(--space-3)' }}
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            {theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          </button>
          <p className="settings-help" style={{ marginTop: 'var(--space-2)' }}>
            You can also toggle with{' '}
            <kbd style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', background: 'var(--color-bg-hover)', padding: '1px 4px', borderRadius: '3px', border: '1px solid var(--color-border)' }}>
              {isMac ? '⌘⇧L' : 'Ctrl+Shift+L'}
            </kbd>
          </p>

          <Link
            to="/design-system"
            data-testid="settings-design-system-link"
            className="mt-4 rounded-xl border border-outline-variant bg-surface-container-low hover:bg-surface-container p-4 flex items-center justify-between gap-3 transition"
          >
            <div className="flex items-start gap-3 min-w-0">
              <span className="w-9 h-9 rounded-lg border border-outline-variant bg-surface-container-high text-on-surface flex items-center justify-center shrink-0">
                <Blocks size={16} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-serif font-semibold text-on-surface">
                  Component Library &amp; Design System
                </div>
                <div className="text-xs text-on-surface-variant mt-0.5">
                  Inspect Tactile Notebook &amp; Precision Hardware tokens and interactive UI primitives
                </div>
              </div>
            </div>
            <ArrowRight size={16} className="text-on-surface-variant shrink-0" />
          </Link>
        </div>

        <SectionRule />

        {/* System Diagnostics */}
        <div className="settings-section">
          <h2 className="settings-section-title font-serif">System Diagnostics</h2>
          <p className="settings-section-desc">
            View database statistics and clear caches.
          </p>

          {systemStats && (
            <div className="settings-stats-grid">
              {(
                [
                  ['Guide Sections', systemStats.guideCount],
                  ['Flashcards', systemStats.flashcardsCount],
                  ['Whiteboards', systemStats.boardsCount],
                  ['Cached AI Starters', systemStats.cachedStartersCount],
                ] as const
              ).map(([label, val]) => (
                <div key={label} className="stat-card">
                  <div className="stat-card-label">{label}</div>
                  <div className="stat-card-value tabular-nums">{val}</div>
                </div>
              ))}
            </div>
          )}

          <button
            className="btn btn-secondary"
            onClick={() => void handleClearCache()}
          >
            Clear AI Starter Caches
          </button>
        </div>

        <SectionRule />

        {/* Data Management */}
        <div className="settings-section">
          <h2 className="settings-section-title font-serif">Data Management</h2>
          <p className="settings-section-desc">
            Export Guide notes as Markdown, import portable Kits or personal backups, or download an instance database snapshot.
          </p>

          <input
            ref={importInputRef}
            type="file"
            accept=".json,.zip"
            aria-label="Import Kit or Backup file"
            style={{ display: 'none' }}
            onChange={(e) => void handleImportFile(e)}
          />

          <div className="data-management-buttons" style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" onClick={handleExportGuide}>
              <Download size={14} />
              Export Guide (.md)
            </button>
            <button
              className="btn btn-secondary"
              id="import-data-btn"
              disabled={isImporting}
              onClick={() => importInputRef.current?.click()}
            >
              <Upload size={14} />
              {isImporting ? 'Importing...' : 'Import Kit / Backup (.json, .zip)'}
            </button>
            {canManageInstanceAi && (
              <button
                className="btn btn-secondary"
                id="export-data-btn"
                onClick={() => window.open(systemApi.exportDbUrl(), '_blank')}
              >
                <Download size={14} />
                Export Instance DB (.db)
              </button>
            )}
          </div>
          <p className="settings-help" style={{ marginTop: 'var(--space-3)' }}>
            Guide notes export as a unified Markdown document. Kit skeletons (<code>.toolbox-kit.json</code>) and personal backups (<code>.toolbox-backup.zip</code>) import into your Study Library.
            {canManageInstanceAi ? ' Instance administrators can also export the full SQLite database (.db).' : ''}
          </p>
        </div>

        <SectionRule />

        {/* Keyboard Shortcuts */}
        <div className="settings-section">
          <h2 className="settings-section-title font-serif">Keyboard Shortcuts</h2>
          <p className="settings-section-desc">
            Boost your workflow with these shortcuts.
          </p>

          <div className="shortcut-list">
            {SHORTCUT_SECTIONS.map((section) =>
              section.items.map((item) => {
                const formattedKeys = item.keys
                  .map((k) => formatShortcutKey(k, isMac))
                  .join(isMac && item.keys[0] === '⌘' ? '' : '+')
                return (
                  <div key={`${section.category}-${item.label}`} className="shortcut-item">
                    <span className="shortcut-desc">{item.label}</span>
                    <kbd className="shortcut-key">{formattedKeys}</kbd>
                  </div>
                )
              }),
            )}
          </div>
        </div>

        <SectionRule />

        {/* About */}
        <div className="settings-section">
          <h2 className="settings-section-title font-serif">About</h2>
          <p className="settings-section-desc">
            Toolbox is a self-hosted, multi-domain active learning and mastery platform.
          </p>

          <div className="flex-column" style={{ gap: 'var(--space-2)' }}>
            {[
              ['Version', import.meta.env.VITE_APP_VERSION || 'Unknown'],
              ['Storage', 'SQLite (local)'],
              ['AI Providers', activeProviders.length > 0 ? activeProviders.join(', ') : 'None configured'],
              ['Active Model', model],
            ].map(([label, value]) => (
              <div key={label} className="about-list-item">
                <span>{label}</span>
                <span className="about-list-value">{value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
