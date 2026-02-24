import 'package:flutter_bloc/flutter_bloc.dart';
import '../../data/user_profile_repository.dart';
import 'host_dashboard_state.dart';

class HostDashboardCubit extends Cubit<HostDashboardState> {
  HostDashboardCubit(this._repository) : super(const HostDashboardState());

  final UserProfileRepository _repository;

  Future<void> load({required String accessToken}) async {
    emit(state.copyWith(isLoading: true, errorMessage: null));
    try {
      final profileResponse = await _repository.getMyProfile(accessToken: accessToken);
      final earningsResponse = await _repository.getHostEarnings(accessToken: accessToken);
      emit(
        state.copyWith(
          isLoading: false,
          profile: profileResponse['profile'] as Map<String, dynamic>?,
          earningsBalance: earningsResponse['earningsBalance'] as num? ?? 0,
        ),
      );
    } catch (error) {
      emit(state.copyWith(isLoading: false, errorMessage: error.toString()));
    }
  }

  Future<void> updateAvailability({
    required String accessToken,
    required String availability,
  }) async {
    emit(state.copyWith(isLoading: true, errorMessage: null));
    try {
      await _repository.updateHostAvailability(
        accessToken: accessToken,
        availability: availability,
      );
      await load(accessToken: accessToken);
    } catch (error) {
      emit(state.copyWith(isLoading: false, errorMessage: error.toString()));
    }
  }

  Future<void> updateRates({
    required String accessToken,
    required double audioPerMinute,
    required double videoPerMinute,
    required double textPerMessage,
  }) async {
    emit(state.copyWith(isLoading: true, errorMessage: null));
    try {
      await _repository.updateHostRates(
        accessToken: accessToken,
        audioPerMinute: audioPerMinute,
        videoPerMinute: videoPerMinute,
        textPerMessage: textPerMessage,
      );
      await load(accessToken: accessToken);
    } catch (error) {
      emit(state.copyWith(isLoading: false, errorMessage: error.toString()));
    }
  }
}
