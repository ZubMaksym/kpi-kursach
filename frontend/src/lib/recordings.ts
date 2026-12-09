export type LocalRecording = {
  id: string;
  owner: string;
  title: string;
  startedAt: string;
  file: Blob;
};

const storeName = 'recordings';
const filenameDate = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short' });

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('videoconfpro', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(storeName, { keyPath: 'id' });
      store.createIndex('owner', 'owner');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withRecordings<Result>(
  mode: IDBTransactionMode, makeRequest: (store: IDBObjectStore) => IDBRequest<Result>,
) {
  const db = await openDatabase();
  try {
    return await new Promise<Result>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const request = makeRequest(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function listRecordings(owner: string) {
  const records = await withRecordings<LocalRecording[]>('readonly', store => store.index('owner').getAll(owner));
  return records.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function saveRecording(record: LocalRecording) {
  await withRecordings('readwrite', store => store.put(record));
}

export async function deleteRecording(id: string) {
  await withRecordings('readwrite', store => store.delete(id));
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

export function downloadRecording(record: LocalRecording) {
  const ext = record.file.type.startsWith('video/mp4') ? 'mp4' : 'webm';
  const name = record.title.replace(/[<>:"/\\|?*]/gu, '-').slice(0, 70);
  downloadBlob(record.file, `${name}-${filenameDate.format(new Date(record.startedAt))}.${ext}`);
}
