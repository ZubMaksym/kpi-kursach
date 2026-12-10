const issuer = 'conference-backend';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const roomCode = /^[a-f0-9]{16}$/;
const cookie = /(?:^|;\s*)conference_session=([^;]*)/;
const jwt = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/;
const safeMethods = ['GET', 'HEAD', 'OPTIONS'];

async function verifiedClaims(token, audience) {
    const segments = token && token.length <= 2048 && jwt.exec(token);
    if (!segments) return null;

    const [, header, payload, signature] = segments;
    try {
        if (JSON.parse(Buffer.from(header, 'base64url').toString()).alg !== 'HS256') return null;
        const key = await crypto.subtle.importKey('raw', Buffer.from(process.env.JWT_SECRET),
            { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
        if (!await crypto.subtle.verify('HMAC', key, Buffer.from(signature, 'base64url'),
            Buffer.from(header + '.' + payload))) return null;

        const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
        const now = Math.floor(Date.now() / 1000);
        if (claims.iss !== issuer || claims.aud !== audience || !Number.isFinite(claims.exp) || claims.exp <= now
            || (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now))
            || typeof claims.sub !== 'string' || !uuid.test(claims.sub)) return null;
        return claims;
    } catch {
        return null;
    }
}

function reject(request, status, code, message) {
    request.headersOut['Content-Type'] = 'application/json';
    request.headersOut['Cache-Control'] = 'no-store';
    request.return(status, JSON.stringify({ code, message }));
}

function permitsOrigin(request) {
    const origin = request.headersIn.Origin;
    return request.headersIn['Sec-Fetch-Site'] !== 'cross-site'
        && (origin === undefined || origin === process.env.APP_URL);
}

async function api(request) {
    if (!safeMethods.includes(request.method) && !permitsOrigin(request)) {
        return reject(request, 403, 'ORIGIN_FORBIDDEN', 'The request origin is forbidden.');
    }

    const path = request.uri.toLowerCase();
    if (/^\/api\/(users\/me(?:\/(?:avatar|calendar(?:\/connect)?))?|auth\/resend-verification|rooms(?:\/(?:stats|[^/]+\/invite))?)\/?$/.test(path)
        || (request.method === 'DELETE' && /^\/api\/rooms\/[^/]+\/?$/.test(path))) {
        const session = cookie.exec(request.headersIn.Cookie || '')?.[1];
        const claims = await verifiedClaims(session, 'account');
        if (!claims || typeof claims.sid !== 'string' || !uuid.test(claims.sid)) {
            return reject(request, 401, 'AUTH_REQUIRED', 'Authentication is required.');
        }
    }

    const files = /^\/api\/rooms\/([^/]+)\/files(?:\/[^/]+)?\/?$/.exec(path);
    if (files) {
        const token = /^Bearer ([\w.-]+)$/i.exec(request.headersIn.Authorization || '')?.[1];
        const claims = await verifiedClaims(token, 'room');
        if (!claims || typeof claims.code !== 'string' || !roomCode.test(claims.code)
            || (claims.sid !== null && (typeof claims.sid !== 'string' || !uuid.test(claims.sid)))) {
            return reject(request, 401, 'INVALID_ROOM_TOKEN', 'A valid room token is required.');
        }
        if (claims.code !== files[1]) {
            return reject(request, 403, 'WRONG_ROOM_TOKEN', 'The token belongs to another room.');
        }
    }
}

function realtime(request) {
    if (!permitsOrigin(request)) reject(request, 403, 'ORIGIN_FORBIDDEN', 'The request origin is forbidden.');
}

export default { api, realtime };
