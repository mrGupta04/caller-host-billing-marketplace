import 'dart:io';

import 'package:flutter/services.dart';

class NativeCallLifecycleService {
  NativeCallLifecycleService._();

  static const MethodChannel _channel = MethodChannel('o8m/native_call_lifecycle');

  static Future<void> startAndroidForegroundCall({
    required String sessionId,
    required String callType,
    required String peerLabel,
  }) async {
    if (!Platform.isAndroid) {
      return;
    }
    await _channel.invokeMethod<void>('startAndroidForegroundCall', {
      'sessionId': sessionId,
      'callType': callType,
      'peerLabel': peerLabel,
    });
  }

  static Future<void> stopAndroidForegroundCall() async {
    if (!Platform.isAndroid) {
      return;
    }
    await _channel.invokeMethod<void>('stopAndroidForegroundCall');
  }

  static Future<void> showIosIncomingCall({
    required String sessionId,
    required String callerName,
    required bool isVideo,
  }) async {
    if (!Platform.isIOS) {
      return;
    }
    await _channel.invokeMethod<void>('showIosIncomingCall', {
      'sessionId': sessionId,
      'callerName': callerName,
      'isVideo': isVideo,
    });
  }

  static Future<void> endIosCall({required String sessionId}) async {
    if (!Platform.isIOS) {
      return;
    }
    await _channel.invokeMethod<void>('endIosCall', {
      'sessionId': sessionId,
    });
  }
}
