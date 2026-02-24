# o8m Labs Flutter Intern Assignment

Two-sided real-time communication marketplace (Caller pays, Host earns, platform takes a configurable cut) built with Flutter + Node.js microservices.

## Current Repository State

### Phase Checklist Snapshot (Feb 24, 2026)

| Phase | Scope | Status |
|---|---|---|
| 1.1 | Architecture + token security baseline | ✅ Stable |
| 1.2 | Auth + role system + profile/wallet bootstrap | ✅ Stable |
| 1.3 | Caller discovery + host profile + contact gating | ✅ Stable |
| 1.4 | Credit purchase + server-side balance enforcement | ✅ Stable |
| 1.5 | Real-time messaging + idempotent billed sends | ✅ Stable |
| 1.6 | Server-authoritative call signaling + session lifecycle | ✅ Stable |
| 1.7 | Audio call UX + reconnect + low-balance auto-end | 🟡 Implemented (native foreground/audio hardening partial) |
| 1.8 | Video call UX + upgrade/downgrade + rate switching | 🟡 Implemented (Agora media wired; full production tuning pending) |
| 1.9 | Server-side pre-auth, minute settlement, ledgers | ✅ Stable |
| 2.x | Revenue protection, distributed state, OS hardening | 🟡 Partial bonus hardening implemented |

This repository is scaffolded for strict phase-by-phase implementation.

Implemented now:
- Monorepo structure for Flutter app + 8 backend services
- Docker Compose with PostgreSQL, MongoDB, Redis, Kafka, Zookeeper
- Independent runnable Node/Express service skeletons
- Shared event contract package with event envelope and billing/call schemas
- Flutter feature-first folder setup with role-based route entry points
- Auth service JWT register/login/refresh/logout/me endpoints with per-device session tracking
- API gateway JWT guard and production HTTPS enforcement middleware
- Call service short-lived server-side RTC token issue/refresh endpoints
- Flutter secure session persistence using flutter_secure_storage + role-aware restore routing
- Auth service now persists users, refresh sessions, and device tokens in PostgreSQL
- User service JWT-protected role profile APIs with host rates/availability validation
- Caller wallet APIs: balance fetch, transaction history fetch, and mock top-up
- Flutter Host Dashboard and Caller Discovery now consume user-service profile/balance endpoints
- Discovery service caller-authenticated host list + host detail endpoints with live status and rate payloads
- Flutter caller discovery host cards and host profile route with status-based contact gating
- Billing service credit package APIs with server-side purchase and eligibility validation
- Host interaction CTA now blocked by server-side minimum balance check with clear in-app top-up prompt
- Chat service real-time messaging APIs with Socket.IO broadcast, idempotent sends, delivery/read receipts, and ordered server timestamps
- Per-message billing on Caller sends: Caller debit, Host credit, and platform-cut ledger entries server-side
- Billing-service host call earnings ledger normalized to `earningsBalance` with migration-safe wallet handling (prevents host credit drift)
- Flutter chat screens for Caller and Host (host inbox + chat thread) with auto-scroll and live updates
- Call service server-authoritative session state machine with validated transitions and idempotent initiation lock
- Ring timeout auto-expiry with cleanup/pre-auth-release markers and participant signaling events
- Flutter caller call-session screen and host incoming-call screen for accept/decline and state polling
- Audio-call UX: calling state, in-call controls (mute/speaker/end), low-balance warning, and caller auto-end on zero balance trigger
- Reconnect lifecycle support in call-service with reconnect-start/reconnect-complete and 10-second timeout auto-end
- Post-call summary block shown for both Caller and Host in call session screen
- Video-call lifecycle support in same session: upgrade request/respond and server-side billing-rate switch on acceptance
- Graceful network downgrade endpoint to switch active video session back to audio with billing-rate drop
- Video call UI controls: camera toggle, camera switch, and pre-connect/active video placeholders (media engine wiring pending)
- Phase 1.9 server billing enforcement: pre-auth lock on call initiation, idempotent per-minute settlement ledger, and pre-auth release on call end/cancel/timeout
- Forced call termination pipeline on insufficient caller balance (billing flags force-end, call-service emits authoritative end state)
- Settled post-call summary endpoint (billed minutes, caller debit, host credit, platform cut, duration, settlement status)
- Call-service hardening for multi-device contention: single-active-session uniqueness enforced at DB level for caller and host, with initiation rollback to avoid stranded pre-auth
- Android screenshot blocking enabled on chat and call session screens via secure-window flag, with authenticated security-event logs emitted server-side
- Push hardening baseline: auth device-token sync wired from Flutter (deviceId + FCM token), token refresh sync path, and backend internal push-dispatch fan-out intents for message and call lifecycle events
- Notification worker now processes queued push dispatches, resolves device tokens from auth-service, and attempts FCM provider delivery with persisted success/failure status
- Notification worker now applies capped retry with exponential backoff and dead-lettering for repeated delivery failures
- Internal push ops endpoints now provide queue/dead-letter visibility and dead-letter requeue control for operational recovery
- Dead-letter requeue now records audit metadata (`actorId`, `actorRole`, `requestId`, `reason`, timestamps) in `push_requeue_audit`
- Notification retention worker now prunes aged delivery failures/security events/requeue audit rows and supports manual retention runs
- Flutter push lifecycle wiring now initializes foreground/background/killed-state handlers with navigation intents for chat and call events
- Notification service now uses pluggable push providers (`fcm`, `apns`, `hybrid`) with provider-status introspection and token-format based routing in hybrid mode
- User blocklist APIs (`block`, `unblock`, `list`) implemented server-side and enforced by chat-service + call-service for bidirectional contact blocking
- Call initiation anti-abuse enforcement: per-caller window rate limit + same-host cooldown throttling with explicit `429` responses

