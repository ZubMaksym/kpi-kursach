CREATE TABLE "AuditEntry" (
    "id" BIGSERIAL PRIMARY KEY,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "event" VARCHAR(64) NOT NULL,
    "status" INTEGER
);

CREATE INDEX "AuditEntry_occurredAt_idx" ON "AuditEntry" ("occurredAt");
