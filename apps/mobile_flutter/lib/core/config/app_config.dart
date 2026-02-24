class AppConfig {
  static const agoraAppId = String.fromEnvironment(
    'AGORA_APP_ID',
    defaultValue: '',
  );

  static const authServiceBaseUrl = String.fromEnvironment(
    'AUTH_SERVICE_BASE_URL',
    defaultValue: 'http://10.0.2.2:3001',
  );

  static const userServiceBaseUrl = String.fromEnvironment(
    'USER_SERVICE_BASE_URL',
    defaultValue: 'http://10.0.2.2:3002',
  );

  static const discoveryServiceBaseUrl = String.fromEnvironment(
    'DISCOVERY_SERVICE_BASE_URL',
    defaultValue: 'http://10.0.2.2:3003',
  );

  static const billingServiceBaseUrl = String.fromEnvironment(
    'BILLING_SERVICE_BASE_URL',
    defaultValue: 'http://10.0.2.2:3006',
  );

  static const chatServiceBaseUrl = String.fromEnvironment(
    'CHAT_SERVICE_BASE_URL',
    defaultValue: 'http://10.0.2.2:3004',
  );

  static const callServiceBaseUrl = String.fromEnvironment(
    'CALL_SERVICE_BASE_URL',
    defaultValue: 'http://10.0.2.2:3005',
  );

  static const notificationServiceBaseUrl = String.fromEnvironment(
    'NOTIFICATION_SERVICE_BASE_URL',
    defaultValue: 'http://10.0.2.2:3007',
  );
}
