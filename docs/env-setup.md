# Environment Setup Quickstart

Use this to generate and manage environment variables required for push/call/auth runtime readiness.

## Generate templates

Run:

- `powershell -ExecutionPolicy Bypass -File .\scripts\print-env-templates.ps1`

This prints three sections:
- Local template
- Staging template
- Production template

## Apply locally (PowerShell)

Example (replace placeholders with real values):

- `$env:JWT_ACCESS_SECRET="..."`
- `$env:JWT_REFRESH_SECRET="..."`
- `$env:RTC_TOKEN_SECRET="..."`
- `$env:INTERNAL_NOTIFICATION_KEY="..."`
- `$env:INTERNAL_BILLING_KEY="..."`
- `$env:FCM_SERVER_KEY="..."`

Then run:

- `docker compose up --build`

## APNs values (when enabling iOS push)

Set all of:
- `APNS_PROVIDER_ENABLED=true`
- `APNS_TEAM_ID`
- `APNS_KEY_ID`
- `APNS_BUNDLE_ID`
- `APNS_AUTH_KEY_BASE64`
- `APNS_USE_SANDBOX` (`true` for staging, `false` for production)

## Flutter runtime artifacts

For push on device/emulator, also ensure:
- `apps/mobile_flutter/android/app/google-services.json`
- `apps/mobile_flutter/ios/Runner/GoogleService-Info.plist`

## Validate readiness

- `powershell -ExecutionPolicy Bypass -File .\scripts\validate-submission-readiness.ps1`
