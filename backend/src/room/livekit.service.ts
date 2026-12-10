import { apiError } from '../common/http-errors';
import { Injectable } from '@nestjs/common';
import { AccessToken, RoomServiceClient, TokenVerifier, TrackSource, TwirpError } from 'livekit-server-sdk';
import { Audit } from '../common/audit';
import { codePattern, uuidPattern } from '../common/input';
import { Settings } from '../common/settings';

export type MediaSource = 'mic' | 'camera';
export type MediaLocks = { micLocked: boolean; cameraLocked: boolean };

@Injectable()
export class LiveKitService {
  private readonly client: RoomServiceClient;
  private readonly verifier: TokenVerifier;

  constructor(private readonly settings: Settings, private readonly audit: Audit) {
    this.client = new RoomServiceClient(settings.livekitUrl.origin, settings.livekitKey, settings.livekitSecret, { requestTimeout: 5 });
    this.verifier = new TokenVerifier(settings.livekitKey, settings.livekitSecret);
  }

  issue(code: string, member: { id: string; displayName: string } & MediaLocks) {
    const token = new AccessToken(this.settings.livekitKey, this.settings.livekitSecret, {
      identity: member.id, name: member.displayName, ttl: '5m',
    });
    token.addGrant({
      room: code,
      roomJoin: true,
      canPublish: true,
      canPublishSources: publishSources(member),
      canSubscribe: true,
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    return token.toJwt();
  }

  async verify(token: string) {
    try {
      const claims = await this.verifier.verify(token);
      if (!claims.video?.roomJoin || typeof claims.video.room !== 'string' || !codePattern.test(claims.video.room)
        || !claims.sub || !uuidPattern.test(claims.sub)) return null;
      return { code: claims.video.room, memberId: claims.sub };
    } catch {
      return null;
    }
  }

  async mute(code: string, memberId: string, source: MediaSource) {
    const trackSource = source === 'mic' ? TrackSource.MICROPHONE : TrackSource.CAMERA;
    try {
      const participant = await this.client.getParticipant(code, memberId);
      const tracks = participant.tracks.filter((track) => track.source === trackSource && !track.muted);
      await Promise.all(tracks.map(({ sid }) => this.client.mutePublishedTrack(code, memberId, sid, true)));
    } catch (error) {
      if (!isMissing(error)) this.fail();
    }
  }

  async otherParticipants(code: string, hostIds: Set<string>) {
    try {
      const participants = await this.client.listParticipants(code);
      return participants.map(({ identity }) => identity).filter(id => !hostIds.has(id));
    } catch (error) {
      if (isMissing(error)) return [];
      return this.fail();
    }
  }

  async hasParticipants(code: string) {
    try {
      return (await this.client.listParticipants(code)).length > 0;
    } catch (error) {
      if (isMissing(error)) return false;
      return this.fail();
    }
  }

  async updateMediaPermissions(code: string, member: { id: string } & MediaLocks) {
    try {
      await this.client.updateParticipant(code, member.id, {
        permission: {
          canPublish: true,
          canPublishSources: publishSources(member),
          canSubscribe: true,
          canPublishData: false,
          canUpdateMetadata: false,
        },
      });
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      return this.fail();
    }
  }

  async kick(code: string, memberId: string) {
    try {
      await this.client.removeParticipant(code, memberId);
    } catch (error) {
      if (!isMissing(error)) this.fail();
    }
  }

  async end(code: string) {
    try {
      await this.client.deleteRoom(code);
    } catch (error) {
      if (!isMissing(error)) this.fail();
    }
  }

  private fail(): never {
    this.audit.write('room.media_failed');
    throw apiError(503, 'MEDIA_UNAVAILABLE', 'The media service is unavailable. Try again later.');
  }
}

function publishSources(member: MediaLocks) {
  const sources = [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO];
  if (!member.micLocked) sources.push(TrackSource.MICROPHONE);
  if (!member.cameraLocked) sources.push(TrackSource.CAMERA);
  return sources;
}

function isMissing(error: unknown) {
  return error instanceof TwirpError && (error.code === 'not_found' || error.status === 404);
}
