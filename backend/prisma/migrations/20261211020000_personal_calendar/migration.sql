ALTER TABLE "Room"
  ADD COLUMN "calendarId" TEXT,
  ADD COLUMN "calendarPersonal" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "RoomCleanup"
  ADD COLUMN "calendarId" TEXT,
  ADD COLUMN "calendarOwnerId" UUID,
  ADD COLUMN "calendarPersonal" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "CalendarConnection" (
  "userId" UUID NOT NULL,
  "calendarId" TEXT NOT NULL,
  "refreshToken" TEXT NOT NULL,
  CONSTRAINT "CalendarConnection_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "CalendarConnection_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "CalendarOAuthState" (
  "userId" UUID NOT NULL,
  "sessionId" UUID NOT NULL,
  "digest" CHAR(64) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  CONSTRAINT "CalendarOAuthState_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "CalendarOAuthState_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
