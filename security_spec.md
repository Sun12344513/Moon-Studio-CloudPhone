# Security Specification — Moon Studio CloudPhone Firestore Rules

## 1. Data Invariants
- `/userVerifications/{userId}` can only be read or written by the authenticated user whose `request.auth.uid == userId`.
- Every write to `/userVerifications/{userId}` requires `request.auth.token.email_verified == true`.
- `data.userId` must match `userId` and `request.auth.uid` and is immutable on update.
- `data.email` must match `request.auth.token.email` and end with `@gmail.com` (`<= 120` chars).
- `data.createdAt` and `data.updatedAt` must equal `request.time`.
- No shadow fields allowed (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update).
- No blanket reads or unrestricted `list` queries; catch-all default deny at root.

## 2. Dirty Dozen Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated read/write** to `/userVerifications/uid_alice`.
2. **Unverified email spoof**: `email_verified: false` attempting create/update even with matching `email`.
3. **Cross-user read (PII leak)**: `uid_bob` calling `get` on `/userVerifications/uid_alice`.
4. **Cross-user write (Identity spoofing)**: `uid_bob` writing `userId: "uid_alice"`.
5. **Email mismatch**: `uid_alice` writing `email: "other@gmail.com"` when token email is `alice@gmail.com`.
6. **Non-Gmail bypass**: writing `email: "alice@example.com"`.
7. **Shadow field injection**: adding `isAdmin: true` or `role: "admin"` on create.
8. **Invalid provider enum**: setting `provider: "anonymous"`.
9. **Client-forged timestamp**: setting `createdAt` or `updatedAt` to a client clock value instead of `request.time`.
10. **Immutable field tampering**: modifying `userId` or `createdAt` during update.
11. **Path ID poisoning**: writing to `/userVerifications/bad$id..with..spaces` or >128 chars.
12. **Blanket list scraping**: querying `/userVerifications` without scoping to `request.auth.uid`.
