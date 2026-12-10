# Security Specification — Smart Vehicle Tracker

## 1. Data Invariants
1. **Strict One-Way Location Privacy (`Driver -> Owner`)**: Drivers can ONLY upload telemetry (`currentLocation`, `health`, `driverControlState`, `trackingStatus`) to their assigned vehicle and trigger `SOS`/`PAIRING` alerts. Drivers are strictly denied read/write access to `/vehicles/{vehicleId}/destinations/*` and read/list access to `/notifications/*`.
2. **PII Isolation**: `/users/{userId}` documents contain email and phone numbers and are readable/writable exclusively by `request.auth.uid == userId`. Collection `list` is permanently denied.
3. **Zero Pairing Scraping**: `/pairingCodes/{codeId}` forbids `list` queries. Drivers can only `get` a specific code ID they possess, and claiming a vehicle requires an atomic batch update verified via `getAfter(...)`.
4. **Immutable Ownership & Temporal Integrity**: `ownerId` and `createdAt` can never be modified after creation. All `createdAt` and `updatedAt` timestamps must strictly equal `request.time`.
5. **Terminal State Locking**: Completed trips (`status == 'COMPLETED'`) and used pairing codes (`used == true`) cannot be mutated by non-admin clients.
6. **Bounded Payloads**: Every string enforces `maxLength`, every array enforces `size() <= MAX`, and document IDs match `^[a-zA-Z0-9_\-]+$`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
1. **Driver Reads Destinations**: Paired driver executes `get` or `list` on `/vehicles/veh1/destinations/dest1`.
2. **Driver Reads Owner Notifications**: Paired driver executes `list` on `/notifications` filtered by `ownerId`.
3. **PII Scrape**: Authenticated user B attempts `get` on `/users/userA` or `list` on `/users`.
4. **Pairing Code Scrape**: Authenticated user attempts `list` on `/pairingCodes`.
5. **Vehicle Hijack (Unauthorized Driver Claim)**: Attacker updates `/vehicles/veh1` setting `driverId: attackerUid` without an atomic valid unused `pairingCodes` batch.
6. **Driver Privilege Escalation**: Paired driver attempts to update `ownerId`, `alertConfig`, or `authorizedAdminUids` on `/vehicles/veh1`.
7. **Shadow Field Injection**: Owner creates or updates `/vehicles/veh1` with an extra undeclared ghost field `{ "isSuperAdmin": true }`.
8. **ID Poisoning**: User attempts to create `/vehicles/` with a 500-character document ID containing spaces or slashes.
9. **Client Timestamp Forgery**: User creates `/vehicles/veh1` with a backdated `createdAt` instead of `serverTimestamp()`.
10. **Completed Trip Tampering**: Driver attempts to modify `distanceKm` or `points` on a trip whose `status == 'COMPLETED'`.
11. **Viewer Mutation**: A user in `authorizedViewerUids` attempts to update `displayName`, `trackingStatus`, or create a destination.
12. **Unbounded Array / Resource Poisoning**: Owner attempts to write 25 UIDs into `authorizedViewerUids` (limit 20) or a 10,000-char string into `displayName` (limit 80).