Not implemented yet:
- Production business logic for media engine and native background reliability still pending
- Agora runtime media integration
- Persistent storage models and migrations
- APNs delivery requires valid Apple credentials/provisioning values in environment; provider code path is implemented
- Native screenshot attempt detection hooks beyond Android secure-window flag are still pending

Partially implemented now:
- User-service data model is MongoDB document-based without schema migration tooling yet.
- Transaction records are currently mocked from top-up flow only; billed chat/call deductions come in Phase 1.5+1.9.
- Audio media stream integration (Agora join/publish/subscribe), Android foreground service, and iOS background audio session configuration are pending.
- Reconnect handling is currently explicit from test controls in the call session screen; automatic network-detection hooks are pending.
- Video controls currently represent signaling/state UX; actual Agora video track publish/unpublish and renegotiation wiring is pending.
- Billing settlement currently relies on periodic worker reconciliation and shared MongoDB collections; PostgreSQL ledger migration remains pending.

Newly closed partials:
- Agora runtime media join/reconfigure path is now wired in `CallSessionScreen` with server-issued short-lived RTC tokens and token refresh handling.
- Killed-state push navigation now carries `sessionId` into host incoming-call screen and gracefully handles expired notifications.
- Android active-call foreground service is now wired via native method channel and shown during active call sessions.
- iOS native CallKit bridge is now wired (`show incoming` and `end call`) and triggered from push lifecycle events.
- App relaunch crash/kill recovery path now checks `/calls/active/me` at auth gate and resumes active session routing automatically when a valid session exists.

Platform limitations still explicit:
- iOS fully killed-state call wake and direct notification action handling still requires APNs VoIP push + PushKit entitlements/certificates configured for the app bundle.
- Current iOS flow is CallKit-ready from app push lifecycle; production-grade VoIP wake-up path is documented but environment provisioning is still required.

## Monorepo Layout

- apps/mobile_flutter
- services/api-gateway
- services/auth-service
- services/user-service
- services/discovery-service
- services/chat-service
- services/call-service
- services/billing-service
- services/notification-service
- packages/shared-events
- docs

## Assignment-Aligned Phase Execution Plan

Work strictly in this order:

1. Phase 1.1 Architecture and security foundation
2. Phase 1.2 Auth and two-sided role system
3. Phase 1.3 Host discovery
4. Phase 1.4 Credit purchase and enforcement
5. Phase 1.5 Messaging with idempotent billed sends
6. Phase 1.6 Call signaling authority and session lifecycle
7. Phase 1.7 Audio calling + reconnect + crash recovery
8. Phase 1.8 Video calling + upgrade + downgrade
9. Phase 1.9 Billing engine server enforcement
10. Phase 2 hardening items (bonus)

A stable partial submission is preferred over unstable completeness.

## Architecture Overview

### Flutter Client
- Clean Architecture (Data, Domain, Presentation) per feature
- Feature-first modules: auth, discovery, chat, call, billing, notifications
- State management: Bloc (chosen for explicit event/state traceability for call + billing workflows)
- Role-based routing in a single app binary for Caller and Host
- No secrets hardcoded in client

### Backend Microservices
- API Gateway: ingress, JWT check, rate-limit entry point
- Auth Service: register/login/refresh token
- User Service: Caller/Host profiles, host rates, availability
- Discovery Service: host listing + presence cache
- Chat Service: messaging, receipts, ordering
- Call Service: authoritative call state machine + session IDs
- Billing Service: pre-auth lock, deductions, host credit, platform ledger
- Notification Service: push token management, message/call pushes

