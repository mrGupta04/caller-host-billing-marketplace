import 'package:dio/dio.dart';
import '../../../core/config/app_config.dart';

class BillingRepository {
  BillingRepository()
      : _dio = Dio(
          BaseOptions(
            baseUrl: AppConfig.billingServiceBaseUrl,
            connectTimeout: const Duration(seconds: 10),
            receiveTimeout: const Duration(seconds: 10),
          ),
        );

  final Dio _dio;

  Future<List<Map<String, dynamic>>> getPackages({required String accessToken}) async {
    final response = await _dio.get(
      '/billing/packages',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    final packages = (response.data as Map<String, dynamic>)['packages'] as List<dynamic>? ?? [];
    return packages.map((item) => Map<String, dynamic>.from(item as Map)).toList();
  }

  Future<Map<String, dynamic>> purchasePackage({
    required String accessToken,
    required String packageId,
  }) async {
    final response = await _dio.post(
      '/billing/purchase',
      data: {'packageId': packageId},
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> checkEligibility({
    required String accessToken,
    required String hostId,
    required String interactionType,
  }) async {
    final response = await _dio.post(
      '/billing/eligibility/check',
      data: {
        'hostId': hostId,
        'interactionType': interactionType,
      },
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return response.data as Map<String, dynamic>;
  }
}
