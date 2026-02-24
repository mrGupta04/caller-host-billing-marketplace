import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import '../../../call/data/call_repository.dart';
import '../../domain/models/auth_session.dart';
import '../cubit/auth_cubit.dart';
import '../cubit/auth_state.dart';

class AuthGateScreen extends StatefulWidget {
  const AuthGateScreen({super.key});

  @override
  State<AuthGateScreen> createState() => _AuthGateScreenState();
}

class _AuthGateScreenState extends State<AuthGateScreen> {
  final CallRepository _callRepository = CallRepository();
  bool _navigating = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<AuthCubit>().bootstrap();
    });
  }

  Future<void> _routeAuthenticated(AuthSession session) async {
    if (_navigating || !mounted) {
      return;
    }
    _navigating = true;
    try {
      final sessions = await _callRepository.getActiveMine(accessToken: session.accessToken);
      if (!mounted) {
        return;
      }
      if (sessions.isNotEmpty) {
        final active = sessions.first;
        final sessionId = '${active['sessionId'] ?? ''}';
        if (sessionId.isNotEmpty) {
          final peerLabel = session.role == 'host' ? 'Caller' : 'Host';
          context.go('/call/session/$sessionId?name=$peerLabel');
          return;
        }
      }

      if (session.role == 'host') {
        context.go('/host/dashboard');
        return;
      }
      context.go('/caller/discovery');
    } catch (_) {
      if (!mounted) {
        return;
      }
      if (session.role == 'host') {
        context.go('/host/dashboard');
        return;
      }
      context.go('/caller/discovery');
    } finally {
      _navigating = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return BlocListener<AuthCubit, AuthState>(
      listener: (context, state) {
        if (state.status == AuthStatus.authenticated && state.session != null) {
          _routeAuthenticated(state.session!);
          return;
        }
        if (state.status == AuthStatus.unauthenticated) {
          context.go('/role');
        }
      },
      child: const Scaffold(
        body: Center(
          child: CircularProgressIndicator(),
        ),
      ),
    );
  }
}
