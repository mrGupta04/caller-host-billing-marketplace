import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../features/auth/presentation/screens/auth_gate_screen.dart';
import '../../features/auth/presentation/screens/role_select_screen.dart';
import '../../features/auth/presentation/screens/login_screen.dart';
import '../../features/discovery/presentation/screens/discovery_screen.dart';
import '../../features/discovery/presentation/screens/host_profile_screen.dart';
import '../../features/chat/presentation/screens/chat_screen.dart';
import '../../features/chat/presentation/screens/chat_inbox_screen.dart';
import '../../features/call/presentation/screens/call_session_screen.dart';
import '../../features/call/presentation/screens/host_incoming_calls_screen.dart';
import '../../features/profile/presentation/screens/host_dashboard_screen.dart';

final appRouter = GoRouter(
  routes: [
    GoRoute(
      path: '/',
      builder: (context, state) => const AuthGateScreen(),
    ),
    GoRoute(
      path: '/role',
      builder: (context, state) => const RoleSelectScreen(),
    ),
    GoRoute(
      path: '/login',
      builder: (context, state) => LoginScreen(
        selectedRole: state.uri.queryParameters['role'] ?? 'caller',
      ),
    ),
    GoRoute(
      path: '/caller/discovery',
      builder: (context, state) => const DiscoveryScreen(),
    ),
    GoRoute(
      path: '/caller/host/:hostId',
      builder: (context, state) => HostProfileScreen(
        hostId: state.pathParameters['hostId'] ?? '',
      ),
    ),
    GoRoute(
      path: '/chat/inbox',
      builder: (context, state) => const ChatInboxScreen(),
    ),
    GoRoute(
      path: '/chat/:peerId',
      builder: (context, state) => ChatScreen(
        peerId: state.pathParameters['peerId'] ?? '',
        peerName: state.uri.queryParameters['name'],
      ),
    ),
    GoRoute(
      path: '/call/session/:sessionId',
      builder: (context, state) => CallSessionScreen(
        sessionId: state.pathParameters['sessionId'] ?? '',
        peerName: state.uri.queryParameters['name'],
      ),
    ),
    GoRoute(
      path: '/host/incoming-calls',
      builder: (context, state) => HostIncomingCallsScreen(
        initialSessionId: state.uri.queryParameters['sessionId'],
      ),
    ),
    GoRoute(
      path: '/host/dashboard',
      builder: (context, state) => const HostDashboardScreen(),
    ),
  ],
);
