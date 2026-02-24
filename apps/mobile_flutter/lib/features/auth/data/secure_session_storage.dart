import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class SecureSessionStorage {
  const SecureSessionStorage(this._storage);

  final FlutterSecureStorage _storage;

  static const _accessTokenKey = 'access_token';
  static const _refreshTokenKey = 'refresh_token';
  static const _roleKey = 'role';
  static const _displayNameKey = 'display_name';
  static const _emailKey = 'email';
  static const _userIdKey = 'user_id';
  static const _deviceIdKey = 'device_id';

  Future<void> persist({
    required String accessToken,
    required String refreshToken,
    required String role,
    required String displayName,
    required String email,
    required String userId,
    required String deviceId,
  }) async {
    await _storage.write(key: _accessTokenKey, value: accessToken);
    await _storage.write(key: _refreshTokenKey, value: refreshToken);
    await _storage.write(key: _roleKey, value: role);
    await _storage.write(key: _displayNameKey, value: displayName);
    await _storage.write(key: _emailKey, value: email);
    await _storage.write(key: _userIdKey, value: userId);
    await _storage.write(key: _deviceIdKey, value: deviceId);
  }

  Future<Map<String, String?>> readAll() async {
    return {
      _accessTokenKey: await _storage.read(key: _accessTokenKey),
      _refreshTokenKey: await _storage.read(key: _refreshTokenKey),
      _roleKey: await _storage.read(key: _roleKey),
      _displayNameKey: await _storage.read(key: _displayNameKey),
      _emailKey: await _storage.read(key: _emailKey),
      _userIdKey: await _storage.read(key: _userIdKey),
      _deviceIdKey: await _storage.read(key: _deviceIdKey),
    };
  }

  Future<void> clear() => _storage.deleteAll();
}
