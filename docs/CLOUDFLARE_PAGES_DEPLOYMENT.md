# Cloudflare Pages Deployment Guide — FACEPOI CAMPUS

**Target Production Origin:** `https://facepoi-campus.pages.dev`  
**Brand:** FACEPOI CAMPUS (One Platform. Every Campus.)  
**Owner:** POI FOUNDATION — Founder: Prosper Ozoya Irhebhude  

---

## 1. Cloudflare Pages Project Configuration

When creating or configuring the project in Cloudflare Pages:

- **Project Name:** `facepoi-campus` (creates `https://facepoi-campus.pages.dev`)
- **Framework Preset:** `Vite` (or `None`)
- **Build Command:** `npm run build`
- **Build Output Directory:** `dist`
- **Node.js Version:** `20` or later (`NODE_VERSION=20`)

---

## 2. Environment Variables in Cloudflare Pages Dashboard

Configure these under **Settings → Environment variables** in Cloudflare Pages:

| Variable | Recommended Value | Purpose |
|---|---|---|
| `VITE_PUBLIC_APP_ORIGIN` | `https://facepoi-campus.pages.dev` | Canonical HTTPS production origin for password resets and email verification |
| `FIREBASE_AUTH_UPSTREAM` | `gen-lang-client-0845989462.firebaseapp.com` | Target upstream for Cloudflare Pages same-origin proxy functions (`/__/auth/*`) |
| `VITE_FIREBASE_PROXY_AUTH` | `true` | Enables same-origin auth proxy to avoid third-party cookie partitioning |
| `API_ORIGIN` | `https://your-api-backend.example.com` | Origin of the Node/Express backend serving `/api/*` routes (e.g. on Cloud Run / VPS) |

---

## 3. Pages Functions & Routing Assets Included in Codebase

The repository includes complete native Cloudflare Pages assets:

1. **`public/_redirects`**:
   - `/* /index.html 200` ensures client-side SPA routing works for all URLs (`/reset-password`, `/auth/action`, `/academic`, `/marketplace`, etc.).
2. **`public/_headers`**:
   - Applies security headers (`Cross-Origin-Opener-Policy: same-origin-allow-popups`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`).
   - Sets `Cache-Control: no-store` on auth action routes (`/auth/action`, `/reset-password`).
3. **`functions/__/auth/[[path]].ts`**:
   - Reverse-proxies Firebase Auth endpoints (`/__/auth/*`) directly on `facepoi-campus.pages.dev`.
   - Serves the direct OAuth callback relay on `/__/auth/handler`.
4. **`functions/__/firebase/[[path]].ts`**:
   - Proxies Firebase Hosting configuration endpoints and provides local fallback for `/__/firebase/init.json`.
5. **`functions/api/[[path]].ts`**:
   - Proxies `/api/*` requests to the configured `API_ORIGIN` (or returns structured JSON 503 if unconfigured), preventing HTML fallback pollution for API calls.

---

## 4. External Permission & Dashboard Checklist (Administrator Required)

The following actions require administrator access to external provider dashboards (cannot be completed from the repository container):

1. **Firebase Console (Authentication → Settings → Authorized Domains):**
   - Add `facepoi-campus.pages.dev` to the list of authorized domains.
2. **Firebase Console (Authentication → Templates):**
   - In "Password reset" and "Email address verification", set the Action URL to:
     `https://facepoi-campus.pages.dev/auth/action`
3. **Google Cloud Console (APIs & Services → Credentials → OAuth 2.0 Client):**
   - Under OAuth Client `124739074843-4ufhppor7m0igv5nfc8oq214futdgqdl.apps.googleusercontent.com`:
     - Authorized JavaScript origins: `https://facepoi-campus.pages.dev`
     - Authorized redirect URIs: `https://facepoi-campus.pages.dev/__/auth/handler`
