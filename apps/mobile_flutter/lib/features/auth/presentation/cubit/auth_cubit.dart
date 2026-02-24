import 'package:flutter_bloc/flutter_bloc.dart';
import '../../data/auth_repository.dart';
import 'auth_state.dart';

class AuthCubit extends Cubit<AuthState> {
  AuthCubit(this._repository) : super(const AuthState.initial()) {
    _repository.pushTokenRefreshStream.listen((token) async {
      final session = state.session;
      if (session == null || token.isEmpty) {
        return;
      }
      final deviceId = await _repository.getStoredDeviceId();
      if (deviceId == null || deviceId.isEmpty) {
        return;
      }
      await _repository.syncPushToken(
        session: session,
        deviceId: deviceId,
        pushToken: token,
      );
    });
  }

  final AuthRepository _repository;

  Future<void> bootstrap() async {
    emit(state.copyWith(status: AuthStatus.loading));
    try {
      final session = await _repository.restoreSession();
      if (session == null) {
        emit(state.copyWith(status: AuthStatus.unauthenticated, session: null));
        return;
      }
      final refreshedSession = await _repository.refreshTokensIfNeeded();
      final activeSession = refreshedSession ?? session;
      emit(state.copyWith(status: AuthStatus.authenticated, session: activeSession));

      final deviceId = await _repository.getStoredDeviceId();
      final token = await _repository.getCurrentPushToken();
      if (deviceId != null && token != null && token.isNotEmpty) {
        await _repository.syncPushToken(
          session: activeSession,
          deviceId: deviceId,
          pushToken: token,
        );
      }
    } catch (_) {
      emit(state.copyWith(status: AuthStatus.unauthenticated, session: null));
    }
  }

  Future<void> login({
    required String email,
    required String password,
    required String deviceId,
    String? pushToken,
  }) async {
    emit(state.copyWith(status: AuthStatus.loading, errorMessage: null));
    try {
      final session = await _repository.login(
        email: email,
        password: password,
        deviceId: deviceId,
        pushToken: pushToken,
      );
      emit(state.copyWith(status: AuthStatus.authenticated, session: session));

      final currentToken = pushToken ?? await _repository.getCurrentPushToken();
      if (currentToken != null && currentToken.isNotEmpty) {
        await _repository.syncPushToken(
          session: session,
          deviceId: deviceId,
          pushToken: currentToken,
        );
      }
    } catch (error) {
      emit(state.copyWith(status: AuthStatus.failure, errorMessage: error.toString()));
    }
  }

  Future<void> register({
    required String email,
    required String password,
    required String role,
    required String displayName,
    required String deviceId,
    String? pushToken,
  }) async {
    emit(state.copyWith(status: AuthStatus.loading, errorMessage: null));
    try {
      final session = await _repository.register(
        email: email,
        password: password,
        role: role,
        displayName: displayName,
        deviceId: deviceId,
        pushToken: pushToken,
      );
      emit(state.copyWith(status: AuthStatus.authenticated, session: session));

      final currentToken = pushToken ?? await _repository.getCurrentPushToken();
      if (currentToken != null && currentToken.isNotEmpty) {
        await _repository.syncPushToken(
          session: session,
          deviceId: deviceId,
          pushToken: currentToken,
        );
      }
    } catch (error) {
      emit(state.copyWith(status: AuthStatus.failure, errorMessage: error.toString()));
    }
  }

  Future<void> logout() async {
    await _repository.logout();
    emit(state.copyWith(status: AuthStatus.unauthenticated, session: null));
  }
}
