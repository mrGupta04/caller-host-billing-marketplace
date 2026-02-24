import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import '../../../core/notifications/push_registration_service.dart';
import '../../../core/config/app_config.dart';
import '../domain/models/auth_session.dart';
import 'auth_api_client.dart';
import 'secure_session_storage.dart';

class AuthRepository {
  AuthRepository()
      : _storage = const SecureSessionStorage(const FlutterSecureStorage()),
        _apiClient = AuthApiClient(
          Dio(
            BaseOptions(
              baseUrl: AppConfig.authServiceBaseUrl,
              connectTimeout: const Duration(seconds: 10),
              receiveTimeout: const Duration(seconds: 10),
            ),
          ),
        ),
        _pushRegistrationService = PushRegistrationService();

  final SecureSessionStorage _storage;
  final AuthApiClient _apiClient;
  final PushRegistrationService _pushRegistrationService;

  Future<AuthSession> register({
    required String email,
    required String password,
    required String role,
    required String displayName,
    required String deviceId,
    String? pushToken,
  }) async {
    final session = await _apiClient.register(
      email: email,
      password: password,
      role: role,
      displayName: displayName,
      deviceId: deviceId,
      pushToken: pushToken,
    );
    await _persist(session, deviceId: deviceId);
    return session;
  }

  Future<AuthSession> login({
    required String email,
    required String password,
    required String deviceId,
    String? pushToken,
  }) async {
    final session = await _apiClient.login(
      email: email,
      password: password,
      deviceId: deviceId,
      pushToken: pushToken,
    );
    await _persist(session, deviceId: deviceId);
    return session;
  }

  Future<AuthSession?> restoreSession() async {
    final all = await _storage.readAll();
    final accessToken = all['access_token'];
    final refreshToken = all['refresh_token'];
    final role = all['role'];
    final displayName = all['display_name'];
    final email = all['email'];
    final userId = all['user_id'];

    if (accessToken == null || refreshToken == null || role == null || displayName == null || email == null || userId == null) {
      return null;
    }

    return AuthSession(
      userId: userId,
      email: email,
      role: role,
      displayName: displayName,
      accessToken: accessToken,
      refreshToken: refreshToken,
    );
  }

  Future<AuthSession?> refreshTokensIfNeeded() async {
    final all = await _storage.readAll();
    final refreshToken = all['refresh_token'];
    if (refreshToken == null) {
      return null;
    }
    final refreshed = await _apiClient.refresh(refreshToken: refreshToken);
    await _storage.persist(
      accessToken: refreshed['accessToken']!,
      refreshToken: refreshed['refreshToken']!,
      role: all['role']!,
      displayName: all['display_name']!,
      email: all['email']!,
      userId: all['user_id']!,
      deviceId: all['device_id'] ?? await _pushRegistrationService.getOrCreateDeviceId(),
    );
    return AuthSession(
      userId: all['user_id']!,
      email: all['email']!,
      role: all['role']!,
      displayName: all['display_name']!,
      accessToken: refreshed['accessToken']!,
      refreshToken: refreshed['refreshToken']!,
    );
  }

  Stream<String> get pushTokenRefreshStream => _pushRegistrationService.onTokenRefresh;

  Future<String> getOrCreateDeviceId() => _pushRegistrationService.getOrCreateDeviceId();

  Future<String?> getCurrentPushToken() => _pushRegistrationService.getPushToken();

  Future<void> syncPushToken({
    required AuthSession session,
    required String deviceId,
    required String pushToken,
  }) {
    return _apiClient.registerDeviceToken(
      accessToken: session.accessToken,
      deviceId: deviceId,
      pushToken: pushToken,
    );
  }

  Future<String?> getStoredDeviceId() async {
    final all = await _storage.readAll();
    return all['device_id'];
  }

  Future<void> logout() => _storage.clear();

  Future<void> _persist(AuthSession session, {required String deviceId}) {
    return _storage.persist(
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      role: session.role,
      displayName: session.displayName,
      email: session.email,
      userId: session.userId,
      deviceId: deviceId,
    );
  }
}
