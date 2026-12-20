# FACEPOI CAMPUS — Technical Architecture & Roadmap

**Founder & Brand Owner:** Prosper Ozoya Irhebhude  
**Brand Mantra:** One Platform. Every Campus.  
**First Launch Community:** Ambrose Alli University (AAU), Ekpoma, Edo State, Nigeria *(independent student community; no official institutional endorsement claimed without authorization)*  
**Permanent Infrastructure Budget:** ₦0

---

## 1. Current Deployed Workspace Stack vs Target Horizontal Architecture

| Layer | Live Workspace Implementation | Target Scale Architecture (100k+ users) |
|---|---|---|
| Frontend | React 19 + TypeScript + Vite + Tailwind CSS v4 (light/dark, low-bandwidth mode, mobile-first bottom nav + desktop 3-zone shell) | PWA + Capacitor / React Native Android & iOS builds |
| Backend API | Express (`server.ts`) with rate limiting, input validation (`zod`), health telemetry (`/api/health`), server-side AI routes | Stateless Node.js / FastAPI workers behind Cloudflare Workers / load balancer |
| Database | Cloud Firestore (Enterprise Free Tier, multi-tenant `universityId` scoping, Eight-Pillar `firestore.rules`) | PostgreSQL (Neon / Supabase canonical primary + read replicas + partitioning) |
| Auth | Firebase Authentication (Google Sign-In via popup) + Universal Matriculation Identity Registry | Federated Auth + University SSO / authorized API adapters + Email/Password enabled in Console |
| AI | Server-side `@google/genai` (`gemini-helium`) via `ai.interactions.create` | Multi-provider router with health/quota failover (Gemini, Cloudflare Workers AI, Groq, OpenRouter `:free`) |
| Storage | Static generated media assets + external object storage adapters | Cloudflare R2 (10 GB free egress-free) / Backblaze B2 checksummed replication — *400 TB is a long-term goal, not currently provisioned* |

---

## 2. Target Canonical PostgreSQL Multi-Tenant Schema

```sql
CREATE TABLE universities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  country TEXT NOT NULL,
  domain TEXT NOT NULL,
  matric_pattern TEXT NOT NULL,
  matric_example TEXT NOT NULL,
  verification_mode TEXT NOT NULL,
  partnership_status TEXT NOT NULL DEFAULT 'independent_community',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id UUID PRIMARY KEY,
  firebase_uid TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'student',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE student_identities (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  university_id TEXT NOT NULL REFERENCES universities(id),
  matric_number_encrypted TEXT NOT NULL,
  identity_hash TEXT NOT NULL, -- SHA-256(university_id || ':' || normalized_matric)
  faculty TEXT NOT NULL,
  department TEXT NOT NULL,
  level TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending',
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  UNIQUE (university_id, identity_hash)
);

CREATE TABLE posts (
  id UUID PRIMARY KEY,
  university_id TEXT NOT NULL REFERENCES universities(id),
  author_id UUID NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,
  body TEXT NOT NULL,
  is_official BOOLEAN NOT NULL DEFAULT FALSE,
  visibility TEXT NOT NULL DEFAULT 'public',
  likes_count INT NOT NULL DEFAULT 0,
  comments_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_posts_university_created ON posts (university_id, created_at DESC);

CREATE TABLE provider_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  free_tier_eligible BOOLEAN NOT NULL,
  quota_limit BIGINT NOT NULL,
  quota_unit TEXT NOT NULL,
  used BIGINT NOT NULL DEFAULT 0,
  reset_schedule TEXT NOT NULL,
  renewal_date TIMESTAMPTZ NOT NULL,
  health TEXT NOT NULL DEFAULT 'unknown',
  status TEXT NOT NULL DEFAULT 'requires_setup'
);
```

---

## 3. Ten-Phase Implementation Roadmap

1. **Phase 1 — Brand, App Architecture, Database, Security & Auth** *(Implemented in this build)*
2. **Phase 2 — Universal University Registry & Student Matriculation Verification** *(Implemented with live regex adapters, composite duplicate guard, AI advisory endpoint, manual review queue)*
3. **Phase 3 — Social Networking & User Profiles** *(Implemented with posts, comments, likes, reposts, bookmarks, hashtags, low-bandwidth mode)*
4. **Phase 4 — Messaging, Realtime & Notifications** *(Implemented UI & Firestore security rules; live cross-device push requires FCM VAPID key; SMS strictly disabled under ₦0 budget)*
5. **Phase 5 — Academic Hub, Marketplace & Accommodation** *(Implemented with university isolation, rent/facility details, listing reporting)*
6. **Phase 6 — Events, News, Opportunities & Lost & Found** *(Implemented with clear distinction between official announcements and student posts)*
7. **Phase 7 — FACEPOI AI & Search** *(Implemented via real server-side Gemini API `ai.interactions.create`)*
8. **Phase 8 — Multi-Provider Resource Manager & Quota Rotation** *(Implemented with 14 categories, 100–200 integration targets, real provider catalog, safe rotation engine, renewal reactivation)*
9. **Phase 9 — Monitoring, Analytics, Backup & Disaster Recovery** *(Live `/api/health` memory/uptime/AI telemetry integrated; scheduled external backups require Neon/R2 credentials)*
10. **Phase 10 — Load Testing (1k / 5k / 10k users), Security Audit & Production Deployment** *(Requires external hosting & real credentials before declaring production-ready)*

---

## 4. Zero-Naira (₦0) Budget & Honest Constraints

- **No hidden billing:** Paid-only providers (e.g., Termii SMS, Africa's Talking SMS) are disabled by default and never claimed free.
- **No fabricated capacity:** Target counts (`100–200` providers per category, `400,000 GB` future storage, `100,000` users) are explicitly labeled as goals, never provisioned claims.
- **Android / Termux / iPhone distribution:** Progressive Web App (PWA) installable on Android Chrome and iOS Safari requires zero app-store fees. Native Android/iOS packaging (e.g., Capacitor) can wrap the responsive React bundle later.
