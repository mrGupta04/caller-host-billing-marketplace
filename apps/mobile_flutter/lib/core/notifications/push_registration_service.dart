import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:uuid/uuid.dart';

class PushRegistrationService {
  PushRegistrationService({
    FlutterSecureStorage? secureStorage,
    FirebaseMessaging? messaging,
  })  : _storage = secureStorage ?? const FlutterSecureStorage(),
      _messaging = messaging;

  final FlutterSecureStorage _storage;
    final FirebaseMessaging? _messaging;

  static const _deviceIdKey = 'device_id';

  Future<String> getOrCreateDeviceId() async {
    final existing = await _storage.read(key: _deviceIdKey);
    if (existing != null && existing.isNotEmpty) {
      return existing;
    }
    const uuid = Uuid();
    final generated = uuid.v4();
    await _storage.write(key: _deviceIdKey, value: generated);
    return generated;
  }

  Future<String?> getPushToken() async {
    final messaging = _resolveMessaging();
    if (messaging == null) {
      return null;
    }
    await messaging.requestPermission();
    return messaging.getToken();
  }

  Stream<String> get onTokenRefresh => _resolveMessaging()?.onTokenRefresh ?? const Stream<String>.empty();

  FirebaseMessaging? _resolveMessaging() {
    if (_messaging != null) {
      return _messaging;
    }
    if (Firebase.apps.isEmpty) {
      return null;
    }
    try {
      return FirebaseMessaging.instance;
    } catch (_) {
      return null;
    }
  }
}
