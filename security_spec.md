# FACEPOI CAMPUS — Security Specification & Data Invariants

## 1. Data Invariants
1. A private user profile (`/users/{userId}`) may only be created with `role == 'student'`, `ownerId == request.auth.uid`, and `verificationStatus` in `['unverified', 'pending', 'manual_review']`. Only an authenticated admin (`prosperirhebhude41@gmail.com` with `email_verified == true` or `/admins/{uid}` doc) may transition `verificationStatus` to `'verified'` or alter `role`.
2. PII (`email`, `matricNumber`) is isolated inside `/users/{userId}` and `/verificationRequests/{requestId}` and never exposed in `/publicProfiles/{userId}`.
3. A `CampusPost` cannot set `isOfficial: true` unless created by an admin.
4. A `MarketplaceListing` cannot set `verifiedListing: true` on creation by a student seller.
5. Thread messages require `request.auth.uid` to be present in parent `/threads/{threadId}.participantIds`.
6. Every timestamp on creation and update uses `request.time`.

## 2. Adversarial Test Matrix ("Dirty Dozen" Payloads)
1. Self-promotion: `{ role: 'platform_owner', verificationStatus: 'verified' }` on `/users/{uid}` -> DENIED.
2. Shadow field injection: `{ isVerified: true, extraAdmin: 1 }` on `/posts/{id}` -> DENIED via `hasOnly`.
3. Cross-user PII read: `get /users/otherUid` as non-admin -> DENIED.
4. Forged official announcement: `{ isOfficial: true }` by student -> DENIED.
5. Fake verified marketplace listing: `{ verifiedListing: true }` by seller -> DENIED.
6. Client-forged timestamp: `{ createdAt: Timestamp.fromDate(new Date('2020-01-01')) }` -> DENIED (`!= request.time`).
7. ID poisoning: document ID containing spaces or > 128 chars -> DENIED via `isValidId`.
8. Unverified email spoofing: `email == 'prosperirhebhude41@gmail.com'` with `email_verified == false` -> DENIED.
9. Non-participant message read: reading `/threads/t1/messages/m1` when not in `participantIds` -> DENIED.
10. Post ownership hijack: updating `authorId` on `/posts/{id}` -> DENIED.
11. Unbounded hashtags list: `hashtags` with > 10 items -> DENIED.
12. Negative marketplace price: `{ priceNgn: -5000 }` -> DENIED.
