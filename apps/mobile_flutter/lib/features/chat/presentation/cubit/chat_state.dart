class ChatState {
  const ChatState({
    this.isLoading = false,
    this.errorMessage,
    this.conversationId,
    this.messages = const [],
  });

  final bool isLoading;
  final String? errorMessage;
  final String? conversationId;
  final List<Map<String, dynamic>> messages;

  ChatState copyWith({
    bool? isLoading,
    String? errorMessage,
    String? conversationId,
    List<Map<String, dynamic>>? messages,
  }) {
    return ChatState(
      isLoading: isLoading ?? this.isLoading,
      errorMessage: errorMessage,
      conversationId: conversationId ?? this.conversationId,
      messages: messages ?? this.messages,
    );
  }
}
