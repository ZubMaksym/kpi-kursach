\set ON_ERROR_STOP on
BEGIN;

CREATE ROLE videoconf_studio LOGIN NOINHERIT CONNECTION LIMIT 8 PASSWORD :'studio_verifier';
ALTER ROLE videoconf_studio SET default_transaction_read_only = on;
ALTER ROLE videoconf_studio SET statement_timeout = '10s';

GRANT USAGE ON SCHEMA public TO videoconf_studio;
GRANT SELECT (id, email, name, "avatarVersion", "createdAt", "updatedAt")
  ON public."User" TO videoconf_studio;
GRANT SELECT (id, code, title, "ownerId", "allowGuests", locked, "calendarStatus",
              "scheduledAt", "endedAt", "createdAt")
  ON public."Room" TO videoconf_studio;
GRANT SELECT (id, "roomId", "userId", "displayName", "joinedAt")
  ON public."RoomMember" TO videoconf_studio;
GRANT SELECT (id, "roomId", "memberId", "senderName", body, "fileName", "fileSize", "createdAt")
  ON public."ChatMessage" TO videoconf_studio;

COMMIT;
