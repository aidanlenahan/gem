# gem-help-forwarder

Email Worker behind `help@gem.alenahan.net`. Forwards each message to every
address in `FORWARD_TO` (see `wrangler.jsonc`).

Deploy: `CLOUDFLARE_API_TOKEN=... npx wrangler deploy` from this directory, then
point the Email Routing rule for `help@gem.alenahan.net` at the worker.

To add or remove a recipient, verify it under Email Routing > Destination
addresses first, then edit `FORWARD_TO` and redeploy.
