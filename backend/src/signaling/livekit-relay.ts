import { HttpException, Injectable, OnModuleDestroy, UnauthorizedException } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import { request as httpRequest, STATUS_CODES, type IncomingMessage, type Server } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Duplex } from 'node:stream';
import { Audit } from '../common/audit';
import { Settings } from '../common/settings';
import { type Revocation, TransportEvents } from '../common/transport-events';
import { LiveKitService } from '../room/livekit.service';
import { RoomAccess, type RoomCredentials } from '../room/room-access';

const prefix = '/livekit';
const signalPath = /^\/livekit\/rtc(?:\/[a-z0-9_-]+)*\/?$/;
type Upstream = { path: string; bearer?: string };
type RelaySocket = { credentials: RoomCredentials; upgraded: boolean };

@Injectable()
export class LiveKitRelay implements OnModuleDestroy {
  private server?: Server;
  private readonly sockets = new Map<Duplex, RelaySocket>();

  constructor(
    private readonly settings: Settings,
    private readonly livekit: LiveKitService,
    private readonly access: RoomAccess,
    private readonly events: TransportEvents,
    private readonly audit: Audit,
  ) {}

  bind(server: Server) {
    this.server = server;
    server.on('upgrade', this.upgrade);
    this.events.on('revoked', this.revoke);
  }

  onModuleDestroy() {
    this.server?.off('upgrade', this.upgrade);
    this.events.off('revoked', this.revoke);
    for (const socket of this.sockets.keys()) socket.destroy();
  }

  handleHttp = async (request: Request, response: Response, next: NextFunction) => {
    const path = request.url.split('?')[0];
    if (path !== prefix && !path.startsWith(prefix + '/')) return next();
    try {
      const upstream = this.inspect(request);
      const credentials = await this.credentials(request);
      await this.access.authorize(credentials);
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
        else response.status(502).json({ message: 'Сигналінг медіасервера недоступний.' });
      });
      relay.end();
    } catch (error) {
      const failure = this.failure(error);
      if (!response.headersSent) response.status(failure.status).json({ message: failure.message });
    }
  };

  private readonly upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = request.url?.split('?')[0] || '';
    if (path === '/socket.io' || path === '/socket.io/') return;
    socket.on('error', () => socket.destroy());
    void this.open(request, socket, head).catch((error: unknown) => {
      const failure = this.failure(error);
      this.reject(socket, failure.status, failure.message);
    });
  };

  private async open(request: IncomingMessage, socket: Duplex, head: Buffer) {
    const upstream = this.inspect(request);
    const credentials = await this.credentials(request);
    await this.access.exclusive(credentials.code, async () => {
      const { member } = await this.access.authorize(credentials);
      if (socket.destroyed) return;
      const active = { credentials: { ...credentials, sessionId: member.sessionId }, upgraded: false };
      this.sockets.set(socket, active);
      socket.once('close', () => this.sockets.delete(socket));

      const relay = this.forward(upstream, request);
      socket.once('close', () => relay.destroy());
      relay.once('response', incoming => {
        incoming.resume();
        this.reject(socket, incoming.statusCode || 502, 'Медіасервер відхилив підключення.');
      });
      relay.once('error', () => {
        this.audit.write('signal.upstream_failed');
        this.reject(socket, 502, 'Сигналінг медіасервера недоступний.');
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

  private inspect(request: IncomingMessage): Upstream {
    const target = request.url || '';
    if (!signalPath.test(target.split('?')[0])) throw new HttpException('Ресурс сигналінгу не знайдено.', 404);
    if (request.method !== 'GET') throw new HttpException('Метод сигналінгу недоступний.', 405);
    if (!this.settings.allowsOrigin(request.headers.origin)) {
      throw new HttpException('Заборонене джерело підключення.', 403);
    }
    return { path: target.slice(prefix.length), bearer: request.headers.authorization };
  }

  private async credentials(request: IncomingMessage) {
    const query = new URL(request.url!, 'http://relay.invalid').searchParams.getAll('access_token');
    const bearer = /^Bearer ([\w.-]+)$/i.exec(request.headers.authorization || '')?.[1];
    const token = query[0] || bearer;
    if (!token || token.length > 4096 || query.length > 1 || (query[0] && bearer && query[0] !== bearer)) {
      throw new UnauthorizedException('Потрібен дійсний токен LiveKit.');
    }
    const credentials = await this.livekit.verify(token);
    if (!credentials) throw new UnauthorizedException('Потрібен дійсний токен LiveKit.');
    return credentials;
  }

  private forward(upstream: Upstream, upgrade?: IncomingMessage) {
    const headers: Record<string, string> = {};
    if (upstream.bearer) headers.authorization = upstream.bearer;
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

  private failure(error: unknown) {
    if (error instanceof HttpException) return { status: error.getStatus(), message: error.message };
    this.audit.write('signal.connection_failed');
    return { status: 500, message: 'Сервер не зміг перевірити підключення.' };
  }

  private reject(socket: Duplex, status: number, message: string) {
    if (socket.destroyed || socket.writableEnded) return;
    const body = JSON.stringify({ message });
    socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] || 'Error'}\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }
}
