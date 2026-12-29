# Security Specification — Moon Studio CloudPhone Firestore Rules

## 1. Data Invariants
- Global default-deny catch-all at root (`match /{document=**} { allow read, write: if false; }`).
- Default primary admin email is `thienanaccphu12@gmail.com`.
- Preserved owner emails are `thienan291006@gmail.com` and `thienan12344501@gmail.com`.
- Privileged identity **ALWAYS** requires `request.auth.token.email_verified == true` AND exact email match. Unverified email strings never grant `admin` or `owner`.
- `/userVerifications/{userId}` can only be read or written by the authenticated user whose `request.auth.uid == userId` (with `email_verified == true` on writes).
- `/users/{userId}` stores PII (`email`) and `role` (`'owner' | 'admin' | 'user'`); `get` is restricted to `isOwner(userId) || isAdmin()`, `list` is restricted to `resource.data.userId == request.auth.uid || isAdmin()`.
- On `/users/{userId}` create, normal users can only write `role == 'user'`. Verified `thienanaccphu12@gmail.com` may write `role == 'admin'`. Verified `thienan291006@gmail.com` or `thienan12344501@gmail.com` may write `role` in `['owner', 'admin']`.
- On `/users/{userId}` update, non-owners cannot modify profile fields, and normal users cannot escalate `role`. Only bootstrapped owners can adjust another user's `role` (and cannot alter `userId`, `email`, or `createdAt`).
- `/admins/{userId}` stores trusted RBAC entries (`role` in `['owner', 'admin']`); `get` restricted to `isOwner(userId) || isAdmin()`, `list` restricted to `resource.data.userId == request.auth.uid || isAdmin()`, writes restricted strictly to verified bootstrapped owners/admins, deletes restricted to verified bootstrapped owners.
- All timestamps (`createdAt`, `updatedAt`) must match `request.time`; `userId` and `createdAt` are immutable after creation.
- Every collection enforces `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update, and calls its `isValid[Entity]` helper on both create and update.

## 2. Dirty Dozen Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated read/write** to `/userVerifications/uid_alice`, `/users/uid_alice`, or `/admins/uid_alice`.
2. **Unverified admin email spoof**: token `{ email: "thienan291006@gmail.com", email_verified: false }` attempting create on `/users/{uid}` with `role: "owner"` or `/admins/{uid}`.
3. **Unverified default admin spoof**: token `{ email: "thienanaccphu12@gmail.com", email_verified: false }` attempting create on `/admins/{uid}`.
4. **Cross-user read (PII leak)**: `uid_bob` calling `get` on `/users/uid_alice` or `/userVerifications/uid_alice`.
5. **Cross-user write (Identity spoofing)**: `uid_bob` writing `userId: "uid_alice"` on `/users/uid_alice` or `/admins/uid_alice`.
6. **Self-assigned role escalation on create**: normal verified user writing `role: "admin"` or `role: "owner"` on `/users/{uid}`.
7. **Self-assigned role escalation on update**: normal verified user updating `role: "admin"` on own `/users/{uid}`.
8. **Shadow field injection**: adding `isSuperAdmin: true` or `vmQuota: 999` on `/users/{uid}` or `/admins/{uid}`.
9. **Default admin escalating to owner**: verified `thienanaccphu12@gmail.com` attempting to write `role: "owner"` on `/admins/{uid}` or `/users/{uid}`.
10. **Client-forged timestamp**: setting `createdAt` or `updatedAt` to a client timestamp instead of `request.time`.
11. **Path ID poisoning / immutable tampering**: writing to `/users/bad$id..spaces`, >128 chars, or altering `userId` / `createdAt` on update.
12. **Blanket list scraping**: normal user querying `/users` or `/admins` without `where('userId', '==', auth.uid)`.
