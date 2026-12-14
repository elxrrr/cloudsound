<p align="center">
  <img src="public/icon.svg" width="96" height="96" alt="CloudSound" />
</p>

<h1 align="center">CloudSound</h1>

<p align="center">
  Self-hosted DJ mix streaming &amp; offline PWA built on Cloudflare Workers, D1, R2, and Zero Trust Access — engineered to look like Apple Music and stay strictly within Cloudflare's $0 free tier.
</p>

## Screenshots

<table>
  <tr>
    <th align="center">Light Mode</th>
    <th align="center">Dark Mode</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshot-light.png" width="250" alt="CloudSound Light Mode" /></td>
    <td align="center"><img src="docs/screenshot-dark.png" width="250" alt="CloudSound Dark Mode" /></td>
  </tr>
</table>

## How It Works

1. **Cloudflare Worker + Static Assets** serves the Apple Music-inspired PWA (`/`), handles signed streaming/download media endpoints (`/media/*`), and enforces free-tier caps before touching R2.
2. **Cloudflare D1** stores mix metadata, timestamped track listings, daily/monthly usage counters (`usage_daily`), kill-switch settings, and per-user download cooldown grants (`download_grants`).
3. **Cloudflare R2** holds streaming mixes (new uploads use AAC-LC in M4A) and auto-resized 1400px artwork with HTTP `206` byte-range streaming and zero egress fees.
4. **Cloudflare Zero Trust Access** gates the hidden `/admin` Studio and all `/api/admin/*` endpoints behind cryptographic `Cf-Access-Jwt-Assertion` RS256 verification against your team's JWKS certs — with no admin links exposed anywhere on the public frontend.

## Features

- **Apple Music-Inspired PWA**: "Recently Added" cover grid, floating Liquid Glass bottom dock & mini-player, full-screen Now Playing sheet with ambient artwork glow, swipe-to-dismiss, AirPlay picker, Web Share, and lock-screen `MediaSession` controls.
- **Auto / Light / Dark Appearance**: Automatically follows macOS & iOS `prefers-color-scheme`, plus a manual `Auto → Light → Dark` toggle saved locally.
- **Notes & Interactive Tracklist**: Replaces the bottom-left lyrics button with mix liner notes, codec/bitrate chips, and a timestamped tracklist — tap any track to jump straight to that timestamp.
- **Abuse-Resistant Offline Downloads**: Listeners can download mixes for offline playback, strictly capped at **1 download per mix per user every 24 hours**.
- **Hidden Studio Dashboard (`/admin`)**: Drag-and-drop artwork (auto-resized + ambient color extraction), chunked 10 MiB R2 multipart uploads for >50 MiB mixes, bulk tracklist parser (`00:00 Artist - Track`), live quota bars, and instant kill switches.

## Zero-Cost Cloudflare Free Tier & Anti-Abuse Guardrails

Every threshold is enforced server-side below Cloudflare's free-tier limits so traffic spikes automatically lock out streaming (`HTTP 503`) rather than incurring charges:

| Guardrail | CloudSound Hard Cap | Cloudflare Free Tier | Protection Mechanism |
| --- | --- | --- | --- |
| **R2 Storage** | `8.5 GiB` | `10 GB-month` | Reserved storage + in-flight multipart upload check before accepting uploads |
| **Monthly Class B Reads** | `7,500,000 / mo` | `10,000,000 / mo` | D1 usage ledger + Edge Cache for artwork (`immutable`, 1-year `Cache-Control`) |
| **Monthly Class A Writes** | `700,000 / mo` | `1,000,000 / mo` | Checked before artwork/audio PUTs and multipart part uploads |
| **Daily Worker / D1 Budget** | `75,000 req / day` | `100,000 req / day` | Daily UTC counter with automatic reset countdown shown to listeners |
| **Daily Bandwidth Cap** | `50 GiB / day` | Unlimited R2 egress | Prevents automated scraping or sustained bandwidth abuse |
| **Streaming Range Chunks** | `4 MiB / chunk` | `128 MiB` Worker memory | HTTP `206 Partial Content` slicing + IP-prefix HMAC tokens (`?t=...`) + cross-site `Sec-Fetch-Site` hotlink block |
| **Offline Download Limit** | `1 / mix / user / 24h` | Custom anti-abuse rule | D1 `download_grants` ledger keyed by **both** signed `HttpOnly` cookie (`cs_dl_id`) AND HMAC-hashed IP + per-token `jti` verification |
| **Edge Rate Limiters** | `60` API / `45` stream / `4` download / `90` art per min | Cloudflare Rate Limiting | Per-IP sliding-window bindings (`RL_API`, `RL_STREAM`, `RL_DOWNLOAD`, `RL_ART`) |

