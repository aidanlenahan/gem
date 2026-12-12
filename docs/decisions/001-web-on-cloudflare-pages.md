# 001: Serve the web app from Cloudflare Pages

**Status:** accepted, 2026-12-10

**Choice.** The built React app is uploaded to Cloudflare Pages: the `main`
branch is production, `staging` is staging. Only the API runs on our server.

**Why.** Before this, the server ran `vite preview`, which Vite says is not for
production. Pages is free for this traffic, serves from Cloudflare's network,
and keeps the site up while the API restarts or the server reboots.

**Cost.** The web app and API now live on different hosts, so the API's CORS
list and cookie settings must name the web origins exactly.

**Revisit if** the web app needs server-side rendering, or Pages' free limits
are reached.
