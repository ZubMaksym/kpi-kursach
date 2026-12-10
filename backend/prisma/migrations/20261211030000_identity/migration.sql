ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

CREATE TABLE "EmailVerification" (
    "userId" UUID NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    CONSTRAINT "EmailVerification_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "EmailVerification_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "EmailVerification_digest_key" ON "EmailVerification"("digest");

CREATE TABLE "RevokedSession" (
    "id" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RevokedSession_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RevokedSession_expiresAt_idx" ON "RevokedSession"("expiresAt");

-- Record revocation in the same transaction, including deletions by older replicas.
CREATE FUNCTION record_session_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC') THEN
        INSERT INTO "RevokedSession" ("id", "expiresAt")
        VALUES (OLD."id", OLD."expiresAt")
        ON CONFLICT ("id") DO NOTHING;
    END IF;
    RETURN OLD;
END;
$$;

CREATE TRIGGER session_revocation_after_delete
AFTER DELETE ON "Session"
FOR EACH ROW EXECUTE FUNCTION record_session_revocation();