### Data Stores
- PostgreSQL: Auth and Billing (ACID + ledger correctness)
- MongoDB: User, Discovery, Chat, Notification
- Redis: call session state, locks, presence cache

### Eventing
- Kafka for cross-service events (minimum required now: call-ended consumed by billing for reconciliation)

## Call and Billing Flow (Target)

1. Caller starts call request with hostId and callType
2. Call service validates host availability and creates authoritative sessionId
3. Billing service pre-authorises minimum call cost server-side
4. Host accepts or declines
5. On accept, call moves to Active and short-lived RTC token issued server-side
6. Billing ticks server-side each minute with idempotent billingEventId
7. Deductions atomically apply Caller debit + Host credit + platform cut
8. On disconnect/reconnect, session resumes using same sessionId
9. On zero balance, timeout, decline, or end, call finalised once and reconciled

## Revenue Integrity Requirements (Must Enforce Server-Side)

- Client never submits trusted billing amounts
- Billing and earnings updates are atomic and idempotent
- Duplicate request retries must not duplicate sessions or charges
- Pre-auth release required on cancel/no-answer/decline
- Low balance warning and auto-end on zero balance

## Reconnection Logic (Target)

- Reconnect window: 10 seconds on network drop
- Same sessionId reused
- Billing timer continues server-side in reconnect window
- No duplicate session or billing event on resume

## Multi-Device Enforcement (Target)

- Single active call per user guaranteed by distributed lock in Redis
- Host receiving on multiple devices: accept on one dismisses others
- Caller call accepted on device A blocks device B immediately
- Balance, earnings, and chat updates fan-out to all active user devices

## Screenshot Blocking (Target)

- Android secure flag on chat and call screens
- iOS best-effort protection and documented platform limitation
- Log screenshot attempts as security events with userId and timestamp

## Push Notifications (Target)

- FCM for foreground, background, killed state
- Separate handling for text, audio call, video call, call ended, low balance
- Per-device token storage and token refresh update path

## Scalability Strategy for 50k Concurrent Sessions

High-level:
- Stateless horizontally scaled signaling nodes
- Redis cluster as shared session source of truth with TTL
- Socket adapter using Redis pub/sub for cross-node real-time sync
- Kafka for reliable service decoupling and replay-safe reconciliation
- First expected bottleneck: Redis hot-key pressure around session lock churn and presence fan-out

See docs/architecture-diagram.md for the diagram and scaling notes.

## Assumptions

- Caller buys mocked credit packages (no real payment gateway in assignment scope)
- Agora handles global media routing and TURN/STUN complexity
- Push implementation uses FCM for Android and standard APNs/VoIP handling notes for iOS
- Platform cut is configurable from server environment, not app binary
- iOS VoIP pushes require Apple Developer account provisioning, Push Notifications + VoIP Background Mode capabilities, and APNs keys/certs bound to the app bundle.

## Trade-offs (Current)

- Prioritised stable scaffolding and strict sequence readiness over rushed feature implementation
- Chose explicit service boundaries now to avoid refactor risk during Phase 1 billing/call work
- Deferred Flutter runtime bootstrapping command because Flutter SDK is not installed in this environment

## Known Limitations / Incomplete Items

- No production API contracts implemented yet
- No database schema/migration files yet
- No real Socket.io signaling flow yet
- No Agora token issuance endpoint yet
- No FCM runtime wiring yet
- No billing ledger tables/transactions yet

These are intentionally explicit to avoid hidden scope and to support partial stable submission strategy.

## Local Setup

1. Start infrastructure + services:
   - docker compose up --build
2. Verify health endpoints:
   - http://localhost:3000/health ... http://localhost:3007/health