## Prepare a mix on macOS

Run this in Terminal with your own filenames. Studio has a **Copy command** button beside the audio upload area.

```bash
ffmpeg -i "input-mix.flac" -vn -c:a aac_at -aac_at_mode cvbr -b:a 256k -movflags +faststart "output-mix.m4a"
```

Use a macOS FFmpeg build with the Apple AudioToolbox encoder. Keep your FLAC master and upload the resulting M4A. The encoder targets 256 kbps with constrained variable bitrate, so the measured average can differ.

Studio checks the file before creating a mix or sending audio. For both direct and multipart uploads, the Worker reads the stored index before replacing the previous audio. It checks the FFmpeg-style M4A container, a single AAC-LC track, an index ahead of the audio, and matching data lengths. It rejects unsupported files with HTTP 415 and discards the rejected object. The check reads at most a 16 MiB index plus the following box headers. It does not decode every frame, establish the encoder used or require an exact bitrate. Existing mixes remain playable.

## Quick Start

1. **Clone and configure Wrangler**
   ```bash
   git clone https://github.com/elxrrr/cloudsound.git
   cd cloudsound
   cp wrangler.example.jsonc wrangler.jsonc
   ```
   > Keep `wrangler.jsonc` local only — it is gitignored so your D1 ID, Access AUD, and team domain are never committed.

2. **Create D1 database & R2 bucket**
   ```bash
   npx wrangler d1 create cloudsound-db
   npx wrangler r2 bucket create cloudsound-media
   ```
   Paste the returned `database_id` into `wrangler.jsonc`.

3. **Apply database migrations**
   ```bash
   npx wrangler d1 migrations apply cloudsound-db --remote
   ```
   This applies `migrations/0001_init.sql` (mixes, usage counters, settings) and `migrations/0002_download_limits.sql` (24-hour download cooldown ledger).

4. **Configure Studio authentication & secrets**
   - **Recommended:** Put `<your-worker-subdomain>/admin` and `<your-worker-subdomain>/api/admin/*` behind **Cloudflare Zero Trust Access**, then set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` in `wrangler.jsonc`.
   - **Optional signing secret & fallback passcode:**
     ```bash
     npx wrangler secret put MEDIA_SIGNING_SECRET
     npx wrangler secret put ADMIN_PASSCODE   # Only used if Zero Trust Access vars are unset
     ```

5. **Deploy**
   ```bash
   npx wrangler deploy
   ```

## Project Layout

```text
.
├── README.md
├── docs/
│   ├── screenshot-light.png
│   └── screenshot-dark.png
├── migrations/
│   ├── 0001_init.sql
│   └── 0002_download_limits.sql
├── public/
│   ├── admin-audio.js
│   ├── admin.html
│   ├── admin.js
│   ├── app.js
│   ├── icon.svg
│   ├── index.html
│   ├── manifest.webmanifest
│   ├── styles.css
│   └── sw.js
├── src/
│   └── worker.js
├── tests/cloudsound.test.mjs
└── wrangler.example.jsonc
```


## Local checks

Run `node --test tests/*.test.mjs` with Node 24 and FFmpeg. Tests use a temporary directory, synthetic audio and in-memory SQLite. They do not connect to Cloudflare.

## Mix playback order

Studio and the public player use the same catalogue order. Numbered titles such as
`summer_002`, `temple_003` and `minimix_004` play in ascending order, regardless
of upload date. Three-digit numbers take priority over shorter numbers. Ties and
unnumbered mixes stay newest first, with unnumbered mixes after the numbered ones.

In **Your Mixes**, drag a handle or use the up and down buttons. Each move saves
automatically. New uploads fit around the manual sequence by number. **Restore
number order** clears the manual sequence for the whole catalogue. Drafts are
visible only in Studio. These controls leave timestamps within each mix alone.
