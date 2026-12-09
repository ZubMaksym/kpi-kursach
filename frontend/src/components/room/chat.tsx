'use client';

import { Download, Paperclip, Send, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage, type Admission, type Message } from '@/lib/api';
import { displayBytes, displayTime } from '@/lib/presentation';
import { downloadBlob } from '@/lib/recordings';
import { Notice } from '@/components/ui';
import { type SendCommand } from './use-signal';

export function RoomChat({ admission, ready, messages, rememberMessage, send, onClose }: {
  admission: Admission;
  ready: boolean;
  messages: Message[];
  rememberMessage: (message: Message) => void;
  send: SendCommand;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const shouldScroll = useRef(true);
  const request = useRef<AbortController | null>(null);
  const { room, roomToken } = admission;

  useEffect(() => {
    request.current = new AbortController();
    return () => request.current?.abort();
  }, []);

  useEffect(() => {
    if (log.current && shouldScroll.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = text.trim();
    if (!message || !ready || sending) return;
    if ([...message].length > 2000) {
      setError('Повідомлення має містити до 2000 символів.');
      return;
    }
    setSending(true);
    setError('');
    try {
      await send('chat:send', { text: message });
      setText(current => current.trim() === message ? '' : current);
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setSending(false);
    }
  }

  async function shareFile(file?: File) {
    if (!file || !ready || uploading) return;
    if (file.size > 10 * 1024 ** 2 || !file.size) {
      setError('Виберіть непорожній файл розміром до 10 МБ.');
      return;
    }
    setUploading(true);
    setError('');
    const signal = request.current?.signal;
    try {
      const result = await api.uploadRoomFile(room.code, file, roomToken, signal);
      if (!signal?.aborted) rememberMessage(result);
    } catch (problem) {
      if (!signal?.aborted) setError(errorMessage(problem));
    } finally {
      if (!signal?.aborted) setUploading(false);
    }
  }

  async function download(file: NonNullable<Message['file']>) {
    setDownloading(file.id);
    setError('');
    const signal = request.current?.signal;
    try {
      const data = await api.downloadRoomFile(room.code, file.id, roomToken, signal);
      if (!signal?.aborted) downloadBlob(data, file.name);
    } catch (problem) {
      if (!signal?.aborted) setError(errorMessage(problem));
    } finally {
      if (!signal?.aborted) setDownloading(null);
    }
  }

  return <aside className="chat" aria-label="Чат кімнати">
    <header className="chat-head"><h2>Чат кімнати</h2>
      <button type="button" className="icon-button" aria-label="Закрити чат" onClick={onClose}><X size={18} /></button>
    </header>
    <div className="chat-log" role="log" aria-label="Повідомлення" ref={log} onScroll={event => {
      const element = event.currentTarget;
      shouldScroll.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    }}>
      {!messages.length && <p className="hint">У чаті ще немає повідомлень.</p>}
      {messages.map(message => {
        const file = message.file;
        return <article className="chat-message" data-own={message.senderId === admission.participant.id || undefined} key={message.id}>
          <header><strong>{message.senderId === admission.participant.id ? 'Ви' : message.senderName}</strong>
            <time dateTime={message.createdAt}>{displayTime(message.createdAt)}</time></header>
          {message.text && <p>{message.text}</p>}
          {file && <button type="button" className="button button-outline button-small chat-file" disabled={Boolean(downloading)}
            onClick={() => void download(file)}><Download size={15} /><span>{file.name} · {displayBytes(file.size)}</span></button>}
        </article>;
      })}
    </div>
    <form className="chat-composer" onSubmit={sendMessage}>
      <Notice>{error}</Notice>
      {uploading && <p className="hint" role="status">Надсилаємо файл…</p>}
      <div className="chat-input">
        <input ref={fileInput} type="file" className="sr-only" aria-label="Вибрати файл для чату" tabIndex={-1}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            void shareFile(file);
          }} disabled={!ready || uploading} />
        <button className="icon-button" type="button" aria-label="Прикріпити файл" title="Прикріпити файл до 10 МБ"
          onClick={() => fileInput.current?.click()} disabled={!ready || uploading}><Paperclip size={18} /></button>
        <input className="input" name="message" placeholder="Повідомлення…" aria-label="Повідомлення" value={text}
          onChange={event => setText(event.target.value)} />
        <button className="button button-primary chat-send" type="submit" aria-label="Надіслати повідомлення"
          title="Надіслати повідомлення" disabled={!ready || sending || !text.trim()}><Send size={17} /></button>
      </div>
    </form>
  </aside>;
}
