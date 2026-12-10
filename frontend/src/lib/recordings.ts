import { ApiError, verifySession } from './api';
import { UiError } from './errors';
import { observeSessionChange } from './session-events';

export type LocalRecording = {
  id: string;
  owner: string;
  title: string;
  startedAt: string;
  file: Blob;
};

export type RecordingSummary = Omit<LocalRecording, 'file'> & { size: number };

const storeName = 'recordings';
const chunksStore = 'recordingChunks';
const filenameDate = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short' });
type RecordingDetails = Omit<LocalRecording, 'file'>;
type RecordingPart = RecordingDetails & { index: number; file: Blob };

export type RecordingDraft = { append: (file: Blob) => void; flush: () => Promise<void>; release: () => void };

function draftLock(id: string) {
  return `videoconfpro.recording.${id}`;
}

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('videoconfpro', 2);
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion < 1) db.createObjectStore(storeName, { keyPath: 'id' }).createIndex('owner', 'owner');
      const chunks = db.createObjectStore(chunksStore, { keyPath: ['id', 'index'] });
      chunks.createIndex('owner', 'owner');
      chunks.createIndex('id', 'id');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStores<Result>(
  stores: string[], mode: IDBTransactionMode, makeRequest: (transaction: IDBTransaction) => IDBRequest<Result>,
  signal?: AbortSignal,
) {
  const db = await openDatabase();
  try {
    signal?.throwIfAborted();
    return await new Promise<Result>((resolve, reject) => {
      const transaction = db.transaction(stores, mode);
      const request = makeRequest(transaction);
      const abort = () => {
        try { transaction.abort(); } catch { /* The transaction already finished. */ }
      };
      signal?.addEventListener('abort', abort, { once: true });
      transaction.oncomplete = () => {
        signal?.removeEventListener('abort', abort);
        resolve(request.result);
      };
      transaction.onabort = () => {
        signal?.removeEventListener('abort', abort);
        reject(signal?.aborted ? signal.reason : transaction.error);
      };
    });
  } finally {
    db.close();
  }
}

function withRecordings<Result>(
  mode: IDBTransactionMode, makeRequest: (store: IDBObjectStore) => IDBRequest<Result>, signal?: AbortSignal,
) {
  return withStores([storeName], mode, transaction => makeRequest(transaction.objectStore(storeName)), signal);
}

async function withSessionSignal<Result>(operation: (signal: AbortSignal) => Promise<Result>, parent?: AbortSignal) {
  const request = new AbortController();
  const cancel = () => request.abort(parent?.reason);
  parent?.addEventListener('abort', cancel, { once: true });
  if (parent?.aborted) cancel();
  const unsubscribe = observeSessionChange(() => request.abort(new ApiError(409, 'The current account changed.', 'ACCOUNT_CHANGED')));
  try {
    request.signal.throwIfAborted();
    return await operation(request.signal);
  } finally {
    unsubscribe();
    parent?.removeEventListener('abort', cancel);
  }
}

