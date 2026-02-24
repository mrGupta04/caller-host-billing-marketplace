import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import '../../../auth/presentation/cubit/auth_cubit.dart';
import '../../../auth/presentation/cubit/auth_state.dart';
import '../../data/call_repository.dart';

class HostIncomingCallsScreen extends StatefulWidget {
  const HostIncomingCallsScreen({super.key, this.initialSessionId});

  final String? initialSessionId;

  @override
  State<HostIncomingCallsScreen> createState() => _HostIncomingCallsScreenState();
}

class _HostIncomingCallsScreenState extends State<HostIncomingCallsScreen> {
  final CallRepository _callRepository = CallRepository();
  Timer? _timer;
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _sessions = const [];
  bool _handledInitialSession = false;
  String? _expiredSessionMessage;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _load();
      _timer = Timer.periodic(const Duration(seconds: 3), (_) => _load());
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final authState = context.read<AuthCubit>().state;
    final token = authState.session?.accessToken;
    if (token == null) {
      setState(() {
        _loading = false;
        _error = 'Session not available';
      });
      return;
    }

    try {
      final sessions = await _callRepository.getActiveMine(accessToken: token);
      if (!mounted) {
        return;
      }
      setState(() {
        _sessions = sessions.where((s) => '${s['hostId']}' == authState.session?.userId).toList();
        _loading = false;
        _error = null;
      });

      if (!_handledInitialSession && (widget.initialSessionId ?? '').isNotEmpty) {
        _handledInitialSession = true;
        final targetId = widget.initialSessionId!;
        final matched = _sessions.where((session) => '${session['sessionId']}' == targetId).toList();
        if (matched.isNotEmpty && mounted) {
          context.push('/call/session/$targetId?name=Caller');
          return;
        }
        if (mounted) {
          setState(() {
            _expiredSessionMessage =
                'This call notification has expired or the session was already closed.';
          });
        }
      }
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _error = error.toString();
        _loading = false;
      });
    }
  }

  Future<void> _accept(String sessionId) async {
    final token = context.read<AuthCubit>().state.session?.accessToken;
    if (token == null) {
      return;
    }
    await _callRepository.acceptCall(accessToken: token, sessionId: sessionId);
    if (!mounted) {
      return;
    }
    context.push('/call/session/$sessionId?name=Caller');
  }

  Future<void> _decline(String sessionId) async {
    final token = context.read<AuthCubit>().state.session?.accessToken;
    if (token == null) {
      return;
    }
    await _callRepository.declineCall(accessToken: token, sessionId: sessionId);
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Incoming Calls')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!))
              : ListView.builder(
              : _sessions.isEmpty
                  ? Center(
                      child: Text(
                        _expiredSessionMessage ?? 'No incoming calls right now.',
                      ),
                    )
                  : ListView.builder(
                      itemCount: _sessions.length,
                      itemBuilder: (context, index) {
                        final session = _sessions[index];
                        final state = '${session['state']}';
                        final sessionId = '${session['sessionId']}';
                        return Card(
                          child: ListTile(
                            title: Text('Incoming ${session['callType']} call'),
                            subtitle: Text(
                              'Caller: ${session['callerId']}\nSession: $sessionId\nState: $state • Rate/min: ${session['ratePerMinute']}',
                            ),
                            isThreeLine: true,
                            trailing: state == 'ringing'
                                ? Wrap(
                                    spacing: 8,
                                    children: [
                                      ElevatedButton(
                                        onPressed: () => _accept(sessionId),
                                        child: const Text('Accept'),
                                      ),
                                      OutlinedButton(
                                        onPressed: () => _decline(sessionId),
                                        child: const Text('Decline'),
                                      ),
                                    ],
                                  )
                                : ElevatedButton(
                                    onPressed: () => context.push('/call/session/$sessionId?name=Caller'),
                                    child: const Text('Open'),
                                  ),
                          ),
                        );
                      },
                    ),
    );
  }
}
