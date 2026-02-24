import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import '../../features/call/data/native_call_lifecycle_service.dart';
import '../router/app_router.dart';

@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  try {
    await Firebase.initializeApp();
  } catch (_) {
    // Safe no-op when Firebase isn't configured in the environment.
  }
}

class PushLifecycleService {
  PushLifecycleService._();

  static bool _initialized = false;

  static Future<void> initialize() async {
    if (_initialized) {
      return;
    }
    _initialized = true;

    try {
      await Firebase.initializeApp();
    } catch (_) {
      // Keep app boot resilient even when Firebase files are not yet configured.
      return;
    }

    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);

    final initialMessage = await FirebaseMessaging.instance.getInitialMessage();
    if (initialMessage != null) {
      _handleNavigation(initialMessage);
    }

    FirebaseMessaging.onMessageOpenedApp.listen(_handleNavigation);

    FirebaseMessaging.onMessage.listen((message) {
      if (kDebugMode) {
        final eventType = message.data['eventType'];
        debugPrint('Foreground push received: $eventType');
      }
    });
  }

  static void _handleNavigation(RemoteMessage message) {
    final data = message.data;
    final eventType = '${data['eventType'] ?? ''}';
    final sessionId = '${data['sessionId'] ?? ''}';

    if (eventType == 'incoming_audio_call' || eventType == 'incoming_video_call') {
      if (sessionId.isNotEmpty) {
        NativeCallLifecycleService.showIosIncomingCall(
          sessionId: sessionId,
          callerName: '${data['callerId'] ?? 'Caller'}',
          isVideo: eventType == 'incoming_video_call',
        ).catchError((_) {});
      }
      if (sessionId.isNotEmpty) {
        appRouter.go('/host/incoming-calls?sessionId=$sessionId');
      } else {
        appRouter.go('/host/incoming-calls');
      }
      return;
    }

    if (sessionId.isNotEmpty && (eventType == 'call_accepted' || eventType == 'call_ended' || eventType == 'low_balance_call_ended')) {
      if (eventType == 'call_ended' || eventType == 'low_balance_call_ended') {
        NativeCallLifecycleService.endIosCall(sessionId: sessionId).catchError((_) {});
      }
      appRouter.go('/call/session/$sessionId');
      return;
    }

    final conversationId = '${data['conversationId'] ?? ''}';
    final senderId = '${data['senderId'] ?? ''}';
    if (eventType == 'text_message') {
      final peerId = senderId.isNotEmpty ? senderId : conversationId;
      if (peerId.isNotEmpty) {
        appRouter.go('/chat/$peerId?name=$peerId');
      } else {
        appRouter.go('/chat/inbox');
      }
    }
  }
}
