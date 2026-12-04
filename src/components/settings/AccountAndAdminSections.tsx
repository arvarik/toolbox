import React, { useCallback, useEffect, useState } from "react";
import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from "@simplewebauthn/browser";
import {
  Check,
  Copy,
  Database,
  KeyRound,
  Link2,
  LogOut,
  Mail,
  Pencil,
  Plus,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { MIN_PASSWORD_LENGTH } from "../../../shared/platform/auth.ts";
import useAppStore from "../../stores/appStore";
import {
  adminApi,
  authApi,
  type AdminSettingsResponse,
  type AdminUserItem,
  type ApiTokenItem,
  type AuditLogEntry,
  type BackupItem,
  type IdentityItem,
  type IntegrationsResponse,
  type InvitationItem,
  type MailConfigResponse,
  type PasskeyItem,
  type SessionItem,
} from "../../utils/authApi.ts";
import { passkeysAvailable, useAuth } from "../auth/AuthGate.tsx";

const errMessage = (err: unknown, fallback: string) =>
  err instanceof Error ? err.message : fallback;

/** Runs fn and shows any failure as an error toast (the fallback text for a non-Error). */
async function runGuarded(fallback: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    useAppStore.getState().addToast({ type: "error", message: errMessage(err, fallback) });
  }
}

async function copyTextSafe(text: string, successMessage: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) {
      throw new Error("Clipboard unavailable");
    }
    await navigator.clipboard.writeText(text);
    useAppStore.getState().addToast({ type: "info", message: successMessage });
    return true;
  } catch {
    useAppStore.getState().addToast({
      type: "error",
      message: "Clipboard unavailable in this browser",
    });
    return false;
  }
}

