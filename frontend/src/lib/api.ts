import { announceSessionChange } from './session-events';
import { UiError, httpFallbackCode, localizeError } from './errors';
export { errorMessage } from './errors';

export type User = { id: string; name: string; email: string; avatarUrl: string | null; emailVerified: boolean };
export type RoomKind = 'meeting' | 'interview';
export type RoomStats = { attendedSeconds: number; hostedInterviews: number };
export type CalendarStatus = { connected: boolean; available: boolean };

export type RoomInfo = {
  code: string;
  title: string;
  startsAt: string | null;
  endsAt: string | null;
  endedAt: string | null;
  allowGuests: boolean;
  hasPassword: boolean;
  isHost: boolean;
  isModerator?: boolean;
  kind?: RoomKind;
  inviteUrl: string;
  locked: boolean;
};

export type CreatedRoom = RoomInfo & {
  password: string | null;
  calendarStatus: 'synced' | 'disabled' | 'failed';
};

export type MediaSource = 'mic' | 'camera';
export type Participant = {
  id: string;
  name: string;
  isHost: boolean;
  isModerator?: boolean;
  isGuest?: boolean;
  avatarUrl: string | null;
  mic: boolean;
  camera: boolean;
  handRaised: boolean;
  micLocked: boolean;
  cameraLocked: boolean;
  micRequested: boolean;
  cameraRequested: boolean;
};
export type Message = {
  id: string;
  senderId: string;
  senderName: string;
  createdAt: string;
  text: string | null;
  file: { id: string; name: string; size: number } | null;
};

export type Admission = {
  room: RoomInfo;
  participant: Participant;
  roomToken: string;
  livekitToken: string;
  livekitUrl: string;
};

type Ok = { ok: true };

export class ApiError extends UiError {
  constructor(readonly status: number, diagnostic: string, readonly serverCode?: string) {
    super(localizeError(serverCode) ? serverCode : httpFallbackCode(status), diagnostic);
    this.name = 'ApiError';
  }
}

export function isUnauthorized(error: unknown) {
  return error instanceof ApiError && error.status === 401;
}

export const sessionChangedMessage = localizeError('SESSION_CHANGED')!;

export function isSessionConflict(error: unknown) {
  return error instanceof ApiError && error.status === 409
    && (!error.serverCode || error.serverCode === 'ACCOUNT_CHANGED' || error.serverCode === 'SESSION_CHANGED');
}

async function request(path: string, init?: RequestInit) {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { ...init, credentials: 'same-origin', cache: 'no-store' });
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new ApiError(0, 'The network request failed.', 'NETWORK_FAILURE');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { code?: string; message?: string | string[] } | null;
    const message = Array.isArray(body?.message) ? body.message.join(' ') : body?.message;
    throw new ApiError(response.status, message || `HTTP ${response.status}`, body?.code);
  }
  return response;
}

async function json<Result>(path: string, init?: RequestInit): Promise<Result> {
  const response = await request(path, init);
  try {
    return await response.json() as Result;
  } catch {
    throw new ApiError(response.status, 'The response was not valid JSON.', 'UNEXPECTED_RESPONSE');
  }
}

function send<Result>(
  path: string, payload: object, { method = 'POST', expectedUserId, signal }: {
    method?: string; expectedUserId?: string; signal?: AbortSignal;
  } = {},
) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (expectedUserId !== undefined) headers.set('X-Expected-User-Id', expectedUserId);
  return json<Result>(path, {
    method,
    headers,
    body: JSON.stringify(payload),
    signal,
  });
}

function upload<Result>(path: string, file: File, headers: HeadersInit, signal?: AbortSignal) {
  const body = new FormData();
  body.set('file', file);
  return json<Result>(path, {
    method: 'POST',
    body,
    signal,
    headers,
  });
}

const room = (code: string) => `/rooms/${encodeURIComponent(code)}`;

async function sessionMutation<Result>(operation: Promise<Result>) {
  const result = await operation;
  announceSessionChange();
  return result;
}

async function currentSession(signal?: AbortSignal) {
  try {
    const user = await json<User>('/users/me', { signal });
    if (!user || typeof user.id !== 'string' || !user.id || typeof user.name !== 'string'
      || typeof user.email !== 'string' || (user.avatarUrl !== null && typeof user.avatarUrl !== 'string')) {
      throw new ApiError(200, 'The session response does not match the user schema.', 'UNEXPECTED_RESPONSE');
    }
    return user;
  } catch (error) {
    if (isUnauthorized(error)) return null;
    throw error;
  }
}

