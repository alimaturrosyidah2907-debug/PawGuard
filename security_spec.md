# PawGuard Firestore Security Specification

## 1. Data Invariants
1. A `user` document at `/users/{userId}` can only be read or modified by that exact authenticated owner (`request.auth.uid == userId`) or an active verified `admin`.
2. An `admin` document at `/admins/{adminId}` contains sensitive `pinHash`; only the matching authenticated admin (`request.auth.uid == adminId`) or another active verified admin can read it. Non-admins can never read or write `/admins`.
3. A `pet` document at `/pets/{petId}` must always bind `userId == request.auth.uid` upon user creation, and `userId` is immutable on update.
4. A `booking` document at `/bookings/{bookingId}` contains customer PII (`userNama`, `userWhatsapp`); it can only be read (`get`/`list`) by `resource.data.userId == request.auth.uid` or an active admin. Users can only create bookings with `statusBooking == 'pending_payment'`, `nominalSudahBayar == 0`, and `userId == request.auth.uid`.
5. Public/customer availability conflict checks read `/cage_slots/{slotId}` which stores zero PII (`cageId`, `tglCheckinMs`, `tglCheckoutMs`, `waktuSelesaiSterilisasiMs`, `statusBooking`).
6. Terminal booking states (`checked_out`, `cancelled`, `expired`) are locked from non-admin mutation.
7. `packages`, `cages`, `settings`, `booking_handovers`, and `daily_reports` master/admin writes require active verified admin status.

## 2. Dirty Dozen Adversarial Payloads
1. **Unauthenticated read of `/users/u1`**: Must return `PERMISSION_DENIED`.
2. **User A reading User B's `/users/userB`**: Must return `PERMISSION_DENIED`.
3. **User A writing a ghost field `isAdmin: true` to `/users/userA`**: Rejected by strict `hasOnly()` key whitelist (`PERMISSION_DENIED`).
4. **User A creating `/pets/p1` with `userId: 'userB'`**: Rejected (`userId != request.auth.uid`).
5. **User A reading `/admins/admin1` (PIN hash exfiltration)**: Rejected (`PERMISSION_DENIED`).
6. **User A creating `/bookings/b1` directly with `statusBooking: 'confirmed'` or `nominalSudahBayar: 500000`**: Rejected by booking creation state gate.
7. **User A running `list` query on `/bookings` without `where('userId', '==', uid)`**: Rejected by Pillar 8 `resource.data.userId == request.auth.uid`.
8. **User A updating `/bookings/b1` to tamper with `hargaDealPerMalam` or `statusBooking: 'confirmed'`**: Rejected by Action-Based Update allowlist.
9. **User A writing a 1MB junk string into `namaHewan` on `/pets/p1`**: Rejected by `.size() <= 80` boundary check.
10. **User A creating `/packages/pkg1` or `/cages/c1` or `/settings/cms`**: Rejected (admin-only).
11. **Unverified email token trying to create `/bookings/b1`**: Rejected (`email_verified == true` check).
12. **User A updating `/payments/pay1` `statusVerifikasi: 'verified'`**: Rejected (admin-only verification).
