import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../../../../core/security/screen_security_service.dart';
import '../../../auth/presentation/cubit/auth_cubit.dart';
import '../../../auth/presentation/cubit/auth_state.dart';
import '../../data/chat_repository.dart';
import '../cubit/chat_cubit.dart';
import '../cubit/chat_state.dart';

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.peerId, this.peerName});

  final String peerId;
  final String? peerName;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _controller = TextEditingController();
  final _scrollController = ScrollController();
  final ScreenSecurityService _screenSecurityService = ScreenSecurityService();
  String? _accessToken;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final token = context.read<AuthCubit>().state.session?.accessToken;
      _accessToken = token;
      if (token == null) {
        return;
      }
      await _screenSecurityService.enableSecureScreen(
        accessToken: token,
        screenName: 'chat_screen',
      );
    });
  }

  @override
  void dispose() {
    final token = _accessToken;
    if (token != null) {
      _screenSecurityService.disableSecureScreen(
        accessToken: token,
        screenName: 'chat_screen',
      );
    }
    _controller.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scrollController.hasClients) {
        return;
      }
      _scrollController.animateTo(
        _scrollController.position.maxScrollExtent,
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final authState = context.watch<AuthCubit>().state;
    final session = authState.session;
    if (session == null) {
      return const Scaffold(body: Center(child: Text('Missing session')));
    }

    return BlocProvider(
      create: (_) => ChatCubit(ChatRepository())
        ..initialize(
          accessToken: session.accessToken,
          selfUserId: session.userId,
          peerId: widget.peerId,
        ),
      child: BlocConsumer<ChatCubit, ChatState>(
        listener: (context, state) {
          if (state.errorMessage != null) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(content: Text(state.errorMessage!)),
            );
          }
          _scrollToBottom();
        },
        builder: (context, state) {
          return Scaffold(
            appBar: AppBar(
              title: Text(widget.peerName?.isNotEmpty == true ? widget.peerName! : 'Chat'),
            ),
            body: Column(
              children: [
                Expanded(
                  child: state.isLoading
                      ? const Center(child: CircularProgressIndicator())
                      : ListView.builder(
                          controller: _scrollController,
                          itemCount: state.messages.length,
                          itemBuilder: (context, index) {
                            final message = state.messages[index];
                            final isMine = '${message['senderId']}' == session.userId;
                            return Align(
                              alignment: isMine ? Alignment.centerRight : Alignment.centerLeft,
                              child: Container(
                                margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                                padding: const EdgeInsets.all(10),
                                constraints: const BoxConstraints(maxWidth: 280),
                                decoration: BoxDecoration(
                                  color: isMine ? Colors.blue.shade100 : Colors.grey.shade200,
                                  borderRadius: BorderRadius.circular(10),
                                ),
                                child: Column(
                                  crossAxisAlignment:
                                      isMine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
                                  children: [
                                    Text('${message['content'] ?? ''}'),
                                    const SizedBox(height: 4),
                                    Text(
                                      'Status: ${message['status'] ?? 'sent'}',
                                      style: const TextStyle(fontSize: 11),
                                    ),
                                  ],
                                ),
                              ),
                            );
                          },
                        ),
                ),
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _controller,
                          decoration: const InputDecoration(
                            hintText: 'Type message',
                            border: OutlineInputBorder(),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      IconButton(
                        onPressed: () async {
                          final text = _controller.text;
                          _controller.clear();
                          await context.read<ChatCubit>().sendMessage(text);
                        },
                        icon: const Icon(Icons.send),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}
