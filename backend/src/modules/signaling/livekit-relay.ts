import { HttpException, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import { request as httpRequest, STATUS_CODES, type IncomingMessage, type Server } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Duplex } from 'node:stream';

import { Audit } from '../../audit/audit.service';
import { apiError, errorDetails } from '../../common/errors/http-errors';
import { type Revocation, TransportEvents } from '../../common/events/transport-events';
import { Settings } from '../../config/settings';
import { LiveKitService } from '../rooms/livekit.service';
import { endedRoom, RoomAccess, type RoomCredentials } from '../rooms/room-access';
import { RoomService } from '../rooms/room.service';

const prefix = '/livekit';
const signalPath = /^\/livekit\/rtc(?:\/[a-z0-9_-]+)*\/?$/;
type Upstream = { path: string; token: string };
type RelaySocket = { credentials: RoomCredentials; upgraded: boolean };

@Injectable()
export class LiveKitRelay implements OnModuleDestroy {
  private server?: Server;
  private readonly sockets = new Map<Duplex, RelaySocket>();

  constructor(
    private readonly settings: Settings,
    private readonly livekit: LiveKitService,
    private readonly access: RoomAccess,
    private readonly rooms: RoomService,
    private readonly events: TransportEvents,
    private readonly audit: Audit,
  ) {}

  bind(server: Server) {
    this.server = server;
    server.on('upgrade', this.upgrade);
    this.events.on('revoked', this.revoke);
    this.events.on('mediaPermissions', this.mediaPermissions);
  }

  onModuleDestroy() {
    this.server?.off('upgrade', this.upgrade);
    this.events.off('revoked', this.revoke);
    this.events.off('mediaPermissions', this.mediaPermissions);
    for (const socket of this.sockets.keys()) socket.destroy();
  }

  handleHttp = async (request: Request, response: Response, next: NextFunction) => {
    const path = request.url.split('?')[0];
    if (path !== prefix && !path.startsWith(prefix + '/')) return next();

    try {
      const path = this.inspect(request);

      const credentials = await this.credentials(request);
      const { member, room } = await this.access.authorize(credentials);

      const upstream = await this.authorizedUpstream(path, room.code, member);
      if (response.destroyed) return;

      const relay = this.forward(upstream);
      relay.once('response', incoming => {
        response.statusCode = incoming.statusCode || 502;
        if (incoming.headers['content-type']) response.setHeader('Content-Type', incoming.headers['content-type']);
        response.setHeader('Cache-Control', 'no-store');
        incoming.on('error', () => response.destroy());
        incoming.pipe(response);
      });
      response.once('close', () => relay.destroy());
      relay.once('error', () => {
        this.audit.write('signal.upstream_failed');
        if (response.headersSent) response.destroy();
        else response.status(502).json({ code: 'UPSTREAM_UNAVAILABLE', message: 'The media signaling service is unavailable.' });
      });
      relay.end();
    } catch (error) {
      const failure = this.failure(error);
      if (!response.headersSent) response.status(failure.status).json({ code: failure.code, message: failure.message });
    }
  };

