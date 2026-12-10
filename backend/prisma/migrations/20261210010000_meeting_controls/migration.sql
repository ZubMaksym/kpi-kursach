ALTER TABLE "Room" ADD COLUMN "endsAt" TIMESTAMP(3);
UPDATE "Room"
SET "endsAt" = "scheduledAt" + INTERVAL '1 hour'
WHERE "scheduledAt" IS NOT NULL;

ALTER TABLE "Room" ADD CONSTRAINT "Room_scheduled_window_check"
CHECK ("endsAt" IS NULL OR ("scheduledAt" IS NOT NULL AND "endsAt" > "scheduledAt"));
CREATE INDEX "Room_endedAt_endsAt_idx" ON "Room"("endedAt", "endsAt");

ALTER TABLE "RoomMember"
ADD COLUMN "handRaised" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "micLocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "cameraLocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "micRequested" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "cameraRequested" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "RoomCleanup" (
    "code" VARCHAR(32) NOT NULL,
    "roomId" UUID NOT NULL,
    "mediaPending" BOOLEAN NOT NULL,
    "calendarPending" BOOLEAN NOT NULL,
    "retryAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RoomCleanup_pkey" PRIMARY KEY ("code")
);
CREATE INDEX "RoomCleanup_retryAt_idx" ON "RoomCleanup"("retryAt");
