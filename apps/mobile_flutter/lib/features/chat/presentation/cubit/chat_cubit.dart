import 'package:flutter_bloc/flutter_bloc.dart';
import '../../data/chat_repository.dart';
import 'chat_state.dart';

class ChatCubit extends Cubit<ChatState> {
  ChatCubit(this._repository) : super(const ChatState());

  final ChatRepository _repository;
  String? _accessToken;
  String? _selfUserId;
  String? _peerId;

  static String buildConversationId(String a, String b) {
    final ids = [a, b]..sort();
    return '${ids[0]}_${ids[1]}';
  }

  Future<void> initialize({
    required String accessToken,
    required String selfUserId,
    required String peerId,
  }) async {
    _accessToken = accessToken;
    _selfUserId = selfUserId;
    _peerId = peerId;
    final conversationId = buildConversationId(selfUserId, peerId);

    emit(state.copyWith(isLoading: true, conversationId: conversationId, errorMessage: null));

    _repository.connectSocket(
      accessToken: accessToken,
      onNewMessage: (message) {
        if (message['conversationId'] != state.conversationId) {
          return;
        }
        final exists = state.messages.any((m) => m['messageId'] == message['messageId']);
        if (exists) {
          return;
        }
        emit(state.copyWith(messages: [...state.messages, message]));
        _markIncomingAsRead([message]);
      },
      onDelivered: (payload) {
        if (payload['conversationId'] != state.conversationId) {
          return;
        }
        final ids = (payload['messageIds'] as List<dynamic>? ?? []).map((e) => '$e').toSet();
        final deliveredAt = payload['deliveredAt'];
        final updated = state.messages.map((message) {
          if (!ids.contains('${message['messageId']}')) {
            return message;
          }
          return {
            ...message,
            'status': 'delivered',
            'deliveredAt': deliveredAt,
          };
        }).toList();
        emit(state.copyWith(messages: updated));
      },
      onRead: (payload) {
        if (payload['conversationId'] != state.conversationId) {
          return;
        }
        final messageId = '${payload['messageId']}';
        final readAt = payload['readAt'];
        final updated = state.messages.map((message) {
          if ('${message['messageId']}' != messageId) {
            return message;
          }
          return {
            ...message,
            'status': 'read',
            'readAt': readAt,
          };
        }).toList();
        emit(state.copyWith(messages: updated));
      },
    );
    _repository.joinConversation(conversationId);

    try {
      final messages = await _repository.fetchMessages(
        accessToken: accessToken,
        conversationId: conversationId,
      );
      emit(state.copyWith(isLoading: false, messages: messages));
      await _markIncomingAsRead(messages);
    } catch (error) {
      emit(state.copyWith(isLoading: false, errorMessage: error.toString()));
    }
  }

  Future<void> sendMessage(String content) async {
    final accessToken = _accessToken;
    final peerId = _peerId;
    if (accessToken == null || peerId == null) {
      return;
    }

    final trimmed = content.trim();
    if (trimmed.isEmpty) {
      return;
    }

    final idempotencyKey = '${DateTime.now().microsecondsSinceEpoch}_${trimmed.hashCode}';
    try {
      final message = await _repository.sendMessage(
        accessToken: accessToken,
        recipientId: peerId,
        content: trimmed,
        idempotencyKey: idempotencyKey,
      );
      final exists = state.messages.any((m) => m['messageId'] == message['messageId']);
      if (!exists) {
        emit(state.copyWith(messages: [...state.messages, message]));
      }
    } catch (error) {
      emit(state.copyWith(errorMessage: error.toString()));
    }
  }

  Future<void> _markIncomingAsRead(List<Map<String, dynamic>> messages) async {
    final accessToken = _accessToken;
    final selfUserId = _selfUserId;
    if (accessToken == null || selfUserId == null) {
      return;
    }

    for (final message in messages) {
      if ('${message['recipientId']}' != selfUserId) {
        continue;
      }
      if (message['readAt'] != null) {
        continue;
      }
      final messageId = message['messageId'];
      if (messageId is String) {
        await _repository.markRead(accessToken: accessToken, messageId: messageId);
      }
    }
  }

  @override
  Future<void> close() async {
    final conversationId = state.conversationId;
    if (conversationId != null) {
      _repository.leaveConversation(conversationId);
    }
    _repository.disconnectSocket();
    return super.close();
  }
}
