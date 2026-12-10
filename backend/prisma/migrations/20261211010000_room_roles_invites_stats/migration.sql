CREATE TYPE "RoomKind" AS ENUM ('meeting', 'interview');

ALTER TABLE "Room"
    ADD COLUMN "kind" "RoomKind" NOT NULL DEFAULT 'meeting',
    ADD COLUMN "conductedAt" TIMESTAMP(3);

CREATE TABLE "RoomModerator" (
    "roomId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    CONSTRAINT "RoomModerator_pkey" PRIMARY KEY ("roomId", "userId"),
    CONSTRAINT "RoomModerator_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RoomModerator_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "RoomInvitation" (
    "roomId" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RoomInvitation_pkey" PRIMARY KEY ("roomId", "email"),
    CONSTRAINT "RoomInvitation_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "AttendanceInterval" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "observedUntil" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AttendanceInterval_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AttendanceInterval_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "RoomModerator_userId_idx" ON "RoomModerator"("userId");
CREATE INDEX "RoomInvitation_email_idx" ON "RoomInvitation"("email");
CREATE INDEX "AttendanceInterval_userId_idx" ON "AttendanceInterval"("userId");
