import { Injectable } from '@nestjs/common';

import { apiError } from '../../common/errors/http-errors';
import { TransportEvents } from '../../common/events/transport-events';
import { uuidPattern } from '../../common/validation/identifiers';
import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import type { AdmittedMember } from './room-access';

const messageSelect = {
  id: true, memberId: true, senderName: true, createdAt: true, body: true, fileName: true, fileSize: true,
} as const;

type MessageRow = Prisma.ChatMessageGetPayload<{ select: typeof messageSelect }>;

function toMessage(row: MessageRow) {
  return {
    id: row.id, senderId: row.memberId, senderName: row.senderName, createdAt: row.createdAt.toISOString(),
    text: row.body, file: row.fileName && row.fileSize !== null ? { id: row.id, name: row.fileName, size: row.fileSize } : null,
  };
}

@Injectable()
export class ChatService {
  constructor(private readonly db: PrismaService, private readonly events: TransportEvents) {}

  async history(roomId: string) {
    const rows = await this.db.chatMessage.findMany({
      where: { roomId }, select: messageSelect, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toMessage);
  }

  async send(actor: AdmittedMember, text: string) {
    if (text.includes('\0')) throw apiError(400, 'INVALID_MESSAGE', 'The message contains an invalid character.');
    return this.save(actor, { body: text });
  }

  async upload(actor: AdmittedMember, file?: Express.Multer.File) {
    if (!file?.size) throw apiError(400, 'FILE_REQUIRED', 'Select a non-empty file.');

    const name = safeFilename(file.originalname);
    return this.save(actor, { fileName: name, fileSize: file.size, fileBytes: new Uint8Array(file.buffer) });
  }

  async download(roomId: string, id: string) {
    if (!uuidPattern.test(id)) throw missingFile();
    const row = await this.db.chatMessage.findFirst({
      where: { id, roomId, fileBytes: { not: null } },
      select: { fileName: true, fileBytes: true },
    });
    if (!row?.fileBytes || !row.fileName) throw missingFile();
    return { data: Buffer.from(row.fileBytes), disposition: attachment(row.fileName) };
  }

  private async save(
    actor: AdmittedMember, data: Pick<Prisma.ChatMessageUncheckedCreateInput, 'body' | 'fileName' | 'fileSize' | 'fileBytes'>,
  ) {
    const row = await this.db.chatMessage.create({
      data: {
        ...data, roomId: actor.room.id, memberId: actor.member.id, senderName: actor.member.displayName,
      },
      select: messageSelect,
    });
    const message = toMessage(row);
    this.events.emit('chat', actor.room.code, message);

    return message;
  }
}

function safeFilename(original: string) {
  // Browser multipart filenames are UTF-8, while Multer decodes header parameters as Latin-1.
  if (/^[\u0000-\u00ff]+$/.test(original)) {
    try {
      original = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(original, 'latin1'));
    } catch {
      // Preserve legacy Latin-1 names that do not form valid UTF-8.
    }
  }
  const basename = original.split(/[\\/]/).pop() || '';
  const name = [...basename.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim()].slice(0, 180).join('');
  return name && name !== '.' && name !== '..' ? name : 'file';
}

function attachment(name: string) {
  const fallback = name.replace(/[^a-zA-Z0-9_. -]/g, '_');
  const encoded = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (character) => '%' + character.charCodeAt(0).toString(16));
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function missingFile() { return apiError(404, 'FILE_NOT_FOUND', 'The file was not found in this room.'); }