3. Verify implemented Phase 1.1 auth + token endpoints:
   - POST http://localhost:3001/auth/register
   - POST http://localhost:3001/auth/login
   - POST http://localhost:3001/auth/refresh
   - GET http://localhost:3001/auth/me
   - GET http://localhost:3000/v1/me (gateway token guard)
   - POST http://localhost:3005/calls/rtc/token
   - POST http://localhost:3005/calls/rtc/token/refresh
   - GET http://localhost:3003/discovery/hosts
   - GET http://localhost:3003/discovery/hosts/:hostId
   - GET http://localhost:3006/billing/packages
   - POST http://localhost:3006/billing/purchase
   - POST http://localhost:3006/billing/eligibility/check
   - POST http://localhost:3004/chat/messages/send
   - GET http://localhost:3004/chat/conversations
   - GET http://localhost:3004/chat/conversations/:conversationId/messages
   - POST http://localhost:3004/chat/messages/:messageId/read
   - POST http://localhost:3005/calls/initiate
   - POST http://localhost:3005/calls/:sessionId/accept
   - POST http://localhost:3005/calls/:sessionId/decline
   - POST http://localhost:3005/calls/:sessionId/cancel
   - POST http://localhost:3005/calls/:sessionId/end
   - GET http://localhost:3005/calls/:sessionId
   - GET http://localhost:3005/calls/active/me
   - POST http://localhost:3005/calls/:sessionId/reconnect/start
   - POST http://localhost:3005/calls/:sessionId/reconnect/complete
   - POST http://localhost:3005/calls/:sessionId/video/upgrade/request
   - POST http://localhost:3005/calls/:sessionId/video/upgrade/respond
   - POST http://localhost:3005/calls/:sessionId/video/degrade
   - GET http://localhost:3005/calls/:sessionId/summary
   - POST http://localhost:3002/users/me/block
   - DELETE http://localhost:3002/users/me/block/:targetUserId
   - GET http://localhost:3002/users/me/blocks
   - POST http://localhost:3006/internal/calls/preauth/lock (internal)
   - POST http://localhost:3006/internal/calls/preauth/release (internal)
   - GET http://localhost:3006/billing/calls/:sessionId/summary
   - POST http://localhost:3001/auth/device-token
   - POST http://localhost:3001/internal/auth/device-tokens (internal)
   - POST http://localhost:3007/security/events
   - POST http://localhost:3007/internal/push/dispatch (internal)
   - GET http://localhost:3007/internal/push/ops/summary (internal)
   - GET http://localhost:3007/internal/push/dead-letters (internal)
   - POST http://localhost:3007/internal/push/dead-letters/:pushDispatchId/requeue (internal)
       - Optional headers for audit attribution: `x-actor-id`, `x-actor-role`, `x-request-id`
    - GET http://localhost:3007/internal/push/requeue-audit?pushDispatchId=&actorId=&limit=50 (internal)
    - POST http://localhost:3007/internal/push/ops/retention/run (internal)
    - GET http://localhost:3007/internal/push/providers/status (internal)
4. Flutter app bootstrap (run on your machine with Flutter installed):
   - cd apps/mobile_flutter
   - flutter pub get
   - flutter run --dart-define=AGORA_APP_ID=your_agora_app_id --dart-define=AUTH_SERVICE_BASE_URL=http://10.0.2.2:3001 --dart-define=USER_SERVICE_BASE_URL=http://10.0.2.2:3002 --dart-define=DISCOVERY_SERVICE_BASE_URL=http://10.0.2.2:3003 --dart-define=BILLING_SERVICE_BASE_URL=http://10.0.2.2:3006 --dart-define=CHAT_SERVICE_BASE_URL=http://10.0.2.2:3004 --dart-define=CALL_SERVICE_BASE_URL=http://10.0.2.2:3005 --dart-define=NOTIFICATION_SERVICE_BASE_URL=http://10.0.2.2:3007

## Native Call Lifecycle Wiring

Android:
- `MainActivity` exposes method-channel handlers for `startAndroidForegroundCall` and `stopAndroidForegroundCall`.
- `O8MCallForegroundService` posts a high-priority ongoing call notification while call state is active.

iOS:
- `AppDelegate` exposes method-channel handlers for `showIosIncomingCall` and `endIosCall`.
- CallKit provider reports incoming calls and supports answer/end actions.

For full iOS killed-state VoIP parity, complete environment setup is still required:
- Add PushKit token registration flow and backend VoIP token storage.
- Route incoming call events through APNs VoIP push payloads.
- Ensure Xcode signing/capabilities include Push Notifications + Background Modes (audio, voip, remote-notification).

## What to Build Next (Recommended Immediate Order)

1. Auth service JWT issue/refresh + secure storage in Flutter
2. User + Discovery services for Host profile/rates/availability
3. Billing schema with transactional ledger and platform cut
4. Call service state machine and Redis session locks
5. Socket.io signaling and chat idempotency
6. Agora token generation + in-call reconciliation hooks
7. FCM token registration and incoming call notification flows

## Submission Checklist Reminder

Before submission:
- README fully updated with implemented vs documented items
- Demo video shows both Caller and Host end-to-end
- APK/TestFlight/deploy link included
- Incomplete items explicitly listed with reason

## Submission Readiness Validator

- Run: `powershell -ExecutionPolicy Bypass -File .\scripts\validate-submission-readiness.ps1`
- Detailed checklist: `docs/submission-readiness.md`
- Env template generator: `powershell -ExecutionPolicy Bypass -File .\scripts\print-env-templates.ps1`
- Env setup guide: `docs/env-setup.md`
