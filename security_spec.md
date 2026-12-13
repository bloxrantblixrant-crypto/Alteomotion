# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Identity Integrity**: Every user-owned document (`PublicProfile`, `PrivateUserInfo`, `LibraryItem`, `LibraryItemChunk`, `LibraryLike`) MUST bind its `uid` / `ownerId` / `userId` strictly to `request.auth.uid`.
2. **Verified Write Gate**: Standard write operations require an authenticated and email-verified user (`request.auth != null && request.auth.token.email_verified == true`).
3. **PII Isolation**: `email` and verification state live strictly under `/users/{userId}/private/info` and are readable/writable ONLY by `userId == request.auth.uid`.
4. **Master Gate on Subcollections**: `/libraryItems/{itemId}/chunks/{chunkId}` writes verify via `get()` that parent `/libraryItems/{itemId}` exists and `ownerId == request.auth.uid`.
5. **Atomic Likes Sync**: Creating or deleting `/libraryItems/{itemId}/likes/{userId}` MUST atomically increment or decrement `likesCount` on `/libraryItems/{itemId}` in the same write batch (`getAfter` / `existsAfter`).
6. **Strict Size & Key Bounds**: Every string and array enforces explicit bounds matching `firebase-blueprint.json`, and updates partition into explicit allowed actions with `affectedKeys().hasOnly(...)` + immutable `id`, `ownerId`, and `createdAt`.
7. **Temporal Integrity**: `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
8. **Unique Handle Ownership**: `/usernames/{username}` claims bind `uid == request.auth.uid`, enforce `^[a-z0-9._-]+$` (3–24 chars), disallow updates/listing, and only allow deletion by `existing().uid == request.auth.uid`; `PublicProfile` restricts `avatarDataUrl <= 120000` chars and `username` format/length.

## 2. The Dirty Dozen Adversarial Payloads
1. **Identity Spoof on LibraryItem Create**: Authenticated user `u1` creates `/libraryItems/item1` with `ownerId: "u2"`. Expect `PERMISSION_DENIED`.
2. **Unverified User Write**: Authenticated user with `email_verified: false` attempts to create `/libraryItems/item1`. Expect `PERMISSION_DENIED`.
3. **Shadow Field Injection on Create**: User creates `/libraryItems/item1` adding extra ghost key `isFeatured: true`. Expect `PERMISSION_DENIED`.
4. **Timestamp Forgery**: User creates `/libraryItems/item1` with client-supplied past `createdAt`. Expect `PERMISSION_DENIED`.
5. **PII Cross-Read**: User `u2` calls `get` on `/users/u1/private/info`. Expect `PERMISSION_DENIED`.
6. **Unfiltered Private List Scraping**: User `u2` lists `/libraryItems` attempting to read `visibility: "private"` items owned by `u1`. Expect `PERMISSION_DENIED`.
7. **Oversized String Poisoning (DoW)**: User sends `title` of 500 characters or `description` of 5000 characters. Expect `PERMISSION_DENIED`.
8. **ID Poisoning**: User targets `/libraryItems/bad$id%20with!spaces`. Expect `PERMISSION_DENIED`.
9. **Unauthorized Owner Mutation on Update**: User `u2` updates `title` on `u1`'s `LibraryItem`. Expect `PERMISSION_DENIED`.
10. **Immutable Field Tampering**: Owner `u1` updates `LibraryItem` changing `ownerId` or `createdAt`. Expect `PERMISSION_DENIED`.
11. **Non-Atomic Like Inflation**: User `u2` creates `/libraryItems/item1/likes/u2` without atomically incrementing `likesCount` by `+1`. Expect `PERMISSION_DENIED`.
12. **Orphaned Chunk Injection**: User `u2` creates `/libraryItems/item1/chunks/c0` under `u1`'s item. Expect `PERMISSION_DENIED`.