export async function verifySession(expectedUserId: string | null, signal?: AbortSignal) {
  const user = await currentSession(signal);
  signal?.throwIfAborted();
  if ((user?.id ?? null) !== expectedUserId) throw new ApiError(409, 'The current account does not match the expected user.', 'SESSION_CHANGED');
}

export const api = {
  login: (email: string, password: string) => sessionMutation(send<User>('/auth/login', { email, password })),
  register: (name: string, email: string, password: string) => sessionMutation(send<User>('/auth/register', { name, email, password })),
  logout: () => sessionMutation(send<Ok>('/auth/logout', {})),
  forgotPassword: (email: string) => send<Ok>('/auth/forgot-password', { email }),
  resetPassword: (token: string, password: string) => sessionMutation(send<Ok>('/auth/reset-password', { token, password })),
  verifyEmail: (token: string) => sessionMutation(send<Ok>('/auth/verify-email', { token })),
  resendVerification: (expectedUserId: string) => send<Ok>('/auth/resend-verification', {}, { expectedUserId }),
  currentSession,
  updateProfile: (expectedUserId: string, name: string) => send<User>('/users/me', { name }, { method: 'PATCH', expectedUserId }),
  uploadAvatar: (expectedUserId: string, file: File) =>
    upload<User>('/users/me/avatar', file, { 'X-Expected-User-Id': expectedUserId }),
  deleteProfile: (expectedUserId: string, password: string) =>
    sessionMutation(send<Ok>('/users/me', { password }, { method: 'DELETE', expectedUserId })),
  listRooms: (signal?: AbortSignal) => json<RoomInfo[]>('/rooms', { signal }),
  async roomStats(signal?: AbortSignal) {
    const stats = await json<RoomStats>('/rooms/stats', { signal });
    if (!stats || !Number.isSafeInteger(stats.attendedSeconds) || stats.attendedSeconds < 0
      || !Number.isSafeInteger(stats.hostedInterviews) || stats.hostedInterviews < 0) {
      throw new ApiError(200, 'The room statistics response is invalid.', 'UNEXPECTED_RESPONSE');
    }
    return stats;
  },
  getRoom: (code: string, signal?: AbortSignal) => json<RoomInfo>(room(code), { signal }),
  createRoom: (expectedUserId: string, input: {
    title: string; kind: RoomKind; startsAt?: string; endsAt?: string; allowGuests: boolean; generatePassword: boolean;
  }) =>
    send<CreatedRoom>('/rooms', input, { expectedUserId }),
  deleteRoom: (expectedUserId: string, code: string) =>
    json<Ok>(room(code), { method: 'DELETE', headers: { 'X-Expected-User-Id': expectedUserId } }),
  invite: (expectedUserId: string, code: string, email: string, password?: string) =>
    send<Ok>(`${room(code)}/invite`, { email, password }, { expectedUserId }),
  join: (expectedUserId: string | null, code: string, input: { name?: string; password?: string }, signal?: AbortSignal) =>
    send<Admission>(`${room(code)}/join`, input, { expectedUserId: expectedUserId ?? 'guest', signal }),
  calendarStatus: (signal?: AbortSignal) => json<CalendarStatus>('/users/me/calendar', { signal }),
  connectCalendar: (expectedUserId: string, signal?: AbortSignal) =>
    send<{ url: string }>('/users/me/calendar/connect', {}, { expectedUserId, signal }),
  disconnectCalendar: (expectedUserId: string, signal?: AbortSignal) =>
    json<Ok>('/users/me/calendar', { method: 'DELETE', headers: { 'X-Expected-User-Id': expectedUserId }, signal }),
  uploadRoomFile: (code: string, file: File, token: string, signal?: AbortSignal) =>
    upload<Message>(`${room(code)}/files`, file, { Authorization: `Bearer ${token}` }, signal),
  async downloadRoomFile(code: string, id: string, token: string, signal?: AbortSignal) {
    const response = await request(`${room(code)}/files/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    return response.blob();
  },
};

export function validNewPassword(password: string) {
  return [...password].length >= 8
    && new TextEncoder().encode(password).byteLength <= 72
    && /\p{L}/u.test(password)
    && /\p{Nd}/u.test(password)
    && !password.includes('\0');
}

export const passwordHint = 'Щонайменше 8 символів, зокрема літера й цифра.';