export async function listRecordings(owner: string, signal?: AbortSignal): Promise<RecordingSummary[]> {
  return withSessionSignal(async access => {
    await verifySession(owner, access);
    await recoverDrafts(owner, access);
    const records = await withRecordings<LocalRecording[]>('readonly', store => store.index('owner').getAll(owner), access);
    access.throwIfAborted();
    return records.map(({ file, ...record }) => ({ ...record, size: file.size }))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, signal);
}

export async function countRecordings(owner: string, signal?: AbortSignal): Promise<number> {
  return withSessionSignal(async access => {
    await verifySession(owner, access);
    await recoverDrafts(owner, access);
    const count = await withRecordings('readonly', store => store.index('owner').count(owner), access);
    access.throwIfAborted();
    return count;
  }, signal);
}

export async function saveRecording(record: LocalRecording, signal?: AbortSignal) {
  await withStores([storeName, chunksStore], 'readwrite', transaction => {
    const range = IDBKeyRange.bound([record.id, 0], [record.id, Number.MAX_SAFE_INTEGER]);
    transaction.objectStore(chunksStore).delete(range);
    return transaction.objectStore(storeName).put(record);
  }, signal);
}

export async function openRecordingDraft(details: RecordingDetails, signal: AbortSignal): Promise<RecordingDraft | null> {
  if (!navigator.locks) return null;
  return new Promise((resolve, reject) => {
    // Only the recording tab owns this lock. A subsequent tab may recover the same chunks once it closes.
    void navigator.locks.request(draftLock(details.id), { signal }, () => new Promise<void>(release => {
      let index = 0;
      let pending = Promise.resolve();
      resolve({
        append(file) {
          const part: RecordingPart = { ...details, index: index++, file };
          pending = pending.then(async () => {
            await withStores([chunksStore], 'readwrite', transaction => transaction.objectStore(chunksStore).put(part));
          }).catch(() => {
            // The active recorder still holds the complete file in memory for a normal stop.
          });
        },
        flush: () => pending,
        release,
      });
    })).catch(reject);
  });
}

async function recoverDrafts(owner: string, signal: AbortSignal) {
  if (!navigator.locks) return;
  const keys = await withStores([chunksStore], 'readonly',
    transaction => transaction.objectStore(chunksStore).index('owner').getAllKeys(owner), signal);
  const ids = new Set(keys.map(key => (key as [string, number])[0]));
  for (const id of ids) {
    await navigator.locks.request(draftLock(id), { ifAvailable: true }, async lock => {
      signal.throwIfAborted();
      if (!lock) return;
      const parts = await withStores<RecordingPart[]>([chunksStore], 'readonly',
        transaction => transaction.objectStore(chunksStore).index('id').getAll(id), signal);
      if (!parts.length || parts[0].owner !== owner || parts[0].index !== 0) return;
      // Only the contiguous prefix from the container header can be played.
      const prefix: Blob[] = [];
      for (const part of parts) {
        if (part.index !== prefix.length) break;
        prefix.push(part.file);
      }
      const { title, startedAt, file } = parts[0];
      await saveRecording({ id, owner, title, startedAt, file: new Blob(prefix, { type: file.type }) }, signal);
    });
  }
}

function recordingMissing() {
  return new UiError('RECORDING_NOT_FOUND', 'The recording does not belong to the current user.');
}

export async function deleteRecording(id: string, owner: string, signal?: AbortSignal) {
  await withSessionSignal(async access => {
    await verifySession(owner, access);
    const record = await withRecordings<LocalRecording | undefined>('readwrite', store => {
      const request = store.get(id);
      request.onsuccess = () => {
        if (!access.aborted && request.result?.owner === owner) store.delete(id);
      };
      return request;
    }, access);
    if (record?.owner !== owner) throw recordingMissing();
  }, signal);
}

export function downloadBlob(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function downloadRecordingFile(record: LocalRecording) {
  const ext = record.file.type.startsWith('video/mp4') ? 'mp4' : 'webm';
  const name = record.title.replace(/[<>:"/\\|?*]/gu, '-').slice(0, 70);
  downloadBlob(record.file, `${name}-${filenameDate.format(new Date(record.startedAt))}.${ext}`);
}


export async function downloadRecording(record: LocalRecording, signal?: AbortSignal) {
  await withSessionSignal(async access => {
    await verifySession(record.owner, access);
    downloadRecordingFile(record);
  }, signal);
}

export async function downloadSavedRecording(id: string, owner: string, signal?: AbortSignal) {
  await withSessionSignal(async access => {
    await verifySession(owner, access);
    const record = await withRecordings<LocalRecording | undefined>('readonly', store => store.get(id), access);
    access.throwIfAborted();
    if (record?.owner !== owner) throw recordingMissing();
    downloadRecordingFile(record);
  }, signal);
}
