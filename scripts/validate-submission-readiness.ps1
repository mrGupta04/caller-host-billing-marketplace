$ErrorActionPreference = 'Stop'

function Add-Result {
    param(
        [string]$Status,
        [string]$Category,
        [string]$Message
    )
    $script:Results += [PSCustomObject]@{
        Status = $Status
        Category = $Category
        Message = $Message
    }
}

function Test-PathSafe {
    param([string]$Path)
    return [bool](Test-Path -LiteralPath $Path)
}

$root = Split-Path -Parent $PSScriptRoot
$composePath = Join-Path $root 'docker-compose.yml'
$notificationEnvExample = Join-Path $root 'services\notification-service\.env.example'
$authEnvExample = Join-Path $root 'services\auth-service\.env.example'
$flutterPubspec = Join-Path $root 'apps\mobile_flutter\pubspec.yaml'
$firebaseAndroid = Join-Path $root 'apps\mobile_flutter\android\app\google-services.json'
$firebaseIos = Join-Path $root 'apps\mobile_flutter\ios\Runner\GoogleService-Info.plist'
$pushLifecycleFile = Join-Path $root 'apps\mobile_flutter\lib\core\notifications\push_lifecycle_service.dart'
$providerFile = Join-Path $root 'services\notification-service\src\push_providers.js'

$script:Results = @()

if (-not (Test-PathSafe -Path $composePath)) {
    Add-Result -Status 'BLOCKED' -Category 'Workspace' -Message 'docker-compose.yml not found.'
}
else {
    $composeText = Get-Content -LiteralPath $composePath -Raw

    $checks = @(
        @{ Key = 'INTERNAL_NOTIFICATION_KEY'; Pattern = 'INTERNAL_NOTIFICATION_KEY:\s*\$\{INTERNAL_NOTIFICATION_KEY'; Category = 'Compose Env' },
        @{ Key = 'AUTH_SERVICE_URL'; Pattern = 'AUTH_SERVICE_URL:\s*http://auth-service:3001'; Category = 'Compose Env' },
        @{ Key = 'PUSH_PROVIDER_MODE'; Pattern = 'PUSH_PROVIDER_MODE:\s*\$\{PUSH_PROVIDER_MODE'; Category = 'Compose Env' },
        @{ Key = 'APNS_PROVIDER_ENABLED'; Pattern = 'APNS_PROVIDER_ENABLED:\s*\$\{APNS_PROVIDER_ENABLED'; Category = 'Compose Env' },
        @{ Key = 'FCM_SERVER_KEY'; Pattern = 'FCM_SERVER_KEY:\s*'; Category = 'Compose Env' }
    )

    foreach ($check in $checks) {
        if ($composeText -match $check.Pattern) {
            Add-Result -Status 'PASS' -Category $check.Category -Message "$($check.Key) is wired in docker-compose."
        }
        else {
            Add-Result -Status 'BLOCKED' -Category $check.Category -Message "$($check.Key) is missing from docker-compose notification/auth wiring."
        }
    }

    if ($composeText -match 'FCM_SERVER_KEY:\s*change_me') {
        Add-Result -Status 'BLOCKED' -Category 'Credentials' -Message 'FCM_SERVER_KEY is still placeholder (change_me).'
    }
    else {
        Add-Result -Status 'PASS' -Category 'Credentials' -Message 'FCM_SERVER_KEY is not a placeholder in docker-compose.'
    }

    $apnsPlaceholders = @(
        'APNS_TEAM_ID:\s*\$\{APNS_TEAM_ID:-\}',
        'APNS_KEY_ID:\s*\$\{APNS_KEY_ID:-\}',
        'APNS_BUNDLE_ID:\s*\$\{APNS_BUNDLE_ID:-\}',
        'APNS_AUTH_KEY_BASE64:\s*\$\{APNS_AUTH_KEY_BASE64:-\}'
    )
    $missingApnsCount = 0
    foreach ($pattern in $apnsPlaceholders) {
        if ($composeText -match $pattern) {
            $missingApnsCount += 1
        }
    }
    if ($missingApnsCount -gt 0) {
        Add-Result -Status 'WARN' -Category 'Credentials' -Message 'APNs credential values appear unset (expected unless iOS push is being validated now).'
    }
    else {
        Add-Result -Status 'PASS' -Category 'Credentials' -Message 'APNs credential placeholders appear overridden in compose.'
    }
}

$requiredFiles = @(
    @{ Path = $notificationEnvExample; Name = 'notification-service .env.example'; Category = 'Config Files' },
    @{ Path = $authEnvExample; Name = 'auth-service .env.example'; Category = 'Config Files' },
    @{ Path = $flutterPubspec; Name = 'Flutter pubspec'; Category = 'Config Files' },
    @{ Path = $pushLifecycleFile; Name = 'Push lifecycle service'; Category = 'Implementation' },
    @{ Path = $providerFile; Name = 'Push provider dispatcher'; Category = 'Implementation' }
)

foreach ($file in $requiredFiles) {
    if (Test-PathSafe -Path $file.Path) {
        Add-Result -Status 'PASS' -Category $file.Category -Message "$($file.Name) exists."
    }
    else {
        Add-Result -Status 'BLOCKED' -Category $file.Category -Message "$($file.Name) is missing ($($file.Path))."
    }
}

if (Test-PathSafe -Path $firebaseAndroid) {
    Add-Result -Status 'PASS' -Category 'Firebase Setup' -Message 'Android Firebase config exists (google-services.json).'
}
else {
    Add-Result -Status 'WARN' -Category 'Firebase Setup' -Message 'Android Firebase config missing: apps/mobile_flutter/android/app/google-services.json.'
}

if (Test-PathSafe -Path $firebaseIos) {
    Add-Result -Status 'PASS' -Category 'Firebase Setup' -Message 'iOS Firebase config exists (GoogleService-Info.plist).'
}
else {
    Add-Result -Status 'WARN' -Category 'Firebase Setup' -Message 'iOS Firebase config missing: apps/mobile_flutter/ios/Runner/GoogleService-Info.plist.'
}

$passCount = @($script:Results | Where-Object { $_.Status -eq 'PASS' }).Count
$warnCount = @($script:Results | Where-Object { $_.Status -eq 'WARN' }).Count
$blockedCount = @($script:Results | Where-Object { $_.Status -eq 'BLOCKED' }).Count

Write-Host ''
Write-Host '=== Submission Readiness Report ==='
foreach ($result in $script:Results) {
    Write-Host "[$($result.Status)] [$($result.Category)] $($result.Message)"
}
Write-Host ''
Write-Host "PASS: $passCount  WARN: $warnCount  BLOCKED: $blockedCount"

if ($blockedCount -gt 0) {
    Write-Host 'Overall: NOT READY (blocked items exist).'
    exit 1
}

if ($warnCount -gt 0) {
    Write-Host 'Overall: CONDITIONALLY READY (warnings are mostly credential/runtime artifacts).'
    exit 0
}

Write-Host 'Overall: READY.'
exit 0
