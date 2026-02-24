import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import '../../../auth/presentation/cubit/auth_cubit.dart';
import '../../../auth/presentation/cubit/auth_state.dart';
import '../../data/chat_repository.dart';

class ChatInboxScreen extends StatefulWidget {
  const ChatInboxScreen({super.key});

  @override
  State<ChatInboxScreen> createState() => _ChatInboxScreenState();
}

class _ChatInboxScreenState extends State<ChatInboxScreen> {
  List<Map<String, dynamic>> _conversations = const [];
  bool _isLoading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final authState = context.read<AuthCubit>().state;
    final token = authState.session?.accessToken;
    if (token == null) {
      setState(() {
        _isLoading = false;
        _error = 'Session not available';
      });
      return;
    }

    try {
      final repo = ChatRepository();
      final conversations = await repo.fetchConversations(accessToken: token);
      setState(() {
        _conversations = conversations;
        _isLoading = false;
      });
    } catch (error) {
      setState(() {
        _error = error.toString();
        _isLoading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Chats')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!))
              : ListView.builder(
                  itemCount: _conversations.length,
                  itemBuilder: (context, index) {
                    final item = _conversations[index];
                    final peerId = '${item['peerId'] ?? ''}';
                    return ListTile(
                      title: Text(peerId),
                      subtitle: Text('${item['lastMessagePreview'] ?? ''}'),
                      trailing: Text('${item['lastMessageAt'] ?? ''}'),
                      onTap: peerId.isEmpty
                          ? null
                          : () => context.push('/chat/$peerId?name=$peerId'),
                    );
                  },
                ),
    );
  }
}
