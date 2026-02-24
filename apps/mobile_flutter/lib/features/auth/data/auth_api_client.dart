import 'package:dio/dio.dart';
import '../domain/models/auth_session.dart';

class AuthApiClient {
  const AuthApiClient(this._dio);

  final Dio _dio;

  Future<AuthSession> register({
    required String email,
    required String password,
    required String role,
    required String displayName,
    required String deviceId,
    String? pushToken,
  }) async {
    final response = await _dio.post(
      '/auth/register',
      data: {
        'email': email,
        'password': password,
        'role': role,
        'displayName': displayName,
        'deviceId': deviceId,
        'pushToken': pushToken,
      },
    );
    return _toSession(response.data as Map<String, dynamic>);
  }

  Future<AuthSession> login({
    required String email,
    required String password,
    required String deviceId,
    String? pushToken,
  }) async {
    final response = await _dio.post(
      '/auth/login',
      data: {
        'email': email,
        'password': password,
        'deviceId': deviceId,
        'pushToken': pushToken,
      },
    );
    return _toSession(response.data as Map<String, dynamic>);
  }

  Future<Map<String, String>> refresh({required String refreshToken}) async {
    final response = await _dio.post(
      '/auth/refresh',
      data: {'refreshToken': refreshToken},
    );
    final tokens = (response.data as Map<String, dynamic>)['tokens'] as Map<String, dynamic>;
    return {
      'accessToken': tokens['accessToken'] as String,
      'refreshToken': tokens['refreshToken'] as String,
    };
  }

  Future<void> registerDeviceToken({
    required String accessToken,
    required String deviceId,
    required String pushToken,
  }) async {
    await _dio.post(
      '/auth/device-token',
      data: {
        'deviceId': deviceId,
        'pushToken': pushToken,
      },
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
  }

  AuthSession _toSession(Map<String, dynamic> data) {
    final user = data['user'] as Map<String, dynamic>;
    final tokens = data['tokens'] as Map<String, dynamic>;
    return AuthSession(
      userId: user['id'] as String,
      email: user['email'] as String,
      role: user['role'] as String,
      displayName: user['displayName'] as String,
      accessToken: tokens['accessToken'] as String,
      refreshToken: tokens['refreshToken'] as String,
    );
  }
}
