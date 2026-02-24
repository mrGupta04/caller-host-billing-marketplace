import 'package:dio/dio.dart';
import '../../../core/config/app_config.dart';

class DiscoveryRepository {
  DiscoveryRepository()
      : _dio = Dio(
          BaseOptions(
            baseUrl: AppConfig.discoveryServiceBaseUrl,
            connectTimeout: const Duration(seconds: 10),
            receiveTimeout: const Duration(seconds: 10),
          ),
        );

  final Dio _dio;

  Future<List<Map<String, dynamic>>> getHosts({required String accessToken}) async {
    final response = await _dio.get(
      '/discovery/hosts',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    final hosts = (response.data as Map<String, dynamic>)['hosts'] as List<dynamic>? ?? [];
    return hosts.map((item) => Map<String, dynamic>.from(item as Map)).toList();
  }

  Future<Map<String, dynamic>> getHostById({
    required String accessToken,
    required String hostId,
  }) async {
    final response = await _dio.get(
      '/discovery/hosts/$hostId',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['host'] as Map<String, dynamic>;
  }
}