export function AccountSecuritySection() {
  const { user, status, authRequired, localOwnerPresent, isResolved, beginSetup, logout, refresh } =
    useAuth();
  const addToast = useAppStore((s) => s.addToast);

  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [identities, setIdentities] = useState<IdentityItem[]>([]);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  const [profileDisplayName, setProfileDisplayName] = useState("");
  const [profileUsername, setProfileUsername] = useState("");
  const [profileEmail, setProfileEmail] = useState("");
  const [profileConfirmPassword, setProfileConfirmPassword] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  const [renamingPasskeyId, setRenamingPasskeyId] = useState<string | null>(null);
  const [renamePasskeyValue, setRenamePasskeyValue] = useState("");

  const [oidcConfirmPassword, setOidcConfirmPassword] = useState("");
  const [oidcBusy, setOidcBusy] = useState(false);

  const [tokenName, setTokenName] = useState("");
  const [tokenReadOnly, setTokenReadOnly] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);

  const loadAccountData = useCallback(async () => {
    if (!isResolved || !authRequired || !user) return;
    try {
      const [tokRes, pkRes, sessRes, meRes, idRes] = await Promise.all([
        authApi.listTokens(),
        authApi.listPasskeys(),
        authApi.listSessions(),
        typeof authApi.getMe === "function" ? authApi.getMe().catch(() => null) : Promise.resolve(null),
        typeof authApi.listIdentities === "function"
          ? authApi.listIdentities().catch(() => null)
          : Promise.resolve(null),
      ]);
      setTokens(tokRes.tokens.filter((t) => !t.revokedAt));
      setPasskeys(pkRes.passkeys);
      setSessions(sessRes.sessions);
      if (meRes) {
        setPendingEmail(meRes.pendingEmail);
      }
      if (idRes) {
        setIdentities(idRes.identities);
      }
    } catch {
      // Ignore transient load failures
    }
  }, [isResolved, authRequired, user]);

  useEffect(() => {
    if (!user) return;
    setProfileDisplayName(user.displayName ?? "");
    setProfileUsername(user.username);
    setProfileEmail(user.email);
  }, [user]);

  useEffect(() => {
    void loadAccountData();
  }, [loadAccountData]);

  if (!isResolved) return null;

  if (!authRequired && localOwnerPresent) {
    return (
      <>
        <div className="settings-section" id="account-security-section">
          <h2 className="settings-section-title">Account & Multi-User Mode</h2>
          <p className="settings-section-desc">
            This Toolbox instance is running in local single-user mode. Secure it
            with an administrator account to enable sign-in, Passkeys, personal{" "}
            <code>tbk_</code> API tokens, and multi-user invitations — keeping
            100% of your existing study data.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            id="secure-instance-btn"
            onClick={beginSetup}
          >
            <ShieldCheck size={14} />
            Secure This Instance
          </button>
        </div>
        <div className="divider-h" style={{ margin: "var(--space-6) 0" }} />
      </>
    );
  }

  if (!authRequired || !user) return null;

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenName.trim()) return;
    await runGuarded("Could not create token", async () => {
      const created = await authApi.createToken({
        name: tokenName.trim(),
        readOnly: tokenReadOnly,
      });
      setRevealedToken(created.token);
      setTokenName("");
      setTokenReadOnly(false);
      await loadAccountData();
      addToast({ type: "success", message: "Personal API token created" });
    });
  };

  const handleRevokeToken = (id: string) =>
    runGuarded("Could not revoke token", async () => {
      await authApi.revokeToken(id);
      await loadAccountData();
      addToast({ type: "info", message: "API token revoked" });
    });

  const handleAddPasskey = async () => {
    try {
      const { ceremonyId, options } = await authApi.passkeyRegisterOptions();
      const response = await startRegistration({
        optionsJSON: options as PublicKeyCredentialCreationOptionsJSON,
      });
      await authApi.passkeyRegisterVerify({ ceremonyId, response });
      await loadAccountData();
      addToast({ type: "success", message: "Passkey registered" });
    } catch (err) {
      if (err instanceof Error && err.name === "NotAllowedError") return;
      addToast({ type: "error", message: errMessage(err, "Passkey setup failed") });
    }
  };

  const handleDeletePasskey = (id: string) =>
    runGuarded("Could not remove passkey", async () => {
      await authApi.deletePasskey(id);
      await loadAccountData();
      addToast({ type: "info", message: "Passkey removed" });
    });

  const handleSavePasskeyName = async (id: string) => {
    const trimmed = renamePasskeyValue.trim();
    if (!trimmed) return;
    await runGuarded("Could not rename passkey", async () => {
      await authApi.renamePasskey(id, trimmed);
      setRenamingPasskeyId(null);
      setRenamePasskeyValue("");
      await loadAccountData();
      addToast({ type: "success", message: "Passkey renamed" });
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const emailChanged =
      profileEmail.trim().toLowerCase() !== user.email.trim().toLowerCase();
    setSavingProfile(true);
    try {
      await runGuarded("Could not update profile", async () => {
        const res = await authApi.updateProfile({
          displayName: profileDisplayName.trim() || null,
          username: profileUsername.trim(),
          ...(emailChanged ? { email: profileEmail.trim() } : {}),
          ...(emailChanged ? { currentPassword: profileConfirmPassword } : {}),
        });
        setProfileConfirmPassword("");
        setPendingEmail(res.pendingEmail);
        await refresh();
        addToast({
          type: "success",
          message: res.pendingEmail
            ? `Confirmation sent to ${res.pendingEmail}`
            : "Profile updated",
        });
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCancelEmailChange = () =>
    runGuarded("Could not cancel email change", async () => {
      await authApi.cancelEmailChange();
      setPendingEmail(null);
      addToast({ type: "info", message: "Pending email change cancelled" });
    });

  const handleLinkOidc = async () => {
    if (!oidcConfirmPassword) {
      addToast({ type: "error", message: "Enter your password to link SSO" });
      return;
    }
    setOidcBusy(true);
    try {
      await runGuarded("Could not start SSO link", async () => {
        const { url } = await authApi.startOidcLink(oidcConfirmPassword);
        window.location.assign(url);
      });
    } finally {
      setOidcBusy(false);
    }
  };

  const handleUnlinkIdentity = async (id: string) => {
    if (!oidcConfirmPassword) {
      addToast({ type: "error", message: "Enter your password to unlink SSO" });
      return;
    }
    setOidcBusy(true);
    try {
      await runGuarded("Could not unlink SSO identity", async () => {
        await authApi.unlinkIdentity(id, oidcConfirmPassword);
        setOidcConfirmPassword("");
        await loadAccountData();
        addToast({ type: "info", message: "SSO identity unlinked" });
      });
    } finally {
      setOidcBusy(false);
    }
  };

  const emailChanged =
    profileEmail.trim().toLowerCase() !== user.email.trim().toLowerCase();

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setChangingPassword(true);
    try {
      await runGuarded("Could not change password", async () => {
        await authApi.changePassword({ currentPassword, newPassword });
        setCurrentPassword("");
        setNewPassword("");
        await refresh();
        addToast({ type: "success", message: "Password updated" });
      });
    } finally {
      setChangingPassword(false);
    }
  };

  const handleRevokeOtherSessions = () =>
    runGuarded("Failed to revoke sessions", async () => {
      const { revoked } = await authApi.revokeOtherSessions();
      await loadAccountData();
      addToast({
        type: "info",
        message: `Signed out ${revoked} other session${revoked === 1 ? "" : "s"}`,
      });
    });

  return (
    <>
      <div className="settings-section space-y-5" id="account-security-section">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="settings-section-title">Account & Security</h2>
            <p className="settings-section-desc">
              Signed in as <strong>{user.displayName || user.username}</strong> (
              <code>@{user.username}</code> · {user.role}).
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void logout()}
          >
            <LogOut size={14} />
            Sign Out
          </button>
        </div>

        {/* Profile & Email */}
        <form
          onSubmit={handleSaveProfile}
          className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3"
        >
          <div className="text-sm font-medium text-on-surface">
            Profile & Email
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              className="input"
              aria-label="Display name"
              placeholder="Display name"
              value={profileDisplayName}
              onChange={(e) => setProfileDisplayName(e.target.value)}
            />
            <input
              type="text"
              required
              className="input"
              aria-label="Username"
              placeholder="Username"
              value={profileUsername}
              onChange={(e) => setProfileUsername(e.target.value)}
            />
            <input
              type="email"
              required
              className="input"
              aria-label="Email address"
              placeholder="Email address"
              value={profileEmail}
              onChange={(e) => setProfileEmail(e.target.value)}
            />
          </div>
          {emailChanged && (
            <input
              type="password"
              required
              autoComplete="current-password"
              aria-label="Password to confirm email change"
              placeholder="Confirm password to change email"
              value={profileConfirmPassword}
              onChange={(e) => setProfileConfirmPassword(e.target.value)}
              className="input"
            />
          )}
          {pendingEmail && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-primary/10 px-3 py-2 text-xs text-on-primary-wash border border-primary/30 flex-wrap">
              <span>
                Pending confirmation: <strong>{pendingEmail}</strong>
              </span>
              <button
                type="button"
                className="underline font-medium"
                onClick={() => void handleCancelEmailChange()}
              >
                Cancel pending change
              </button>
            </div>
          )}
          <button
            type="submit"
            className="btn btn-secondary"
            disabled={savingProfile || !profileUsername.trim() || !profileEmail.trim()}
          >
            {savingProfile ? "Saving..." : "Save Profile"}
          </button>
        </form>

        {/* Password Change */}
        <form
          onSubmit={handlePasswordChange}
          className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3"
        >
          <div className="text-sm font-medium text-on-surface">
            Change Password
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="password"
              required
              autoComplete="current-password"
              placeholder="Current password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="input"
            />
            <input
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              placeholder={`New password (${MIN_PASSWORD_LENGTH}+ chars)`}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="input"
            />
          </div>
          <button
            type="submit"
            className="btn btn-secondary"
            disabled={changingPassword || !currentPassword || !newPassword}
          >
            {changingPassword ? "Updating..." : "Update Password"}
          </button>
        </form>

        {/* Passkeys */}
        <div className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="text-sm font-medium text-on-surface">Passkeys</div>
              <p className="text-xs text-on-surface-variant">
                Sign in with Touch ID, Face ID, or a hardware security key.
              </p>
            </div>
            {passkeysAvailable() && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleAddPasskey()}
              >
                <KeyRound size={14} />
                Add Passkey
              </button>
            )}
          </div>
          {passkeys.length > 0 && (
            <div className="space-y-1.5">
              {passkeys.map((pk) => {
                const isRenaming = renamingPasskeyId === pk.id;
                return (
                  <div
                    key={pk.id}
                    className="flex items-center justify-between rounded-lg bg-surface-container-lowest px-3 py-2 text-xs border border-outline-variant gap-2 flex-wrap"
                  >
                    {isRenaming ? (
                      <div className="flex items-center gap-2 flex-1 min-w-44">
                        <input
                          type="text"
                          className="input flex-1 text-xs"
                          aria-label={`Rename ${pk.name}`}
                          value={renamePasskeyValue}
                          onChange={(e) => setRenamePasskeyValue(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleSavePasskeyName(pk.id)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setRenamingPasskeyId(null);
                            setRenamePasskeyValue("");
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <span className="text-on-surface font-medium">{pk.name}</span>
                    )}
                    {!isRenaming && (
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingPasskeyId(pk.id);
                            setRenamePasskeyValue(pk.name);
                          }}
                          className="text-on-surface-variant hover:text-on-surface inline-flex items-center gap-1"
                        >
                          <Pencil size={12} />
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePasskey(pk.id)}
                          className="text-danger hover:underline inline-flex items-center gap-1"
                        >
                          <Trash2 size={12} />
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Connected SSO Identities */}
        {(status?.oidc || identities.length > 0) && (
          <div className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <div className="text-sm font-medium text-on-surface">
                  Single Sign-On ({status?.oidc?.name || "OIDC"})
                </div>
                <p className="text-xs text-on-surface-variant">
                  Link or unlink your external SSO identity using your password.
                </p>
              </div>
              {status?.oidc && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={oidcBusy || !oidcConfirmPassword}
                  onClick={() => void handleLinkOidc()}
                >
                  <Link2 size={14} />
                  Link {status.oidc.name}
                </button>
              )}
            </div>
            <input
              type="password"
              autoComplete="current-password"
              aria-label="Password to confirm SSO change"
              placeholder="Password to confirm SSO link/unlink"
              value={oidcConfirmPassword}
              onChange={(e) => setOidcConfirmPassword(e.target.value)}
              className="input text-xs"
            />
            {identities.length > 0 && (
              <div className="space-y-1.5">
                {identities.map((id) => (
                  <div
                    key={id.id}
                    className="flex items-center justify-between rounded-lg bg-surface-container-lowest px-3 py-2 text-xs border border-outline-variant gap-2"
                  >
                    <div className="truncate">
                      <span className="font-medium text-on-surface">{id.issuer}</span>
                      {id.email && (
                        <span className="text-on-surface-variant"> · {id.email}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={oidcBusy}
                      onClick={() => void handleUnlinkIdentity(id.id)}
                      className="text-danger hover:underline inline-flex items-center gap-1 shrink-0"
                    >
                      <Trash2 size={12} />
                      Unlink
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Personal API Tokens */}
        <div className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3">
          <div>
            <div className="text-sm font-medium text-on-surface">
              Personal API Tokens (<code>tbk_</code>)
            </div>
            <p className="text-xs text-on-surface-variant">
              Authenticate scripts and MCP agents against your personal study
              library via <code>Authorization: Bearer tbk_...</code>.
            </p>
          </div>

          {revealedToken && (
            <div className="rounded-lg bg-primary/10 p-3 border border-primary/30 space-y-1.5">
              <div className="text-xs font-medium text-on-primary-wash">
                Copy your new token now — it will not be shown again:
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded bg-surface-container-lowest px-2.5 py-1.5 text-xs text-on-surface border border-outline-variant">
                  {revealedToken}
                </code>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    void copyTextSafe(revealedToken, "Token copied").then((ok) => {
                      if (ok) {
                        setCopiedToken(true);
                        setTimeout(() => setCopiedToken(false), 2000);
                      }
                    });
                  }}
                >
                  {copiedToken ? <Check size={14} /> : <Copy size={14} />}
                  {copiedToken ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={handleCreateToken}
            className="flex items-center gap-2.5 flex-wrap"
          >
            <input
              className="input flex-1 min-w-48"
              placeholder="Token name (e.g. Claude Desktop MCP)"
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
            />
            <label className="inline-flex items-center gap-1.5 text-xs text-on-surface-variant cursor-pointer">
              <input
                type="checkbox"
                checked={tokenReadOnly}
                onChange={(e) => setTokenReadOnly(e.target.checked)}
              />
              Read-only
            </label>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!tokenName.trim()}
            >
              <Plus size={14} />
              Create Token
            </button>
          </form>

          {tokens.length > 0 && (
            <div className="space-y-1.5">
              {tokens.map((tok) => (
                <div
                  key={tok.id}
                  className="flex items-center justify-between rounded-lg bg-surface-container-lowest px-3 py-2 text-xs border border-outline-variant"
                >
                  <div>
                    <span className="font-medium text-on-surface">
                      {tok.name}
                    </span>{" "}
                    <code className="text-on-surface-variant">
                      ({tok.tokenPrefix}…)
                    </code>
                    {tok.readOnly && (
                      <span className="ml-2 rounded bg-primary/15 px-1.5 py-0.5 text-[11px] text-on-primary-wash">
                        read-only
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRevokeToken(tok.id)}
                    className="text-danger hover:underline inline-flex items-center gap-1"
                  >
                    <Trash2 size={12} />
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active Sessions */}
        {sessions.length > 1 && (
          <div className="flex items-center justify-between rounded-xl bg-surface-container p-4 border border-outline-variant text-xs">
            <span className="text-on-surface-variant">
              {sessions.length} active sessions on your account
            </span>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleRevokeOtherSessions()}
            >
              Sign Out Other Devices
            </button>
          </div>
        )}
      </div>

      <div className="divider-h" style={{ margin: "var(--space-6) 0" }} />
    </>
  );
}

export function InstanceAdminSection() {
  const { authRequired, isAdmin, isResolved, user: me, refresh } = useAuth();
  const addToast = useAppStore((s) => s.addToast);

  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [adminSettings, setAdminSettings] = useState<AdminSettingsResponse | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(false);

  const [instanceNameInput, setInstanceNameInput] = useState("");
  const [sessionTtlInput, setSessionTtlInput] = useState("30");
  const [magicLinkSignInInput, setMagicLinkSignInInput] = useState(false);
  const [backupIntervalInput, setBackupIntervalInput] = useState("24");
  const [backupKeepInput, setBackupKeepInput] = useState("7");
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [newUsername, setNewUsername] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<"member" | "admin">("member");
  const [creatingUser, setCreatingUser] = useState(false);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  const [mailConfig, setMailConfig] = useState<MailConfigResponse | null>(null);
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("587");
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUser, setSmtpUser] = useState("");
  const [smtpPassword, setSmtpPassword] = useState("");
  const [smtpFrom, setSmtpFrom] = useState("");
  const [smtpReplyTo, setSmtpReplyTo] = useState("");
  const [testRecipient, setTestRecipient] = useState("");
  const [savingMail, setSavingMail] = useState(false);
  const [testingMail, setTestingMail] = useState(false);

  const [integrations, setIntegrations] = useState<IntegrationsResponse | null>(null);
  const [oidcIssuer, setOidcIssuer] = useState("");
  const [oidcClientId, setOidcClientId] = useState("");
  const [oidcClientSecret, setOidcClientSecret] = useState("");
  const [oidcName, setOidcName] = useState("SSO");
  const [oidcMatchByEmail, setOidcMatchByEmail] = useState(false);
  const [savingOidc, setSavingOidc] = useState(false);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);
  const [tempPasswordInfo, setTempPasswordInfo] = useState<{
    username: string;
    password: string;
  } | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);

  const loadAdminData = useCallback(async () => {
    if (!isResolved || !authRequired || !isAdmin) return;
    try {
      const [uRes, invRes, setRes, bkRes, audRes, mailRes, intRes] = await Promise.all([
        adminApi.listUsers(),
        adminApi.listInvitations(),
        adminApi.getSettings(),
        adminApi.listBackups(),
        adminApi.listAudit(25),
        typeof adminApi.getMail === "function" ? adminApi.getMail().catch(() => null) : Promise.resolve(null),
        typeof adminApi.getIntegrations === "function"
          ? adminApi.getIntegrations().catch(() => null)
          : Promise.resolve(null),
      ]);
      setUsers(uRes.users);
      setInvitations(
        invRes.invitations.filter((i) => !i.revokedAt && !i.acceptedAt),
      );
      setAdminSettings(setRes);
      setRegistrationOpen(setRes.registrationOpen);
      setInstanceNameInput(setRes.instanceName ?? "");
      setSessionTtlInput(String(setRes.sessionTtlDays ?? 30));
      setMagicLinkSignInInput(Boolean(setRes.magicLinkSignIn));
      setBackupIntervalInput(String(setRes.backupIntervalHours ?? 24));
      setBackupKeepInput(String(setRes.backupKeep ?? 7));
      setBackups(bkRes.backups);
      setAuditEntries(audRes.entries);
      if (mailRes) {
        setMailConfig(mailRes);
        setSmtpHost(mailRes.host ?? "");
        setSmtpPort(String(mailRes.port || 587));
        setSmtpSecure(Boolean(mailRes.secure));
        setSmtpUser(mailRes.user ?? "");
        setSmtpFrom(mailRes.from ?? "");
        setSmtpReplyTo(mailRes.replyTo ?? "");
      }
      if (intRes) {
        setIntegrations(intRes);
        setOidcIssuer(intRes.oidc.issuer ?? "");
        setOidcClientId(intRes.oidc.clientId ?? "");
        setOidcName(intRes.oidc.name ?? "SSO");
        setOidcMatchByEmail(Boolean(intRes.oidc.matchByEmail));
      }
    } catch {
      // Ignore transient errors
    }
  }, [isResolved, authRequired, isAdmin]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  if (!isResolved || !authRequired || !isAdmin) return null;

  const handleToggleRegistration = () =>
    runGuarded("Update failed", async () => {
      const next = !registrationOpen;
      await adminApi.updateSettings({ registrationOpen: next });
      setRegistrationOpen(next);
      addToast({
        type: "success",
        message: next
          ? "Open registration enabled"
          : "Open registration disabled (invite-only)",
      });
    });

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    await runGuarded("Could not create invite", async () => {
      const res = await adminApi.createInvitation({
        email: inviteEmail.trim() || undefined,
        role: inviteRole,
      });
      setLatestInviteUrl(res.link);
      setInviteEmail("");
      await loadAdminData();
      addToast({ type: "success", message: "Invitation link generated" });
    });
  };

  const handleResetUserPassword = (u: AdminUserItem) =>
    runGuarded("Reset failed", async () => {
      const { temporaryPassword } = await adminApi.resetPassword(u.id);
      setTempPasswordInfo({ username: u.username, password: temporaryPassword });
      await loadAdminData();
    });

  const handleToggleUserStatus = (u: AdminUserItem) =>
    runGuarded("Status update failed", async () => {
      if (u.status === "disabled") await adminApi.enableUser(u.id);
      else await adminApi.disableUser(u.id);
      await loadAdminData();
    });

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim() || !newEmail.trim()) return;
    setCreatingUser(true);
    try {
      await runGuarded("Could not create account", async () => {
        const res = await adminApi.createUser({
          username: newUsername.trim(),
          email: newEmail.trim(),
          role: newRole,
        });
        setNewUsername("");
        setNewEmail("");
        if (res.temporaryPassword) {
          setTempPasswordInfo({
            username: res.user.username,
            password: res.temporaryPassword,
          });
        }
        await loadAdminData();
        addToast({ type: "success", message: `Created @${res.user.username}` });
      });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleRoleChange = (u: AdminUserItem, role: "admin" | "member") =>
    runGuarded("Role update failed", async () => {
      await adminApi.updateUser(u.id, { role });
      await loadAdminData();
      addToast({ type: "success", message: `Updated @${u.username} to ${role}` });
    });

  const handleSendResetLink = (u: AdminUserItem) =>
    runGuarded("Could not send reset email", async () => {
      await adminApi.sendResetLink(u.id);
      addToast({ type: "success", message: `Password reset link emailed to @${u.username}` });
    });

  const handleDeleteUser = (u: AdminUserItem) =>
    runGuarded("Could not delete account", async () => {
      await adminApi.deleteUser(u.id, "purge");
      setConfirmDeleteUserId(null);
      await loadAdminData();
      addToast({ type: "info", message: `Deleted @${u.username}` });
    });

  const handleSaveInstancePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      await runGuarded("Could not save instance settings", async () => {
        const ttl = Number.parseInt(sessionTtlInput, 10);
        const interval = Number.parseInt(backupIntervalInput, 10);
        const keep = Number.parseInt(backupKeepInput, 10);
        await adminApi.updateSettings({
          instanceName: instanceNameInput.trim(),
          ...(Number.isFinite(ttl) ? { sessionTtlDays: ttl } : {}),
          ...(adminSettings?.mailConfigured ? { magicLinkSignIn: magicLinkSignInInput } : {}),
          ...(adminSettings?.backupIntervalHoursSource !== "env" && Number.isFinite(interval)
            ? { backupIntervalHours: interval }
            : {}),
          ...(adminSettings?.backupKeepSource !== "env" && Number.isFinite(keep)
            ? { backupKeep: keep }
            : {}),
        });
        await Promise.all([loadAdminData(), refresh()]);
        addToast({ type: "success", message: "Instance settings updated" });
      });
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveMail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMail(true);
    try {
      await runGuarded("Could not save mail settings", async () => {
        const portNum = Number.parseInt(smtpPort, 10) || 587;
        const saved = await adminApi.saveMail({
          host: smtpHost.trim(),
          port: portNum,
          secure: smtpSecure,
          user: smtpUser.trim(),
          ...(smtpPassword ? { password: smtpPassword } : {}),
          from: smtpFrom.trim(),
          replyTo: smtpReplyTo.trim(),
        });
        setMailConfig(saved);
        setSmtpPassword("");
        await loadAdminData();
        addToast({ type: "success", message: "SMTP mail settings saved" });
      });
    } finally {
      setSavingMail(false);
    }
  };

  const handleTestMail = async () => {
    setTestingMail(true);
    try {
      await runGuarded("Test email failed", async () => {
        const res = await adminApi.testMail(testRecipient.trim() || undefined);
        addToast({ type: "success", message: `Test email sent to ${res.sentTo}` });
      });
    } finally {
      setTestingMail(false);
    }
  };

  const handleClearMail = () =>
    runGuarded("Could not clear mail settings", async () => {
      const next = await adminApi.deleteMail();
      setMailConfig(next);
      setSmtpPassword("");
      await loadAdminData();
      addToast({ type: "info", message: "SMTP mail configuration cleared" });
    });

  const handleSaveOidc = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOidc(true);
    try {
      await runGuarded("Could not save SSO integration", async () => {
        const res = await adminApi.saveIntegrations({
          oidc: {
            issuer: oidcIssuer.trim(),
            clientId: oidcClientId.trim(),
            ...(oidcClientSecret.trim() ? { clientSecret: oidcClientSecret.trim() } : {}),
            name: oidcName.trim() || "SSO",
            matchByEmail: oidcMatchByEmail,
          },
        });
        setIntegrations(res);
        setOidcClientSecret("");
        await Promise.all([loadAdminData(), refresh()]);
        addToast({ type: "success", message: "OIDC SSO configured" });
      });
    } finally {
      setSavingOidc(false);
    }
  };

  const handleDisableOidc = async () => {
    setSavingOidc(true);
    try {
      await runGuarded("Could not disable SSO integration", async () => {
        const res = await adminApi.saveIntegrations({ oidc: null });
        setIntegrations(res);
        await Promise.all([loadAdminData(), refresh()]);
        addToast({ type: "info", message: "OIDC SSO disabled" });
      });
    } finally {
      setSavingOidc(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      await runGuarded("Backup failed", async () => {
        const { backup } = await adminApi.createBackup();
        await loadAdminData();
        addToast({
          type: "success",
          message: `Verified backup created (${backup.filename})`,
        });
      });
    } finally {
      setCreatingBackup(false);
    }
  };

  return (
    <>
      <div className="settings-section space-y-5" id="instance-admin-section">
        <div className="flex items-center gap-2">
          <Shield size={18} className="text-primary" />
          <h2 className="settings-section-title" style={{ marginBottom: 0 }}>
            Instance Administration
          </h2>
        </div>
        <p className="settings-section-desc">
          Manage users, invitations, online SQLite backups, and security audit
          logs across this Toolbox server.
        </p>

        {/* Registration policy */}
        <div className="flex items-center justify-between rounded-xl bg-surface-container p-4 border border-outline-variant gap-3 flex-wrap">
          <div>
            <div className="text-sm font-medium text-on-surface">
              Open Account Registration
            </div>
            <p className="text-xs text-on-surface-variant">
              When off, new learners need an invitation link from an
              administrator.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void handleToggleRegistration()}
          >
            {registrationOpen ? "Disable Open Sign-Up" : "Enable Open Sign-Up"}
          </button>
        </div>

        {/* Invitations */}
        <div className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-on-surface">
            <Link2 size={15} />
            Invitations
          </div>
          {latestInviteUrl && (
            <div className="rounded-lg bg-primary/10 p-3 border border-primary/30 flex items-center justify-between gap-2">
              <code className="truncate text-xs text-on-surface">
                {latestInviteUrl}
              </code>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void copyTextSafe(latestInviteUrl, "Invite URL copied")}
              >
                <Copy size={13} />
                Copy
              </button>
            </div>
          )}
          <form
            onSubmit={handleCreateInvite}
            className="flex items-center gap-2 flex-wrap"
          >
            <input
              type="email"
              className="input flex-1 min-w-48"
              placeholder="Optional invitee email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
            />
            <select
              aria-label="Invited role"
              value={inviteRole}
              onChange={(e) =>
                setInviteRole(e.target.value as "member" | "admin")
              }
              className="rounded-lg bg-surface-container-lowest border border-outline-variant px-3 py-2 text-xs text-on-surface"
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
            <button type="submit" className="btn btn-primary">
              <Plus size={14} />
              Create Invite Link
            </button>
          </form>
          {invitations.length > 0 && (
            <div className="space-y-1.5">
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between rounded-lg bg-surface-container-lowest px-3 py-2 text-xs border border-outline-variant"
                >
                  <span className="text-on-surface-variant">
                    {inv.email || "Any email"} · {inv.role}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void runGuarded("Could not revoke invitation", async () => {
                        await adminApi.revokeInvitation(inv.id);
                        await loadAdminData();
                        addToast({ type: "info", message: "Invitation revoked" });
                      })
                    }
                    className="text-danger hover:underline"
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Users */}
        <div className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-on-surface">
            <Users size={15} />
            Accounts ({users.length})
          </div>
          <form
            onSubmit={handleCreateUser}
            className="flex items-center gap-2 flex-wrap"
          >
            <input
              type="text"
              className="input flex-1 min-w-32 text-xs"
              placeholder="New username"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
            />
            <input
              type="email"
              className="input flex-1 min-w-44 text-xs"
              placeholder="User email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
            />
            <select
              aria-label="New user role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as "member" | "admin")}
              className="rounded-lg bg-surface-container-lowest border border-outline-variant px-2.5 py-2 text-xs text-on-surface"
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={creatingUser || !newUsername.trim() || !newEmail.trim()}
            >
              <Plus size={14} />
              {creatingUser ? "Creating..." : "Create User"}
            </button>
          </form>
          {tempPasswordInfo && (
            <div className="rounded-lg bg-primary/10 p-3 border border-primary/30 text-xs text-on-primary-wash">
              Temporary password for <strong>@{tempPasswordInfo.username}</strong>
              : <code className="font-mono">{tempPasswordInfo.password}</code>
            </div>
          )}
          <div className="space-y-1.5">
            {users.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between rounded-lg bg-surface-container-lowest px-3 py-2 text-xs border border-outline-variant gap-2 flex-wrap"
              >
                <div>
                  <span className="font-medium text-on-surface">
                    {u.displayName || u.username}
                  </span>{" "}
                  <span className="text-on-surface-variant">
                    (@{u.username} · {u.role}
                    {u.status === "disabled" ? " · disabled" : ""})
                  </span>
                </div>
                {u.id !== me?.id && (
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <select
                      aria-label={`Role for ${u.username}`}
                      value={u.role === "admin" ? "admin" : "member"}
                      onChange={(e) =>
                        void handleRoleChange(u, e.target.value as "admin" | "member")
                      }
                      className="rounded border border-outline-variant bg-surface-container px-1.5 py-0.5 text-xs text-on-surface"
                    >
                      <option value="member">member</option>
                      <option value="admin">admin</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleResetUserPassword(u)}
                      className="text-primary hover:underline"
                    >
                      Reset password
                    </button>
                    {adminSettings?.mailLinksReady && u.email && (
                      <button
                        type="button"
                        onClick={() => void handleSendResetLink(u)}
                        className="text-on-surface-variant hover:text-on-surface"
                      >
                        Email reset link
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleUserStatus(u)}
                      className="text-on-surface-variant hover:text-on-surface"
                    >
                      {u.status === "disabled" ? "Enable" : "Disable"}
                    </button>
                    {confirmDeleteUserId === u.id ? (
                      <button
                        type="button"
                        onClick={() => void handleDeleteUser(u)}
                        className="text-danger font-semibold hover:underline"
                      >
                        Confirm Purge
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteUserId(u.id)}
                        className="text-danger hover:underline"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Instance Settings & Retention */}
        {adminSettings && (
          <form
            onSubmit={handleSaveInstancePolicy}
            className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-medium text-on-surface">
              <Settings size={15} />
              Instance & Session Policy
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <label className="block space-y-1 text-xs text-on-surface-variant">
                <span>Instance name</span>
                <input
                  type="text"
                  className="input text-xs"
                  value={instanceNameInput}
                  maxLength={adminSettings.instanceNameMax ?? 200}
                  onChange={(e) => setInstanceNameInput(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-xs text-on-surface-variant">
                <span>Session TTL (days)</span>
                <input
                  type="number"
                  className="input text-xs"
                  min={adminSettings.sessionTtlRange?.min ?? 1}
                  max={adminSettings.sessionTtlRange?.max ?? 365}
                  value={sessionTtlInput}
                  onChange={(e) => setSessionTtlInput(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-xs text-on-surface-variant">
                <span>Auto-backup interval (h)</span>
                <input
                  type="number"
                  className="input text-xs"
                  min={0}
                  max={168}
                  disabled={adminSettings.backupIntervalHoursSource === "env"}
                  value={backupIntervalInput}
                  onChange={(e) => setBackupIntervalInput(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-xs text-on-surface-variant">
                <span>Backups kept</span>
                <input
                  type="number"
                  className="input text-xs"
                  min={1}
                  max={50}
                  disabled={adminSettings.backupKeepSource === "env"}
                  value={backupKeepInput}
                  onChange={(e) => setBackupKeepInput(e.target.value)}
                />
              </label>
            </div>
            {adminSettings.mailConfigured && (
              <label className="inline-flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer">
                <input
                  type="checkbox"
                  checked={magicLinkSignInInput}
                  onChange={(e) => setMagicLinkSignInInput(e.target.checked)}
                />
                Allow passwordless email magic-link sign-in
              </label>
            )}
            <div>
              <button
                type="submit"
                className="btn btn-secondary"
                disabled={savingPolicy}
              >
                {savingPolicy ? "Saving..." : "Save Policy"}
              </button>
            </div>
          </form>
        )}

        {/* Outgoing SMTP Mail */}
        {mailConfig && (
          <form
            onSubmit={handleSaveMail}
            className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-sm font-medium text-on-surface">
                <Mail size={15} />
                Outgoing SMTP Mail ({mailConfig.source})
              </div>
              {mailConfig.source === "db" && (
                <button
                  type="button"
                  onClick={() => void handleClearMail()}
                  className="text-danger text-xs hover:underline"
                >
                  Clear Mail Config
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                className="input text-xs"
                placeholder="SMTP host"
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
              />
              <input
                type="number"
                required
                className="input text-xs"
                placeholder="Port (587)"
                value={smtpPort}
                onChange={(e) => setSmtpPort(e.target.value)}
              />
              <input
                type="text"
                required
                className="input text-xs"
                placeholder="From address"
                value={smtpFrom}
                onChange={(e) => setSmtpFrom(e.target.value)}
              />
              <input
                type="text"
                className="input text-xs"
                placeholder="SMTP username"
                value={smtpUser}
                onChange={(e) => setSmtpUser(e.target.value)}
              />
              <input
                type="password"
                className="input text-xs"
                placeholder={mailConfig.hasPassword ? "Password (set — blank keeps)" : "SMTP password"}
                value={smtpPassword}
                onChange={(e) => setSmtpPassword(e.target.value)}
              />
              <input
                type="text"
                className="input text-xs"
                placeholder="Reply-To (optional)"
                value={smtpReplyTo}
                onChange={(e) => setSmtpReplyTo(e.target.value)}
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer">
              <input
                type="checkbox"
                checked={smtpSecure}
                onChange={(e) => setSmtpSecure(e.target.checked)}
              />
              Use TLS (SMTPS)
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              <button type="submit" className="btn btn-secondary" disabled={savingMail}>
                {savingMail ? "Saving..." : "Save Mail Settings"}
              </button>
              <input
                type="email"
                className="input text-xs max-w-56"
                placeholder="Test recipient (defaults to you)"
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={testingMail}
                onClick={() => void handleTestMail()}
              >
                <Send size={13} />
                {testingMail ? "Sending..." : "Send Test Email"}
              </button>
            </div>
          </form>
        )}

        {/* OIDC SSO Integration */}
        {integrations && (
          <form
            onSubmit={handleSaveOidc}
            className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-sm font-medium text-on-surface">
                <ShieldCheck size={15} />
                OIDC Single Sign-On ({integrations.oidc.configured ? integrations.oidc.source : "disabled"})
              </div>
              {integrations.oidc.configured && integrations.oidc.source !== "env" && (
                <button
                  type="button"
                  disabled={savingOidc}
                  onClick={() => void handleDisableOidc()}
                  className="text-danger text-xs hover:underline"
                >
                  Disable SSO
                </button>
              )}
            </div>
            <div className="text-xs text-on-surface-variant">
              Redirect URI: <code className="font-mono text-on-surface">{integrations.oidc.redirectUri}</code>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="url"
                required
                disabled={integrations.oidc.source === "env"}
                className="input text-xs"
                placeholder="Issuer URL (https://...)"
                value={oidcIssuer}
                onChange={(e) => setOidcIssuer(e.target.value)}
              />
              <input
                type="text"
                required
                disabled={integrations.oidc.source === "env"}
                className="input text-xs"
                placeholder="Display name (e.g. Okta)"
                value={oidcName}
                onChange={(e) => setOidcName(e.target.value)}
              />
              <input
                type="text"
                required
                disabled={integrations.oidc.source === "env"}
                className="input text-xs"
                placeholder="Client ID"
                value={oidcClientId}
                onChange={(e) => setOidcClientId(e.target.value)}
              />
              <input
                type="password"
                disabled={integrations.oidc.source === "env"}
                className="input text-xs"
                placeholder={
                  integrations.oidc.clientSecretPreview
                    ? `Secret (${integrations.oidc.clientSecretPreview})`
                    : "Client secret (optional for PKCE)"
                }
                value={oidcClientSecret}
                onChange={(e) => setOidcClientSecret(e.target.value)}
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer">
              <input
                type="checkbox"
                disabled={integrations.oidc.source === "env"}
                checked={oidcMatchByEmail}
                onChange={(e) => setOidcMatchByEmail(e.target.checked)}
              />
              Auto-link accounts by verified email
            </label>
            {integrations.oidc.source !== "env" && (
              <div>
                <button type="submit" className="btn btn-secondary" disabled={savingOidc}>
                  {savingOidc ? "Saving..." : "Save SSO"}
                </button>
              </div>
            )}
          </form>
        )}

        {/* Online SQLite Backups */}
        <div className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-sm font-medium text-on-surface">
              <Database size={15} />
              Online SQLite Backups
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={creatingBackup}
              onClick={() => void handleCreateBackup()}
            >
              {creatingBackup ? "Snapshotting..." : "Create Verified Backup"}
            </button>
          </div>
          {backups.length > 0 ? (
            <div className="space-y-1.5">
              {backups.slice(0, 6).map((b) => (
                <div
                  key={b.filename}
                  className="flex items-center justify-between rounded-lg bg-surface-container-lowest px-3 py-2 text-xs border border-outline-variant"
                >
                  <span className="text-on-surface font-mono">{b.filename}</span>
                  <a
                    href={adminApi.backupDownloadUrl(b.filename)}
                    className="text-primary hover:underline"
                  >
                    Download ({Math.max(1, Math.round(b.sizeBytes / 1024))} KB)
                  </a>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-on-surface-variant">
              No backup snapshots created yet.
            </p>
          )}
        </div>

        {/* Audit Log */}
        {auditEntries.length > 0 && (
          <div className="rounded-xl bg-surface-container p-4 border border-outline-variant space-y-2">
            <div className="text-sm font-medium text-on-surface">
              Recent Security Audit Events
            </div>
            <div className="max-h-48 overflow-y-auto space-y-1">
              {auditEntries.slice(0, 12).map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between text-xs text-on-surface-variant py-1 border-b border-outline-variant/50 last:border-0"
                >
                  <span>
                    <strong className="text-on-surface">{entry.action}</strong>
                    {entry.actor?.username ? ` by @${entry.actor.username}` : ""}
                  </span>
                  <span className="font-mono text-[11px]">
                    {entry.createdAt.slice(0, 19).replace("T", " ")}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="divider-h" style={{ margin: "var(--space-6) 0" }} />
    </>
  );
}
