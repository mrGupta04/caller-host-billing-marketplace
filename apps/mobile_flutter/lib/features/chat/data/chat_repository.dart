import 'package:dio/dio.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;
import '../../../core/config/app_config.dart';

class ChatRepository {
  ChatRepository()
      : _dio = Dio(
          BaseOptions(
            baseUrl: AppConfig.chatServiceBaseUrl,
            connectTimeout: const Duration(seconds: 10),
            receiveTimeout: const Duration(seconds: 10),
          ),
        );

  final Dio _dio;
  io.Socket? _socket;

  Future<List<Map<String, dynamic>>> fetchConversations({required String accessToken}) async {
    final response = await _dio.get(
      '/chat/conversations',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    final rows = (response.data as Map<String, dynamic>)['conversations'] as List<dynamic>? ?? [];
    return rows.map((item) => Map<String, dynamic>.from(item as Map)).toList();
  }

  Future<List<Map<String, dynamic>>> fetchMessages({
    required String accessToken,
    required String conversationId,
  }) async {
    final response = await _dio.get(
      '/chat/conversations/$conversationId/messages',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    final rows = (response.data as Map<String, dynamic>)['messages'] as List<dynamic>? ?? [];
    return rows.map((item) => Map<String, dynamic>.from(item as Map)).toList();
  }

  Future<Map<String, dynamic>> sendMessage({
    required String accessToken,
    required String recipientId,
    required String content,
    required String idempotencyKey,
  }) async {
    final response = await _dio.post(
      '/chat/messages/send',
      data: {
        'recipientId': recipientId,
        'content': content,
        'idempotencyKey': idempotencyKey,
      },
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
    return (response.data as Map<String, dynamic>)['message'] as Map<String, dynamic>;
  }

  Future<void> markRead({required String accessToken, required String messageId}) async {
    await _dio.post(
      '/chat/messages/$messageId/read',
      options: Options(headers: {'Authorization': 'Bearer $accessToken'}),
    );
  }

  void connectSocket({
    required String accessToken,
    required void Function(Map<String, dynamic>) onNewMessage,
    required void Function(Map<String, dynamic>) onDelivered,
    required void Function(Map<String, dynamic>) onRead,
  }) {
    disconnectSocket();
    _socket = io.io(
      AppConfig.chatServiceBaseUrl,
      io.OptionBuilder()
          .setTransports(['websocket'])
          .disableAutoConnect()
          .setAuth({'token': accessToken})
          .build(),
    );

    _socket?.on('chat:new-message', (data) {
      if (data is Map) {
        onNewMessage(Map<String, dynamic>.from(data));
      }
    });
    _socket?.on('chat:delivered', (data) {
      if (data is Map) {
        onDelivered(Map<String, dynamic>.from(data));
      }
    });
    _socket?.on('chat:read', (data) {
      if (data is Map) {
        onRead(Map<String, dynamic>.from(data));
      }
    });

    _socket?.connect();
  }

  void joinConversation(String conversationId) {
    _socket?.emit('chat:join-conversation', {'conversationId': conversationId});
  }

  void leaveConversation(String conversationId) {
    _socket?.emit('chat:leave-conversation', {'conversationId': conversationId});
  }

  void disconnectSocket() {
    _socket?.disconnect();
    _socket?.dispose();
    _socket = null;
  }
}
