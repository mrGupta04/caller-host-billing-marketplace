# Phase 1 Sequence Tracker

Use this file as your strict implementation order guardrail.

## 1.1 Project Architecture & Security Foundation
- [ ] Layer boundaries enforced (UI, state, repository, signaling, media, billing, notifications)
- [ ] No business logic in widgets
- [ ] Role-based routing in one Flutter codebase
- [ ] No hardcoded keys/secrets
- [ ] Server-side short-lived RTC tokens + refresh endpoint
- [ ] HTTPS only

## 1.2 Authentication & Two-Sided Role System
- [ ] Role-select registration/login flow
- [ ] Persistent session
- [ ] Multi-device login support
- [ ] Per-device push token registration
- [ ] Host profile + rates + availability + earnings history
- [ ] Caller profile + balance + transaction history

## 1.3 Host Discovery
- [ ] Host list with rates + availability
- [ ] Busy/Offline/In-call restrictions
- [ ] Host detail page + CTA
- [ ] Persistent caller balance visibility

## 1.4 Credit System
- [ ] Mock top-up packages
- [ ] Server-side balance enforcement
- [ ] Insufficient balance block for min 1 minute

## 1.5 Messaging
- [ ] Real-time chat both roles
- [ ] Server IDs + timestamps + ordering
- [ ] Sent/Delivered/Read receipts
- [ ] Idempotent send
- [ ] Per-message billing with host credit and platform cut

## 1.6 Call Signaling
- [ ] Server-authoritative call state machine
- [ ] SessionId and idempotent call initiation
- [ ] Timeout + cleanup + pre-auth release

## 1.7 Audio Calling
- [ ] Caller and host incoming/in-call UX
- [ ] Permission handling iOS/Android
- [ ] Reconnect logic (10s) with same session
- [ ] Crash recovery, no ghost sessions

## 1.8 Video Calling
- [ ] Video call flow end-to-end
- [ ] Audio->video upgrade in same session
- [ ] Bandwidth downgrade fallback and billing rate switch
- [ ] Full media cleanup

## 1.9 Billing Engine
- [ ] Pre-auth lock/release
- [ ] Server timer + deduction + host credit + platform ledger
- [ ] Auto-end on zero balance
- [ ] Post-call summaries
