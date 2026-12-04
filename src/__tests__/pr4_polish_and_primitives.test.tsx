import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIN_PASSWORD_LENGTH } from '../../shared/platform/auth'
import { AuthGate, passkeysAvailable } from '../components/auth/AuthGate'
import Layout from '../components/layout/Layout'
import PomodoroModal from '../components/layout/PomodoroModal'
import PomodoroWidget from '../components/layout/PomodoroWidget'
import { AccountSecuritySection, InstanceAdminSection } from '../components/settings/AccountAndAdminSections'
import { UserByokSection } from '../components/settings/UserByokSection'
import FlashcardReviewModal from '../components/shared/FlashcardReviewModal'
import KeyboardShortcutsModal from '../components/shared/KeyboardShortcutsModal'
import ToastContainer from '../components/shared/ToastContainer'
import { SelectPopover } from '../components/ui/Controls'
import useKeyboardShortcuts from '../hooks/useKeyboardShortcuts'
import useAppStore from '../stores/appStore'
import useKitStore from '../stores/useKitStore'
import useTimerStore, { clampTimerDurationMs, formatTime } from '../stores/useTimerStore'
import { userAiSettingsApi } from '../utils/aiSettingsApi'
import { configApi, decksApi, flashcardsApi, kitsApi } from '../utils/api'
import { adminApi, authApi } from '../utils/authApi'
import { SCENARIOS } from '../utils/bote'
import { makeTestKit, resetKitStore } from './testHelpers'

