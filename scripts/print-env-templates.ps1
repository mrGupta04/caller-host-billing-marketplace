$ErrorActionPreference = 'Stop'

function New-Secret {
    param([int]$Length = 48)
    $bytes = New-Object byte[] $Length
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return [Convert]::ToBase64String($bytes).Replace('=', '').Replace('+', '').Replace('/', '')
}

$jwtAccess = New-Secret
$jwtRefresh = New-Secret
$internalNotification = New-Secret
$internalBilling = New-Secret
$rtcSecret = New-Secret

$localTemplate = @"
# =========================
# LOCAL .env template
# =========================
JWT_ACCESS_SECRET=$jwtAccess
JWT_REFRESH_SECRET=$jwtRefresh
RTC_TOKEN_SECRET=$rtcSecret
INTERNAL_NOTIFICATION_KEY=$internalNotification
INTERNAL_BILLING_KEY=$internalBilling
FCM_SERVER_KEY=<set_real_fcm_server_key>
PUSH_PROVIDER_MODE=fcm
APNS_PROVIDER_ENABLED=false
APNS_TEAM_ID=
APNS_KEY_ID=
APNS_BUNDLE_ID=
APNS_AUTH_KEY_BASE64=
APNS_USE_SANDBOX=false
"@

$stagingTemplate = @"
# =========================
# STAGING env template
# =========================
JWT_ACCESS_SECRET=<staging_jwt_access_secret>
JWT_REFRESH_SECRET=<staging_jwt_refresh_secret>
RTC_TOKEN_SECRET=<staging_rtc_secret>
INTERNAL_NOTIFICATION_KEY=<staging_internal_notification_key>
INTERNAL_BILLING_KEY=<staging_internal_billing_key>
FCM_SERVER_KEY=<staging_fcm_server_key>
PUSH_PROVIDER_MODE=hybrid
APNS_PROVIDER_ENABLED=true
APNS_TEAM_ID=<staging_apns_team_id>
APNS_KEY_ID=<staging_apns_key_id>
APNS_BUNDLE_ID=<staging_apns_bundle_id>
APNS_AUTH_KEY_BASE64=<staging_apns_auth_key_base64>
APNS_USE_SANDBOX=true
"@

$productionTemplate = @"
# =========================
# PRODUCTION env template
# =========================
JWT_ACCESS_SECRET=<prod_jwt_access_secret>
JWT_REFRESH_SECRET=<prod_jwt_refresh_secret>
RTC_TOKEN_SECRET=<prod_rtc_secret>
INTERNAL_NOTIFICATION_KEY=<prod_internal_notification_key>
INTERNAL_BILLING_KEY=<prod_internal_billing_key>
FCM_SERVER_KEY=<prod_fcm_server_key>
PUSH_PROVIDER_MODE=hybrid
APNS_PROVIDER_ENABLED=true
APNS_TEAM_ID=<prod_apns_team_id>
APNS_KEY_ID=<prod_apns_key_id>
APNS_BUNDLE_ID=<prod_apns_bundle_id>
APNS_AUTH_KEY_BASE64=<prod_apns_auth_key_base64>
APNS_USE_SANDBOX=false
"@

Write-Host ''
Write-Host $localTemplate
Write-Host $stagingTemplate
Write-Host $productionTemplate
Write-Host ''
Write-Host 'Usage notes:'
Write-Host '1) Save values to your secret manager / CI variables (do not commit real secrets).'
Write-Host '2) For local docker compose, export variables in shell before running docker compose up --build.'
Write-Host '3) For Flutter push on device/emulator, add Firebase config files and rebuild app.'
