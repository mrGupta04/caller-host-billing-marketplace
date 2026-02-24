import 'package:dio/dio.dart';
import '../../../core/config/app_config.dart';

class CallRepository {
  CallRepository()
      : _dio = Dio(
          BaseOptions(
            baseUrl: AppConfig.callServiceBaseUrl,
            connectTimeout: const Duration(seconds: 10),
            receiveTimeout: const Duration(seconds: 10),
          ),
        );

  final Dio _dio;

  Future<Map<String, dynamic>> initiateCall({
    required String accessToken,
    required String hostId,
    required String callType,
    required String idempotencyKey,
  }) async {
    final response = await _dio.post(
      '/calls/initiate',
      data: {
        'hostId': hostId,
        'callType': callType,
        'idempotencyKey': idempotencyKey,
      },
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> getSession({
    required String accessToken,
    required String sessionId,
  }) async {
    final response = await _dio.get(
      '/calls/$sessionId',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> getCallSummary({
    required String accessToken,
    required String sessionId,
  }) async {
    final response = await _dio.get(
      '/calls/$sessionId/summary',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['summary'] as Map<String, dynamic>;
  }

  Future<List<Map<String, dynamic>>> getActiveMine({required String accessToken}) async {
    final response = await _dio.get(
      '/calls/active/me',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    final rows = (response.data as Map<String, dynamic>)['sessions'] as List<dynamic>? ?? [];
    return rows.map((row) => Map<String, dynamic>.from(row as Map)).toList();
  }

  Future<Map<String, dynamic>> acceptCall({
    required String accessToken,
    required String sessionId,
  }) async {
    final response = await _dio.post(
      '/calls/$sessionId/accept',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> declineCall({
    required String accessToken,
    required String sessionId,
  }) async {
    final response = await _dio.post(
      '/calls/$sessionId/decline',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> cancelCall({
    required String accessToken,
    required String sessionId,
  }) async {
    final response = await _dio.post(
      '/calls/$sessionId/cancel',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> endCall({
    required String accessToken,
    required String sessionId,
  }) async {
    final response = await _dio.post(
      '/calls/$sessionId/end',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> startReconnect({
    required String accessToken,
    required String sessionId,
  }) async {
    final response = await _dio.post(
      '/calls/$sessionId/reconnect/start',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> completeReconnect({
    required String accessToken,
    required String sessionId,
  }) async {
    final response = await _dio.post(
      '/calls/$sessionId/reconnect/complete',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> requestVideoUpgrade({
    required String accessToken,
    required String sessionId,
  }) async {
    final response = await _dio.post(
      '/calls/$sessionId/video/upgrade/request',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> respondVideoUpgrade({
    required String accessToken,
    required String sessionId,
    required bool accept,
  }) async {
    final response = await _dio.post(
      '/calls/$sessionId/video/upgrade/respond',
      data: {'accept': accept},
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> degradeVideo({
    required String accessToken,
    required String sessionId,
    String reason = 'network_degradation',
  }) async {
    final response = await _dio.post(
      '/calls/$sessionId/video/degrade',
      data: {'reason': reason},
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['session'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> issueRtcToken({
    required String accessToken,
    required String sessionId,
    required String channelName,
    required String callType,
  }) async {
    final response = await _dio.post(
      '/calls/rtc/token',
      data: {
        'sessionId': sessionId,
        'channelName': channelName,
        'callType': callType,
      },
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> refreshRtcToken({
    required String accessToken,
    required String sessionId,
    required String channelName,
    required String callType,
  }) async {
    final response = await _dio.post(
      '/calls/rtc/token/refresh',
      data: {
        'sessionId': sessionId,
        'channelName': channelName,
        'callType': callType,
      },
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }
}
