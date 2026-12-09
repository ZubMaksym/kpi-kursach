export type User = { id: string; name: string; email: string; avatarUrl: string | null };

export type RoomInfo = {
  code: string;
  title: string;
  startsAt: string | null;
  endedAt: string | null;
  allowGuests: boolean;
  hasPassword: boolean;
  isHost: boolean;
  inviteUrl: string;
  locked: boolean;
};

export type CreatedRoom = RoomInfo & {
  password: string | null;
  calendarStatus: 'synced' | 'disabled' | 'failed';
};

export type Participant = { id: string; name: string; isHost: boolean; mic: boolean; camera: boolean };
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

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return 'Виникла помилка. Спробуйте ще раз.';
}

export function isUnauthorized(error: unknown) {
  return error instanceof ApiError && error.status === 401;
}

async function request(path: string, init?: RequestInit) {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { ...init, credentials: 'same-origin', cache: 'no-store' });
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new ApiError(0, 'Немає зв’язку із сервером. Перевірте підключення й повторіть спробу.');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
    const message = Array.isArray(body?.message) ? body.message.join(' ') : body?.message;
    throw new ApiError(response.status, message || 'Сервер не зміг виконати запит. Спробуйте ще раз.');
  }
  return response;
}

async function json<Result>(path: string, init?: RequestInit): Promise<Result> {
  const response = await request(path, init);
  try {
    return await response.json() as Result;
  } catch {
    throw new ApiError(response.status, 'Сервер повернув неочікувану відповідь.');
  }
}

function send<Result>(path: string, payload: object, method = 'POST') {
  return json<Result>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function upload<Result>(path: string, file: File, token?: string, signal?: AbortSignal) {
  const body = new FormData();
  body.set('file', file);
  return json<Result>(path, {
    method: 'POST',
    body,
    signal,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
}

const room = (code: string) => `/rooms/${encodeURIComponent(code)}`;

export const api = {
  login: (email: string, password: string) => send<User>('/auth/login', { email, password }),
  register: (name: string, email: string, password: string) => send<User>('/auth/register', { name, email, password }),
  logout: () => send<Ok>('/auth/logout', {}),
  forgotPassword: (email: string) => send<Ok>('/auth/forgot-password', { email }),
  resetPassword: (token: string, password: string) => send<Ok>('/auth/reset-password', { token, password }),
  me: (signal?: AbortSignal) => json<User>('/users/me', { signal }),
  updateProfile: (name: string) => send<User>('/users/me', { name }, 'PATCH'),
  uploadAvatar: (file: File) => upload<User>('/users/me/avatar', file),
  deleteProfile: (password: string) => send<Ok>('/users/me', { password }, 'DELETE'),
  listRooms: (signal?: AbortSignal) => json<RoomInfo[]>('/rooms', { signal }),
  getRoom: (code: string, signal?: AbortSignal) => json<RoomInfo>(room(code), { signal }),
  createRoom: (input: { title: string; startsAt?: string; allowGuests: boolean; generatePassword: boolean }) =>
    send<CreatedRoom>('/rooms', input),
  invite: (code: string, email: string, password?: string) =>
    send<Ok>(`${room(code)}/invite`, { email, password }),
  join: (code: string, input: { name?: string; password?: string }) =>
    send<Admission>(`${room(code)}/join`, input),
  uploadRoomFile: (code: string, file: File, token: string, signal?: AbortSignal) =>
    upload<Message>(`${room(code)}/files`, file, token, signal),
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

export const passwordHint = 'Щонайменше 8 символів, зокрема літера й цифра. Максимум 72 байти.';
