# Submission Readiness Checklist

This checklist is designed to separate **implemented code paths** from **external credential/runtime blockers**.

## 1) Run automated readiness validation

From workspace root:

- `powershell -ExecutionPolicy Bypass -File .\scripts\validate-submission-readiness.ps1`

Exit behavior:
- Exit `0`: No hard blockers (`PASS` / `WARN` only)
- Exit `1`: At least one `BLOCKED` item

## 2) Understand report statuses

- `PASS`: Requirement is implemented/wired
- `WARN`: Usually external runtime setup still pending (Firebase/APNs files/keys)
- `BLOCKED`: Required wiring or files missing in repository configuration

## 3) Credential-only blockers to close before final demo

### FCM
- Set `FCM_SERVER_KEY` to real server key in deployment env (not `change_me`)
- Ensure Android app has `apps/mobile_flutter/android/app/google-services.json`

### APNs (if validating iOS push)
- Set these envs for notification service:
  - `APNS_PROVIDER_ENABLED=true`
  - `APNS_TEAM_ID`
  - `APNS_KEY_ID`
  - `APNS_BUNDLE_ID`
  - `APNS_AUTH_KEY_BASE64`
  - Optional: `APNS_USE_SANDBOX=true` for sandbox testing
- Ensure iOS app has `apps/mobile_flutter/ios/Runner/GoogleService-Info.plist` and signing/provisioning set

## 4) Internal push ops endpoints available

- `GET /internal/push/providers/status`
- `GET /internal/push/ops/summary`
- `GET /internal/push/dead-letters`
- `POST /internal/push/dead-letters/:pushDispatchId/requeue`
- `GET /internal/push/requeue-audit`
- `POST /internal/push/ops/retention/run`

All require `x-internal-notification-key`.

## 5) Final submission note

If code paths are implemented and only credentials remain, mark the project as **implementation-complete, credential-gated for production runtime delivery**.
