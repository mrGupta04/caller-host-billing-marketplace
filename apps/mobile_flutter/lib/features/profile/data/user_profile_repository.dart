import 'package:dio/dio.dart';
import '../../../core/config/app_config.dart';

class UserProfileRepository {
  UserProfileRepository()
      : _dio = Dio(
          BaseOptions(
            baseUrl: AppConfig.userServiceBaseUrl,
            connectTimeout: const Duration(seconds: 10),
            receiveTimeout: const Duration(seconds: 10),
          ),
        );

  final Dio _dio;

  Future<Map<String, dynamic>> getMyProfile({required String accessToken}) async {
    final response = await _dio.get(
      '/profiles/me',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> updateHostRates({
    required String accessToken,
    required double audioPerMinute,
    required double videoPerMinute,
    required double textPerMessage,
  }) async {
    final response = await _dio.patch(
      '/hosts/me/rates',
      data: {
        'audioPerMinute': audioPerMinute,
        'videoPerMinute': videoPerMinute,
        'textPerMessage': textPerMessage,
      },
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> updateHostAvailability({
    required String accessToken,
    required String availability,
  }) async {
    final response = await _dio.patch(
      '/hosts/me/availability',
      data: {'availability': availability},
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> getHostEarnings({required String accessToken}) async {
    final response = await _dio.get(
      '/hosts/me/earnings',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> getCallerBalance({required String accessToken}) async {
    final response = await _dio.get(
      '/callers/me/balance',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> getCallerTransactions({required String accessToken}) async {
    final response = await _dio.get(
      '/callers/me/transactions',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> topupCaller({
    required String accessToken,
    required double amount,
  }) async {
    final response = await _dio.post(
      '/callers/me/topup',
      data: {'amount': amount},
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }
}
