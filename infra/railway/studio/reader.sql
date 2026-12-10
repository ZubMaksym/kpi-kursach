\set ON_ERROR_STOP on
BEGIN;

\if :{?studio_verifier}
SELECT format('CREATE ROLE videoconf_studio LOGIN NOINHERIT CONNECTION LIMIT 8 PASSWORD %L', :'studio_verifier')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'videoconf_studio')
\gexec
\endif
ALTER ROLE videoconf_studio SET default_transaction_read_only = on;
ALTER ROLE videoconf_studio SET statement_timeout = '10s';
ALTER ROLE videoconf_studio SET search_path TO studio;

CREATE SCHEMA IF NOT EXISTS studio;
REVOKE ALL ON SCHEMA studio FROM PUBLIC;
GRANT USAGE ON SCHEMA studio TO videoconf_studio;

CREATE OR REPLACE VIEW studio."User" AS
SELECT id, email, name, "avatarVersion", "createdAt", "updatedAt" FROM public."User";

CREATE OR REPLACE VIEW studio."Room" AS
SELECT id, code, title, "ownerId", "allowGuests", locked, "calendarStatus",
       "scheduledAt", "endedAt", "createdAt" FROM public."Room";

CREATE OR REPLACE VIEW studio."RoomMember" AS
SELECT id, "roomId", "userId", "displayName", "joinedAt" FROM public."RoomMember";

CREATE OR REPLACE VIEW studio."ChatMessage" AS
SELECT id, "roomId", "memberId", "senderName", body, "fileName", "fileSize", "createdAt"
FROM public."ChatMessage";

GRANT SELECT ON studio."User", studio."Room", studio."RoomMember", studio."ChatMessage" TO videoconf_studio;
REVOKE SELECT (id, email, name, "avatarVersion", "createdAt", "updatedAt")
  ON public."User" FROM videoconf_studio;
REVOKE SELECT (id, code, title, "ownerId", "allowGuests", locked, "calendarStatus",
               "scheduledAt", "endedAt", "createdAt")
  ON public."Room" FROM videoconf_studio;
REVOKE SELECT (id, "roomId", "userId", "displayName", "joinedAt")
  ON public."RoomMember" FROM videoconf_studio;
REVOKE SELECT (id, "roomId", "memberId", "senderName", body, "fileName", "fileSize", "createdAt")
  ON public."ChatMessage" FROM videoconf_studio;
REVOKE USAGE ON SCHEMA public FROM videoconf_studio;

COMMIT;
