ALTER TABLE "MediaAsset" ADD COLUMN "thumbUrl" TEXT;

-- Photos used to keep where they were taken. Forget that for the ones already stored.
UPDATE "MediaAsset"
SET "exifData" = "exifData"
  - 'GPSLatitude' - 'GPSLongitude' - 'GPSAltitude' - 'GPSLatitudeRef' - 'GPSLongitudeRef'
  - 'latitude' - 'longitude' - 'Artist' - 'Copyright'
WHERE jsonb_typeof("exifData") = 'object';
