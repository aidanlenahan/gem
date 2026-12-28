-- These already said "set null when the person is deleted", but didn't allow null.
ALTER TABLE "Event" ALTER COLUMN "createdById" DROP NOT NULL;
ALTER TABLE "EventInvite" ALTER COLUMN "invitedById" DROP NOT NULL;
ALTER TABLE "MediaAsset" ALTER COLUMN "uploaderId" DROP NOT NULL;