  private readonly upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = request.url?.split('?')[0] || '';
    if (path === '/socket.io' || path === '/socket.io/') return;
    socket.on('error', () => socket.destroy());
    void this.open(request, socket, head).catch((error: unknown) => {
      const failure = this.failure(error);
      this.reject(socket, failure.status, failure.message, failure.code);
    });
  };

  private async open(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const path = this.inspect(request);

    const credentials = await this.credentials(request);
    await this.access.exclusive(credentials.code, async () => {
      const { member, room } = await this.access.authorize(credentials);
      if (await this.rooms.expireEmpty(room)) throw endedRoom();

      const upstream = await this.authorizedUpstream(path, room.code, member);
      if (socket.destroyed) return;

      const active = { credentials: { ...credentials, sessionId: member.sessionId }, upgraded: false };
      this.sockets.set(socket, active);
      this.access.trackPresence(room.code, socket, true);
      socket.once('close', () => {
        this.sockets.delete(socket);
        this.access.trackPresence(room.code, socket, false);
        if (!this.access.hasPresence(room.code)) {
          void this.rooms.expireIfEmpty(room.code).catch(() => this.audit.write('room.cleanup_failed'));
        }
      });

      const relay = this.forward(upstream, request);
      socket.once('close', () => relay.destroy());
      relay.once('response', incoming => {
        incoming.resume();
        this.reject(socket, incoming.statusCode || 502, 'The media server rejected the connection.', 'UPSTREAM_UNAVAILABLE');
      });
      relay.once('error', () => {
        this.audit.write('signal.upstream_failed');
        this.reject(socket, 502, 'The media signaling service is unavailable.', 'UPSTREAM_UNAVAILABLE');
      });
      relay.once('upgrade', (incoming, remote, upstreamHead) => {
        if (socket.destroyed) {
          remote.destroy();
          return;
        }

        active.upgraded = true;
        remote.setTimeout(0);
        const headers = Object.entries(incoming.headers)
          .filter(([name]) => ['upgrade', 'connection', 'sec-websocket-accept', 'sec-websocket-extensions', 'sec-websocket-protocol'].includes(name))
          .map(([name, value]) => `${name}: ${value}`);
        socket.write(['HTTP/1.1 101 Switching Protocols', ...headers, '', ''].join('\r\n'));
        if (upstreamHead.length) socket.write(upstreamHead);
        if (head.length) remote.write(head);
        remote.once('close', () => socket.destroy());
        remote.once('error', () => socket.destroy());
        socket.once('close', () => remote.destroy());
        socket.pipe(remote).pipe(socket);
      });
      relay.end();
    });
  }

  private inspect(request: IncomingMessage) {
    const target = request.url || '';
    if (!signalPath.test(target.split('?')[0])) throw apiError(404, 'NOT_FOUND', 'The signaling resource was not found.');
    if (request.method !== 'GET') throw apiError(405, 'METHOD_NOT_ALLOWED', 'The signaling method is not allowed.');
    if (!this.settings.allowsOrigin(request.headers.origin)) {
      throw apiError(403, 'ORIGIN_FORBIDDEN', 'The connection origin is forbidden.');
    }
    return target.slice(prefix.length);
  }

  private async credentials(request: IncomingMessage) {
    const query = new URL(request.url!, 'http://relay.invalid').searchParams.getAll('access_token');
    const bearer = /^Bearer ([\w.-]+)$/i.exec(request.headers.authorization || '')?.[1];
    const token = query[0] || bearer;
    if (!token || token.length > 4096 || query.length > 1 || (query[0] && bearer && query[0] !== bearer)) {
      throw apiError(401, 'INVALID_LIVEKIT_TOKEN', 'A valid LiveKit token is required.');
    }

    const credentials = await this.livekit.verify(token);
    if (!credentials) throw apiError(401, 'INVALID_LIVEKIT_TOKEN', 'A valid LiveKit token is required.');
    return credentials;
  }

  private async authorizedUpstream(path: string, code: string, member: Awaited<ReturnType<RoomAccess['authorize']>>['member']) {
    // The browser may reconnect with its original token. Keep its identity and replace stale grants.
    const token = await this.livekit.issue(code, member);
    const target = new URL(path, 'http://relay.invalid');
    if (target.searchParams.has('access_token')) target.searchParams.set('access_token', token);
    return { path: target.pathname + target.search, token };
  }

  private forward(upstream: Upstream, upgrade?: IncomingMessage) {
    const headers: Record<string, string> = { authorization: `Bearer ${upstream.token}` };
    if (upgrade) {
      headers.connection = 'Upgrade';
      headers.upgrade = 'websocket';
      for (const name of ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions']) {
        const value = upgrade.headers[name];
        if (typeof value === 'string') headers[name] = value;
      }
    }
    const send = this.settings.livekitUrl.protocol === 'https:' ? httpsRequest : httpRequest;
    const relay = send(this.settings.livekitUrl.origin, { path: upstream.path, method: 'GET', headers });
    relay.setTimeout(8000, () => relay.destroy(new Error('Upstream timeout')));

    return relay;
  }

  private readonly revoke = (request: Revocation) => {
    for (const [socket, { credentials, upgraded }] of this.sockets) {
      const matches = 'code' in request
        ? request.code === credentials.code && (!request.memberId || request.memberId === credentials.memberId)
        : credentials.sessionId !== null && request.sessionIds.includes(credentials.sessionId);
      if (!matches) continue;
      if (upgraded) setTimeout(() => socket.destroy(), 500).unref();
      else socket.destroy();
      if (!('code' in request)) {
        void this.livekit.kick(credentials.code, credentials.memberId).catch(() => {});
      }
    }
  };

  private readonly mediaPermissions = (code: string, memberId: string, reconnect: boolean) => {
    for (const [socket, { credentials, upgraded }] of this.sockets) {
      if (credentials.code === code && credentials.memberId === memberId && (reconnect || !upgraded)) {
        socket.destroy();
      }
    }
  };

  private failure(error: unknown) {
    if (!(error instanceof HttpException)) this.audit.write('signal.connection_failed');
    return { status: error instanceof HttpException ? error.getStatus() : 500, ...errorDetails(error) };
  }

  private reject(socket: Duplex, status: number, message: string, code: string) {
    if (socket.destroyed || socket.writableEnded) return;
    const body = JSON.stringify({ code, message });
    socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] || 'Error'}\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }
}
