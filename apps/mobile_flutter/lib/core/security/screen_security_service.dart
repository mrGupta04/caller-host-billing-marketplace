import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_windowmanager/flutter_windowmanager.dart';

import '../config/app_config.dart';

class ScreenSecurityService {
  ScreenSecurityService()
      : _dio = Dio(
          BaseOptions(
            baseUrl: AppConfig.notificationServiceBaseUrl,
            connectTimeout: const Duration(seconds: 8),
            receiveTimeout: const Duration(seconds: 8),
          ),
        );

  final Dio _dio;

  Future<void> enableSecureScreen({
    required String accessToken,
    required String screenName,
  }) async {
    if (!kIsWeb && Platform.isAndroid) {
      await FlutterWindowManager.addFlags(FlutterWindowManager.FLAG_SECURE);
      await _emitEvent(
        accessToken: accessToken,
        eventType: 'secure_flag_enabled',
        screenName: screenName,
        metadata: {'platform': 'android'},
      );
      return;
    }

    await _emitEvent(
      accessToken: accessToken,
      eventType: 'secure_flag_best_effort',
      screenName: screenName,
      metadata: {
        'platform': kIsWeb ? 'web' : 'ios_or_other',
        'note': 'No FLAG_SECURE equivalent enforced by this client',
      },
    );
  }

  Future<void> disableSecureScreen({
    required String accessToken,
    required String screenName,
  }) async {
    if (!kIsWeb && Platform.isAndroid) {
      await FlutterWindowManager.clearFlags(FlutterWindowManager.FLAG_SECURE);
    }

    await _emitEvent(
      accessToken: accessToken,
      eventType: 'secure_flag_disabled',
      screenName: screenName,
      metadata: {'platform': kIsWeb ? 'web' : (Platform.isAndroid ? 'android' : 'ios_or_other')},
    );
  }

  Future<void> _emitEvent({
    required String accessToken,
    required String eventType,
    required String screenName,
    Map<String, dynamic>? metadata,
  }) async {
    try {
      await _dio.post(
        '/security/events',
        data: {
          'eventType': eventType,
          'screen': screenName,
          'metadata': metadata ?? <String, dynamic>{},
        },
        options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
      );
    } catch (_) {
      // Non-blocking by design for UX continuity.
    }
  }
}
