/**
 * Typed client helpers for `/api/auth/*` and `/api/admin/*`.
 * Reuses canonical types from `shared/platform/auth.ts`.
 */
import type {
  ApiToken,
  AuditEntry,
  AuthStatus,
  BackupInfo,
  InvitationSummary,
  PasskeySummary,
  PublicUser,
} from "../../shared/platform/auth.ts";

export type {
  ApiToken as ApiTokenItem,
  AuditEntry as AuditLogEntry,
  AuthStatus as AuthStatusResponse,
  BackupInfo as BackupItem,
  InvitationSummary as InvitationItem,
  PasskeySummary as PasskeyItem,
  PublicUser as AuthUser,
};

export interface SessionItem {
  id: string;
  current: boolean;
  method: string;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface AdminUserItem extends PublicUser {
  ownedCount?: number;
}

export interface IdentityItem {
  id: string;
  issuer: string;
  email: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  current?: boolean;
}

export interface MeResponse {
  user: PublicUser;
  via: string;
  pendingEmail: string | null;
}

export interface AdminSettingsResponse {
  registrationOpen: boolean;
  sessionTtlDays: number;
  sessionTtlRange?: { min: number; max: number; default: number };
  instanceName: string;
  instanceNameMax?: number;
  mailConfigured?: boolean;
  mailLinksReady?: boolean;
  magicLinkSignIn?: boolean;
  backupIntervalHours: number;
  backupIntervalHoursSource?: string;
  backupKeep: number;
  backupKeepSource?: string;
}

export interface MailConfigResponse {
  source: string;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  hasPassword?: boolean;
  passwordPreview?: string;
  from: string;
  replyTo: string;
  publicUrl?: string | null;
}

export interface IntegrationsResponse {
  oidc: {
    configured: boolean;
    source: string;
    issuer: string | null;
    clientId: string | null;
    clientSecretPreview?: string | null;
    name: string | null;
    matchByEmail: boolean;
    envIssuerInvalid?: boolean;
    redirectUri: string;
  };
}

export class AuthApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function authFetch<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: options.method ?? "GET",
    credentials: "same-origin",
    headers:
      options.body !== undefined
        ? { "Content-Type": "application/json" }
        : undefined,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as {
      message?: string;
      error?: { code?: string; message?: string };
    };
    const msg =
      payload?.error?.message ||
      payload?.message ||
      `Request failed (${res.status})`;
    const code = payload?.error?.code;
    if (
      res.status === 401 &&
      !path.startsWith("/auth/login") &&
      !path.startsWith("/auth/status") &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(
        new CustomEvent("toolbox:unauthorized", { detail: { code } }),
      );
    }
    throw new AuthApiError(msg, res.status, code);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const authApi = {
  status: () => authFetch<AuthStatus>("/auth/status"),
  setup: (data: {
    email: string;
    username: string;
    password: string;
    displayName?: string;
  }) =>
    authFetch<{ user: PublicUser }>("/auth/setup", {
      method: "POST",
      body: data,
    }),
  login: (data: { identifier: string; password: string; remember?: boolean }) =>
    authFetch<{ user: PublicUser }>("/auth/login", {
      method: "POST",
      body: data,
    }),
  register: (data: {
    email: string;
    username: string;
    password: string;
    displayName?: string;
  }) =>
    authFetch<{ user: PublicUser }>("/auth/register", {
      method: "POST",
      body: data,
    }),
  logout: () => authFetch<{ success: boolean }>("/auth/logout", { method: "POST" }),
  acceptInvitation: (data: {
    token: string;
    email: string;
    username: string;
    password: string;
    displayName?: string;
  }) =>
    authFetch<{ user: PublicUser }>("/auth/accept-invitation", {
      method: "POST",
      body: data,
    }),
  changePassword: (data: { currentPassword: string; newPassword: string }) =>
    authFetch<{ success: boolean }>("/auth/change-password", {
      method: "POST",
      body: data,
    }),

  requestPasswordReset: (email: string) =>
    authFetch<void>("/auth/password-reset/request", {
      method: "POST",
      body: { email },
    }),

  completePasswordReset: (data: { token: string; password: string }) =>
    authFetch<{ user: PublicUser }>("/auth/password-reset/complete", {
      method: "POST",
      body: data,
    }),

  requestMagicLink: (email: string) =>
    authFetch<void>("/auth/magic-link/request", {
      method: "POST",
      body: { email },
    }),

  completeMagicLink: (data: { token: string; remember?: boolean }) =>
    authFetch<{ user: PublicUser }>("/auth/magic-link/complete", {
      method: "POST",
      body: data,
    }),

  completeEmailChange: (token: string) =>
    authFetch<{ email: string }>("/auth/email-change/complete", {
      method: "POST",
      body: { token },
    }),

  getMe: () => authFetch<MeResponse>("/auth/me"),
  updateProfile: (data: {
    displayName?: string | null;
    username?: string;
    email?: string;
    currentPassword?: string;
  }) =>
    authFetch<{ user: PublicUser; pendingEmail: string | null }>("/auth/me", {
      method: "PATCH",
      body: data,
    }),
  cancelEmailChange: () =>
    authFetch<{ ok: boolean }>("/auth/email-change", { method: "DELETE" }),

  listIdentities: () =>
    authFetch<{ identities: IdentityItem[]; matchByEmail: boolean }>(
      "/auth/identities",
    ),
  startOidcLink: (currentPassword: string) =>
    authFetch<{ url: string }>("/auth/oidc/link", {
      method: "POST",
      body: { currentPassword },
    }),
  unlinkIdentity: (id: string, currentPassword: string) =>
    authFetch<{ ok: boolean }>(
      `/auth/identities/${encodeURIComponent(id)}`,
      { method: "DELETE", body: { currentPassword } },
    ),

  listSessions: () => authFetch<{ sessions: SessionItem[] }>("/auth/sessions"),
  revokeOtherSessions: () =>
    authFetch<{ revoked: number }>("/auth/sessions", { method: "DELETE" }),

  listTokens: () => authFetch<{ tokens: ApiToken[] }>("/auth/tokens"),
  createToken: (data: {
    name: string;
    readOnly?: boolean;
    expiresInDays?: number | null;
  }) =>
    authFetch<{
      id: string;
      name: string;
      token: string;
      tokenPrefix: string;
      expiresAt: string | null;
      readOnly: boolean;
    }>("/auth/tokens", {
      method: "POST",
      body: data,
    }),
  revokeToken: (id: string) =>
    authFetch<{ revoked: boolean }>(`/auth/tokens/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  listPasskeys: () =>
    authFetch<{ passkeys: PasskeySummary[]; nudgeDismissed: boolean }>(
      "/auth/passkeys",
    ),
  passkeyRegisterOptions: () =>
    authFetch<{ ceremonyId: string; options: unknown }>(
      "/auth/passkeys/register/options",
      { method: "POST" },
    ),
  passkeyRegisterVerify: (data: {
    ceremonyId: string;
    response: unknown;
    name?: string;
  }) =>
    authFetch<{ passkey: PasskeySummary }>("/auth/passkeys/register/verify", {
      method: "POST",
      body: data,
    }),
  passkeyLoginOptions: () =>
    authFetch<{ ceremonyId: string; options: unknown }>(
      "/auth/passkeys/login/options",
      { method: "POST" },
    ),
  passkeyLoginVerify: (data: {
    ceremonyId: string;
    response: unknown;
    remember?: boolean;
  }) =>
    authFetch<{ user: PublicUser }>("/auth/passkeys/login/verify", {
      method: "POST",
      body: data,
    }),
  renamePasskey: (id: string, name: string) =>
    authFetch<{ passkey: PasskeySummary }>(
      `/auth/passkeys/${encodeURIComponent(id)}`,
      { method: "PATCH", body: { name } },
    ),
  deletePasskey: (id: string) =>
    authFetch<{ removed: boolean }>(
      `/auth/passkeys/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
};

export const adminApi = {
  listUsers: () => authFetch<{ users: AdminUserItem[] }>("/admin/users"),
  createUser: (data: {
    email: string;
    username: string;
    displayName?: string | null;
    role?: "admin" | "member";
    temporaryPassword?: string;
  }) =>
    authFetch<{ user: AdminUserItem; temporaryPassword?: string }>(
      "/admin/users",
      { method: "POST", body: data },
    ),
  updateUser: (
    id: string,
    data: { role?: "admin" | "member"; displayName?: string | null },
  ) =>
    authFetch<{ user: AdminUserItem }>(
      `/admin/users/${encodeURIComponent(id)}`,
      { method: "PATCH", body: data },
    ),
  deleteUser: (id: string, decision?: "purge") =>
    authFetch<{ deleted: boolean; counts?: Record<string, number> }>(
      `/admin/users/${encodeURIComponent(id)}`,
      { method: "DELETE", body: decision ? { decision } : {} },
    ),
  disableUser: (id: string) =>
    authFetch<{ user: AdminUserItem }>(
      `/admin/users/${encodeURIComponent(id)}/disable`,
      { method: "POST" },
    ),
  enableUser: (id: string) =>
    authFetch<{ user: AdminUserItem }>(
      `/admin/users/${encodeURIComponent(id)}/enable`,
      { method: "POST" },
    ),
  resetPassword: (id: string) =>
    authFetch<{ temporaryPassword: string }>(
      `/admin/users/${encodeURIComponent(id)}/reset-password`,
      { method: "POST" },
    ),
  sendResetLink: (id: string) =>
    authFetch<{ sent: boolean }>(
      `/admin/users/${encodeURIComponent(id)}/reset-link`,
      { method: "POST" },
    ),

  listInvitations: () =>
    authFetch<{ invitations: InvitationSummary[] }>("/admin/invitations"),
  createInvitation: (data: {
    email?: string;
    role?: "admin" | "member";
    expiresInDays?: number;
  }) =>
    authFetch<{ id: string; link: string; expiresAt: string; sent: boolean }>(
      "/admin/invitations",
      { method: "POST", body: data },
    ),
  revokeInvitation: (id: string) =>
    authFetch<{ revoked: boolean }>(
      `/admin/invitations/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),

  getSettings: () => authFetch<AdminSettingsResponse>("/admin/settings"),
  updateSettings: (data: {
    registrationOpen?: boolean;
    sessionTtlDays?: number;
    instanceName?: string;
    magicLinkSignIn?: boolean;
    backupIntervalHours?: number;
    backupKeep?: number;
  }) =>
    authFetch<AdminSettingsResponse>("/admin/settings", {
      method: "PUT",
      body: data,
    }),

  getMail: () => authFetch<MailConfigResponse>("/admin/mail"),
  saveMail: (data: {
    host: string;
    port: number;
    secure: boolean;
    user?: string;
    password?: string;
    from: string;
    replyTo?: string;
  }) => authFetch<MailConfigResponse>("/admin/mail", { method: "PUT", body: data }),
  deleteMail: () =>
    authFetch<MailConfigResponse>("/admin/mail", { method: "DELETE" }),
  testMail: (to?: string) =>
    authFetch<{ sentTo: string }>("/admin/mail/test", {
      method: "POST",
      body: to ? { to } : {},
    }),

  getIntegrations: () => authFetch<IntegrationsResponse>("/admin/integrations"),
  saveIntegrations: (data: {
    oidc: {
      issuer: string;
      clientId: string;
      clientSecret?: string;
      name: string;
      matchByEmail: boolean;
    } | null;
  }) =>
    authFetch<IntegrationsResponse>("/admin/integrations", {
      method: "PUT",
      body: data,
    }),

  listBackups: () => authFetch<{ backups: BackupInfo[] }>("/admin/backups"),
  createBackup: () =>
    authFetch<{ backup: BackupInfo }>("/admin/backups", { method: "POST" }),
  backupDownloadUrl: (filename: string) =>
    `/api/admin/backups/${encodeURIComponent(filename)}`,

  listAudit: (limit = 50) =>
    authFetch<{ entries: AuditEntry[]; nextBefore: string | null }>(
      `/admin/audit?limit=${limit}`,
    ),
};