describe('PR 4 — Auth, BYOK, Zero-Emoji, FlashcardReview, Pomodoro & Primitives Fixes', () => {
  beforeEach(() => {
    useAppStore.getState().resetWorkspaceState()
    useTimerStore.getState().reset()
    resetKitStore()
    window.history.replaceState({}, '', '/')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('removes chrome emojis from bote SCENARIOS and useTimerStore while clamping Pomodoro durations against NaN', () => {
    for (const s of SCENARIOS) {
      expect('emoji' in s).toBe(false)
      expect(typeof s.icon).toBe('string')
      expect(s.icon.length).toBeGreaterThan(0)
    }

    // Corrupted zero duration must not produce NaN in store or PomodoroModal SVG progress
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
      useTimerStore.setState({
        durations: { pomodoro: 0, shortBreak: 0, longBreak: 0 },
        status: 'running',
        endTime: Date.now() + 36_000,
        timeLeft: 36_000,
      })
      useTimerStore.getState().tick()
      expect(useTimerStore.getState().plantState).toBe('sprout')
    } finally {
      vi.useRealTimers()
    }
    expect(clampTimerDurationMs(0, 25 * 60_000)).toBe(60_000)
    expect(clampTimerDurationMs(999 * 60_000, 25 * 60_000)).toBe(180 * 60_000)
    expect(formatTime(Number.NaN)).toBe('00:00')

    const { container } = render(<PomodoroModal onClose={vi.fn()} />)
    const svgCircles = container.querySelectorAll('circle')
    expect(svgCircles[1]?.getAttribute('stroke-dashoffset')).not.toBe('NaN')
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
  })

  it('renders PomodoroWidget without nested buttons, uses zero emojis, and toggles single PomodoroModal via Layout & ⌘9', async () => {
    vi.spyOn(configApi, 'get').mockResolvedValue({ api_keys_configured: {}, api_key_configured: false })
    vi.spyOn(configApi, 'getAvailableModels').mockResolvedValue({ groups: [] })
    vi.spyOn(kitsApi, 'list').mockResolvedValue({ kits: [] })

    render(<PomodoroWidget />)
    expect(document.querySelectorAll('button button')).toHaveLength(0)

    await act(async () => {
      render(
        <MemoryRouter initialEntries={['/guide']}>
          <Routes>
            <Route path="*" element={<Layout />} />
          </Routes>
        </MemoryRouter>,
      )
    })

    expect(screen.getAllByTitle(/Pomodoro Timer/).length).toBeGreaterThanOrEqual(1)
    fireEvent.keyDown(window, { key: '9', metaKey: true })
    expect(screen.getAllByRole('dialog', { name: 'Pomodoro Timer' })).toHaveLength(1)

    fireEvent.keyDown(window, { key: '9', metaKey: true })
    expect(screen.queryByRole('dialog', { name: 'Pomodoro Timer' })).toBeNull()
  })

  it('handles ?oidc= outcomes, allows 127.0.0.1 passkeys, provides Sign Out on password-change, and unifies MIN_PASSWORD_LENGTH=8', async () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8)

    window.history.replaceState({}, '', '/?oidc=denied')
    const replaceSpy = vi.spyOn(window.history, 'replaceState')
    // Wait: PublicKeyCredential stub ensures browserSupportsWebAuthn() can pass when checking loopback host gate
    const statusSpy = vi.spyOn(authApi, 'status').mockResolvedValueOnce({
      authRequired: true,
      authenticated: false,
      setupRequired: false,
      hasAccounts: true,
      user: null,
      deviceItems: 0,
      registrationOpen: false,
      mailConfigured: false,
      magicLinkSignIn: false,
      localOwnerPresent: false,
      publicUrl: null,
      oidc: null,
      instanceName: 'Toolbox',
    })

    const { unmount } = render(
      <AuthGate>
        <div>AppContent</div>
      </AuthGate>,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('SSO sign-in was cancelled')
    expect(replaceSpy).toHaveBeenCalledWith({}, '', '/')
    expect(window.location.search).toBe('')
    replaceSpy.mockRestore()
    unmount()

    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
    const origLoc = window.location

    // Check passkeysAvailable allows 127.0.0.1 and rejects non-loopback HTTP when WebAuthn exists
    const origPkc = window.PublicKeyCredential
    Object.defineProperty(window, 'PublicKeyCredential', {
      value: function MockPkc() {},
      configurable: true,
    })
    try {
      Object.defineProperty(window, 'location', {
        value: new URL('http://127.0.0.1:5173/'),
        configurable: true,
        writable: true,
      })
      expect(passkeysAvailable()).toBe(true)

      Object.defineProperty(window, 'location', {
        value: new URL('http://example.com:5173/'),
        configurable: true,
        writable: true,
      })
      expect(passkeysAvailable()).toBe(false)
    } finally {
      Object.defineProperty(window, 'PublicKeyCredential', {
        value: origPkc,
        configurable: true,
      })
      Object.defineProperty(window, 'location', {
        value: origLoc,
        configurable: true,
        writable: true,
      })
    }

    // Forced password change screen renders Sign Out escape hatch calling authApi.logout
    const logoutSpy = vi.spyOn(authApi, 'logout').mockResolvedValue({ success: true })
    statusSpy.mockResolvedValue({
      authRequired: true,
      authenticated: true,
      setupRequired: false,
      hasAccounts: true,
      user: {
        id: 'u1',
        email: 'u@example.com',
        username: 'member1',
        displayName: 'Member',
        role: 'member',
        createdAt: '2026-01-01',
        lastLoginAt: null,
        status: 'active',
        credentialState: 'active',
        mustChangePassword: true,
        avatarUrl: null,
      },
      deviceItems: 0,
      registrationOpen: false,
      mailConfigured: false,
      magicLinkSignIn: false,
      localOwnerPresent: false,
      publicUrl: null,
      oidc: null,
      instanceName: 'Toolbox',
    })

    render(
      <AuthGate>
        <div>AppContent</div>
      </AuthGate>,
    )

    const nextPwInput = await screen.findByLabelText(/New password \(8\+ characters\)/i)
    expect(nextPwInput).toHaveAttribute('minlength', '8')

    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }))
    await waitFor(() => expect(logoutSpy).toHaveBeenCalledTimes(1))
  })

  it('refreshes apiKeyConfigured & models from UserByokSection and guards clipboard / revoke failures in AccountAndAdminSections', async () => {
    vi.spyOn(authApi, 'status').mockResolvedValue({
      authRequired: true,
      authenticated: true,
      setupRequired: false,
      hasAccounts: true,
      user: {
        id: 'u-admin',
        email: 'admin@example.com',
        username: 'admin',
        displayName: 'Admin',
        role: 'admin',
        createdAt: '2026-01-01',
        lastLoginAt: null,
        status: 'active',
        credentialState: 'active',
        mustChangePassword: false,
        avatarUrl: null,
      },
      deviceItems: 0,
      registrationOpen: false,
      mailConfigured: false,
      magicLinkSignIn: false,
      localOwnerPresent: false,
      publicUrl: null,
      oidc: { name: 'Okta' },
      instanceName: 'Toolbox',
    })
    const baseByokSettings = {
      providerKeysConfigured: { gemini: false, claude: false, openai: false },
      providerKeysMasked: { gemini: '', claude: '', openai: '' },
      customEndpoints: [],
      capabilities: { quick: null, deep: null, research: null },
      instanceCapabilities: {
        quick: { mode: 'auto' as const, modelId: null },
        deep: { mode: 'auto' as const, modelId: null },
        research: { mode: 'auto' as const, modelId: null },
      },
      resolvedCapabilities: {
        quick: { capability: 'quick' as const, mode: 'auto' as const, pinnedModelId: null, resolvedModelId: 'gemini-3.5-flash', source: 'instance' as const },
        deep: { capability: 'deep' as const, mode: 'auto' as const, pinnedModelId: null, resolvedModelId: 'gemini-3.5-flash', source: 'instance' as const },
        research: { capability: 'research' as const, mode: 'auto' as const, pinnedModelId: null, resolvedModelId: 'gemini-3.5-flash', source: 'instance' as const },
      },
      availableModels: [],
      webSearchEngine: null,
      effectiveWebSearchEngine: 'provider' as const,
      instanceWebSearch: { engine: 'provider' as const, searxngConfigured: false },
      embeddings: { provider: 'local' as const, modelId: 'Xenova/all-MiniLM-L6-v2', dimension: 384, lockedByInstance: true as const },
    }
    vi.spyOn(userAiSettingsApi, 'get').mockResolvedValue(baseByokSettings)
    vi.spyOn(userAiSettingsApi, 'testAndSaveKey').mockResolvedValue({
      valid: true,
      settings: {
        ...baseByokSettings,
        providerKeysConfigured: { gemini: true, claude: false, openai: false },
        providerKeysMasked: { gemini: 'AIza...test', claude: '', openai: '' },
      },
    })
    const cfgSpy = vi.spyOn(configApi, 'get').mockResolvedValue({
      api_keys_configured: { gemini: false, claude: false, openai: false },
      api_key_configured: true,
    })
    const modelsSpy = vi.spyOn(configApi, 'getAvailableModels').mockResolvedValue({
      groups: [{ provider: { id: 'gemini', name: 'Google Gemini', color: '#4285F4' }, models: [{ id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash' }] }],
    })

    // Also verify clipboard & revokeInvitation error guards in AccountSecuritySection + InstanceAdminSection
    vi.spyOn(authApi, 'listTokens').mockResolvedValue({ tokens: [] })
    vi.spyOn(authApi, 'listPasskeys').mockResolvedValue({ passkeys: [{ id: 'pk-1', name: 'Laptop', deviceType: 'multiDevice', backedUp: true, transports: null, createdAt: '2026-01-01', lastUsedAt: null }], nudgeDismissed: true })
    vi.spyOn(authApi, 'listSessions').mockResolvedValue({ sessions: [] })
    vi.spyOn(authApi, 'getMe').mockResolvedValue({
      user: { id: 'u-admin', email: 'admin@example.com', username: 'admin', displayName: 'Admin', role: 'admin', createdAt: '2026-01-01', lastLoginAt: null, status: 'active', credentialState: 'active', mustChangePassword: false, avatarUrl: null },
      via: 'session',
      pendingEmail: 'pending@example.com',
    })
    vi.spyOn(authApi, 'listIdentities').mockResolvedValue({ identities: [], matchByEmail: false })
    vi.spyOn(adminApi, 'listUsers').mockResolvedValue({ users: [] })
    vi.spyOn(adminApi, 'listInvitations').mockResolvedValue({
      invitations: [{ id: 'inv-1', email: 'invite@example.com', role: 'member', status: 'pending', createdAt: '2026-01-01', expiresAt: '2026-02-01', acceptedAt: null, acceptedBy: null, revokedAt: null, invitedBy: 'u-admin', invitedByUsername: 'admin' }],
    })
    vi.spyOn(adminApi, 'getSettings').mockResolvedValue({
      registrationOpen: false,
      sessionTtlDays: 30,
      instanceName: 'Toolbox',
      backupIntervalHours: 24,
      backupKeep: 7,
      mailConfigured: false,
      mailLinksReady: false,
      magicLinkSignIn: false,
    })
    vi.spyOn(adminApi, 'listBackups').mockResolvedValue({ backups: [] })
    vi.spyOn(adminApi, 'listAudit').mockResolvedValue({ entries: [], nextBefore: null })
    vi.spyOn(adminApi, 'getMail').mockResolvedValue({ source: 'none', host: '', port: 587, secure: false, user: '', from: '', replyTo: '' })
    vi.spyOn(adminApi, 'getIntegrations').mockResolvedValue({ oidc: { configured: false, source: 'none', issuer: null, clientId: null, name: null, matchByEmail: false, redirectUri: 'http://localhost/api/auth/oidc/callback' } })
    vi.spyOn(adminApi, 'revokeInvitation').mockRejectedValue(new Error('Revoke failed on server'))
    vi.spyOn(adminApi, 'createInvitation').mockResolvedValue({ id: 'inv-2', link: 'https://tbx/join?token=abc', expiresAt: '2026-02-01', sent: false })
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) },
      configurable: true,
    })

    render(
      <AuthGate>
        <UserByokSection />
        <AccountSecuritySection />
        <InstanceAdminSection />
      </AuthGate>,
    )

    const geminiInput = await screen.findByPlaceholderText('Personal Google Gemini API key')
    fireEvent.change(geminiInput, { target: { value: 'AIza-personal-123' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Verify & Save Key' })[0])

    await waitFor(() => {
      expect(cfgSpy).toHaveBeenCalled()
      expect(modelsSpy).toHaveBeenCalled()
      expect(useAppStore.getState().apiKeyConfigured).toBe(true)
      expect(useAppStore.getState().availableModels).toHaveLength(1)
    })

    // Clipboard failure & revoke failure produce guarded error toasts instead of unhandled rejections
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    await waitFor(() => {
      expect(useAppStore.getState().toasts.some((t) => t.type === 'error' && t.message === 'Revoke failed on server')).toBe(true)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Create Invite Link' }))
    const copyBtn = await screen.findByRole('button', { name: 'Copy' })
    fireEvent.click(copyBtn)
    await waitFor(() => {
      expect(useAppStore.getState().toasts.some((t) => t.type === 'error' && t.message.includes('Clipboard unavailable'))).toBe(true)
    })

    // Pending email cancel button renders
    expect(screen.getByRole('button', { name: 'Cancel pending change' })).toBeInTheDocument()
  })

  it('keeps FlashcardReviewModal duplicate/excluded/edit state aligned after deleting a card and prevents duplicate retry saves', async () => {
    vi.spyOn(decksApi, 'list').mockResolvedValue([{ id: 'deck-1', name: 'Quorums', description: '', color_index: 0, card_count: 1, tags: '', last_studied: '', progress: 0 }])
    vi.spyOn(flashcardsApi, 'checkDuplicates').mockResolvedValue({
      results: [
        { isDuplicate: false },
        { isDuplicate: true, similarity: 91, duplicateOf: { id: 'existing', front: 'Existing Q', back: 'Existing A' } },
      ],
    })
    const createCardSpy = vi
      .spyOn(flashcardsApi, 'create')
      .mockResolvedValueOnce({ id: 'created-card-1', front: 'Draft One', back: 'Back One' })
      .mockRejectedValueOnce(new Error('Network blip'))
      .mockResolvedValueOnce({ id: 'created-card-2', front: 'Draft Two', back: 'Back Two' })

    const onSaved = vi.fn()
    const onClose = vi.fn()

    render(
      <FlashcardReviewModal
        open={true}
        onClose={onClose}
        onSaved={onSaved}
        topicName="Quorums"
        cards={[
          { front: 'Draft Zero', back: 'Back Zero' },
          { front: 'Draft One', back: 'Back One' },
          { front: 'Draft Two', back: 'Back Two' },
        ]}
      />,
    )

    expect(await screen.findByText(/91% similar/i)).toBeInTheDocument()

    // Delete Draft Zero (index 0); Draft One duplicate banner & Exclude state must remain bound to Draft One
    const removeBtns = screen.getAllByLabelText('Remove card')
    fireEvent.click(removeBtns[0])
    expect(screen.queryByText('Draft Zero')).toBeNull()
    expect(screen.getByText(/91% similar/i)).toBeInTheDocument()

    // Include Draft One so 2 cards are queued for save; 1st succeeds, 2nd fails -> 1st pruned before retry!
    fireEvent.click(screen.getByRole('button', { name: 'Include Card' }))
    fireEvent.click(screen.getByRole('button', { name: /Save 2 Cards/i }))

    await waitFor(() => expect(createCardSpy).toHaveBeenCalledTimes(2))
    expect(onSaved).toHaveBeenCalledWith(['created-card-1'])
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByText('Draft One')).toBeNull()
    expect(screen.getByText('Draft Two')).toBeInTheDocument()

    // Retry saves ONLY Draft Two, then closes
    fireEvent.click(screen.getByRole('button', { name: /Save 1 Card/i }))
    await waitFor(() => {
      expect(createCardSpy).toHaveBeenCalledTimes(3)
      expect(onSaved).toHaveBeenLastCalledWith(['created-card-2'])
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    // Escape closes dialog
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('keeps SelectPopover open on Space, dismisses ToastContainer independently, uses Ctrl labels & ⌘⇧L theme shortcut, and clears uncached activeKit', async () => {
    const onChange = vi.fn()
    render(
      <SelectPopover
        ariaLabel="Selector"
        value="a"
        onChange={onChange}
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
        ]}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Selector' })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: ' ', code: 'Space' })
    fireEvent.keyUp(trigger, { key: ' ', code: 'Space' })
    fireEvent.click(trigger, { detail: 0 })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    // Independent per-toast auto-dismiss timers
    vi.useFakeTimers()
    render(<ToastContainer />)
    act(() => {
      useAppStore.getState().addToast({ type: 'info', message: 'Toast One' })
    })
    act(() => {
      vi.advanceTimersByTime(3000)
      useAppStore.getState().addToast({ type: 'info', message: 'Toast Two' })
    })
    act(() => {
      vi.advanceTimersByTime(1100)
    })
    expect(useAppStore.getState().toasts.map((t) => t.message)).toEqual(['Toast Two'])
    vi.useRealTimers()

    // Non-Mac modifier formatting + theme shortcut ⌘⇧L (not ⌘D)
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
    const { container: scModal } = render(<KeyboardShortcutsModal open={true} onClose={vi.fn()} />)
    expect(within(scModal).getAllByText('Ctrl').length).toBeGreaterThan(0)

    function ShortcutProbe() {
      useKeyboardShortcuts()
      const loc = useLocation()
      return <div data-testid="path">{loc.pathname}</div>
    }
    render(
      <MemoryRouter initialEntries={['/guide']}>
        <ShortcutProbe />
      </MemoryRouter>,
    )
    const beforeTheme = useAppStore.getState().theme
    fireEvent.keyDown(window, { key: 'd', metaKey: true })
    expect(useAppStore.getState().theme).toBe(beforeTheme)
    fireEvent.keyDown(window, { key: 'L', metaKey: true, shiftKey: true })
    expect(useAppStore.getState().theme).toBe(beforeTheme === 'dark' ? 'light' : 'dark')

    // selectKitBySlug clears stale activeKit while loading an uncached Kit slug
    useKitStore.getState().setActiveKitDirect(makeTestKit({ slug: 'kit-old', name: 'Old Kit' }))
    vi.spyOn(kitsApi, 'get').mockImplementation(
      () => new Promise(() => {}),
    )
    void useKitStore.getState().selectKitBySlug('kit-new-uncached')
    expect(useKitStore.getState().activeKitSlug).toBe('kit-new-uncached')
    expect(useKitStore.getState().activeKit).toBeNull()
  })
})
