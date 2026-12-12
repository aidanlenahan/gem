# 002: Store uploaded photos on the API server's disk

**Status:** accepted, 2026-05-13

**Choice.** Uploads go to the API as multipart requests. The API checks the
file's signature (images only), writes it to a local directory and serves it
back from `/uploads/*`. A global cap (20 GB) and per-group settings limit use.

**Why.** Friend groups upload little. Local disk has no per-request cost, no
bucket credentials, and one less service to keep up.

**Cost.** Photos are only as safe as the server's disk and its backups, and
they don't scale across more than one API server. The S3 client remains only
to delete objects from the old setup.

**Revisit if** storage nears the cap, or we run more than one API server.
