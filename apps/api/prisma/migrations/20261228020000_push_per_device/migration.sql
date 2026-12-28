-- One subscription per device instead of one per person.
DELETE FROM "NotificationSubscription" a USING "NotificationSubscription" b
WHERE a."endpoint" = b."endpoint" AND a."updatedAt" < b."updatedAt";
DELETE FROM "NotificationSubscription" a USING "NotificationSubscription" b
WHERE a."endpoint" = b."endpoint" AND a."id" < b."id";

DROP INDEX "NotificationSubscription_userId_key";
CREATE UNIQUE INDEX "NotificationSubscription_endpoint_key" ON "NotificationSubscription"("endpoint");
CREATE INDEX "NotificationSubscription_userId_idx" ON "NotificationSubscription"("userId");
