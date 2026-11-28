# YantraVoice Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Owner Isolation (No Cross-User Access)**: Every document under `/users/{userId}` and its subcollections (`inventory`, `drafts`, `workOrders`, `interactions`) MUST enforce `request.auth != null && request.auth.uid == userId` and `data.userId == request.auth.uid`.
2. **Verified Federated Identity Only**: Every write operation requires `request.auth.token.email_verified == true`.
3. **Zero PII in Workspace Documents**: `/users/{userId}` stores only `userId`, `terminalId`, `plantName`, `createdAt`, and `updatedAt` — never email, phone, or personal identifiers.
4. **Master Gate Parent Existence**: Subcollection single-document writes (`create`, `update`, `delete`) verify that `/users/{userId}` exists (`exists(...)`), while `allow list` strictly evaluates `resource.data.userId == request.auth.uid` without `get()`/`exists()` calls.
5. **Temporal Integrity & Immortality**: `createdAt == request.time` on `create` and immutable on `update`; `updatedAt == request.time` on both `create` and `update`.
6. **Global Consistency & Atomicity**: Creating a `WorkOrder` requires that the referenced `/users/{userId}/inventory/{partSku}` exists and that post-commit stock (`getAfter(...).data.quantity`) remains `>= 0`.
7. **Terminal State Locking & State Progression**:
   - `WorkOrder`: Once `status == 'Resolved'`, no further updates are permitted. Valid transitions are strictly `Open -> In Progress` and `In Progress -> Resolved`.
   - `WorkOrderDraft`: Once `status in ['committed', 'cancelled', 'expired']`, no further updates are permitted. Only `pending_confirmation` may transition to `committed`, `cancelled`, or `expired`.
8. **Strict Key Allowlists & Boundary Limits**: Every string checks `.size()` and regex pattern; every list checks `.size() <= 8` and element type on index `0`; `hasAll` + `hasOnly` prevents shadow fields; `affectedKeys().hasOnly(...)` guards all updates.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read/Write (Identity Spoofing)**: User B attempts to create `/users/userA/workOrders/WO-9999` with `userId: "userA"`. -> MUST be `PERMISSION_DENIED`.
2. **Unverified Email Write (Email Spoofing)**: User with `email_verified: false` attempts to create `/users/{uid}/inventory/SKU-HYD-47`. -> MUST be `PERMISSION_DENIED`.
3. **Shadow Field Injection**: Owner creates a `WorkOrder` with extra ghost field `isAdminApproved: true`. -> MUST be `PERMISSION_DENIED`.
4. **Path ID Poisoning**: Owner writes to `/users/{uid}/workOrders/${'A'.repeat(200)}` or `/users/{uid}/inventory/sku with spaces!`. -> MUST be `PERMISSION_DENIED`.
5. **Negative Stock Manipulation**: Owner updates `/users/{uid}/inventory/SKU-HYD-47` with `quantity: -3`. -> MUST be `PERMISSION_DENIED`.
6. **State Shortcutting**: Owner updates a `WorkOrder` directly from `status: "Open"` to `status: "Resolved"` (skipping `In Progress`). -> MUST be `PERMISSION_DENIED`.
7. **Terminal State Mutation**: Owner tries to reopen a `Resolved` WorkOrder back to `Open`, or mutate a `committed` draft back to `pending_confirmation`. -> MUST be `PERMISSION_DENIED`.
8. **Backdated Timestamp Spoofing**: Owner sets `createdAt` to a client-chosen past timestamp instead of `request.time`. -> MUST be `PERMISSION_DENIED`.
9. **Immutable Field Overwrite**: Owner updates `WorkOrder` trying to change `createdAt`, `partSku`, or `userId`. -> MUST be `PERMISSION_DENIED`.
10. **Orphaned WorkOrder SKU**: Owner creates a `WorkOrder` referencing `partSku: "SKU-FAKE-999"` that does not exist in `/users/{uid}/inventory/`. -> MUST be `PERMISSION_DENIED`.
11. **Array Type/Size Poisoning**: Owner writes `InteractionLog` with `citations: [12345]` (non-string) or 25 citation entries (exceeding max 8). -> MUST be `PERMISSION_DENIED`.
12. **Denial-of-Wallet String Overflow**: Owner writes `WorkOrder` with `notes` of 10,000 characters (exceeding `maxLength: 500`). -> MUST be `PERMISSION_DENIED`.
