export const appOrigin = new URL(process.env.E2E_BASE_URL || 'https://localhost:8443').origin;
export const mailboxApi = new URL('/api/v1', process.env.E2E_MAILPIT_URL || 'http://127.0.0.1:8025').href;
