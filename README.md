# CloudSound

An Apple Music-style PWA for hosting and streaming DJ mixes on Cloudflare Workers, Workers Static Assets, D1, and R2—locked down to stay strictly within Cloudflare's free tier.

- **Player**: `https://<your-worker>.workers.dev`
- **Mix Studio (Admin)**: `https://<your-worker>.workers.dev/admin` (manual navigation, gated behind Cloudflare Zero Trust Access)

## Free-Tier Guardrails
CloudSound tracks usage in D1 (`usage_daily`) and enforces hard lockouts well below Cloudflare's free limits:

| Resource | Cloudflare Free Tier | CloudSound Hard Cap | Behavior when reached |
|---|---|---|---|
| R2 Storage | 10 GB-month / mo | **8.5 GB** | Blocks new uploads (`507`) |
| R2 Class A Ops | 1,000,000 / mo | **700,000 / mo** | Blocks writes/uploads (`429`) |
| R2 Class B Ops | 10,000,000 / mo | **7,500,000 / mo** | Locks `/media/*` playback (`503`) until next UTC month |
| R2 Class B Daily Burst | — | **70,000 / day** | Locks `/media/*` playback (`503`) until 00:00 UTC |
| Daily Bandwidth | Unmetered egress | **50 GiB / day** | Locks `/media/*` playback (`503`) until 00:00 UTC |
| Worker API/Media Requests | 100,000 / day | **75,000 / day** | Locks `/media/*` & catalog API (`503`) until 00:00 UTC |
| Static Assets (UI) | Unlimited | Unlimited | Always served free; shows lockout screen if paused |

## Zero Trust Admin & Anti-Abuse Protections
- **Cloudflare Zero Trust Access**: `/admin`, `/admin.html`, `/admin.js`, and `/api/admin/*` are gated by Cloudflare Access (OTP email policy) and cryptographically verified inside the Worker via RS256 JWKS (`Cf-Access-Jwt-Assertion`).
- **Rate Limiting & Signed URLs**: Per-IP Workers Rate Limiting (`RL_API`, `RL_STREAM`, `RL_DOWNLOAD`, `RL_ART`) runs before D1/R2 reads; audio playback and offline download URLs require short-lived `/24` or `/48` IP-prefix-bound HMAC tokens (`?t=...`); streaming HTTP `206` Ranges are clamped to 4 MiB chunks; cross-site audio hotlinking (`Sec-Fetch-Site: cross-site`) is blocked (`403`).
- **Offline Downloads**: Listeners can download mixes directly from the Player Sheet, Notes view, or `•••` menu when enabled (toggleable in Studio under **Allow Offline Downloads**).

## Audio Format Tip for iOS & macOS
iOS Safari and macOS natively accelerate **256 kbps AAC (`afconvert -f m4af -d aac -b 256000`)** inside `.m4a` containers (around 115 MB per hour, fast HTTP Range seeking, universal AirPlay & Lock Screen support). FLAC works on macOS Safari/Chrome and newer iOS versions, though file sizes are ~4–5x larger against the 8.5 GB storage cap.

## Setup & Deployment
1. Copy the template config (`wrangler.jsonc` is gitignored so your Cloudflare IDs stay private):
   ```bash
   cp wrangler.example.jsonc wrangler.jsonc
   ```
2. Create a Cloudflare D1 database (`cloudsound-db`) and apply migrations:
   ```bash
   npx wrangler d1 create cloudsound-db
   npx wrangler d1 migrations apply cloudsound-db --remote
   ```
3. Enable R2 in the [Cloudflare R2 Overview](https://dash.cloudflare.com/?to=/:account/r2/overview) and create a private bucket named `cloudsound-media` (do not enable public `r2.dev`).
4. Configure Cloudflare Zero Trust Access in front of `/admin`, `/admin.html`, `/admin.js`, and `/api/admin`, then put your `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` values in `wrangler.jsonc`.
5. Set Worker secrets (`ADMIN_PASSCODE` fallback / `MEDIA_SIGNING_SECRET` for signed media tokens; never commit secrets to `wrangler.jsonc`):
   ```bash
   npx wrangler secret put ADMIN_PASSCODE --name cloudsound
   npx wrangler secret put MEDIA_SIGNING_SECRET --name cloudsound
   ```
6. Deploy:
   ```bash
   npx wrangler deploy
   ```
