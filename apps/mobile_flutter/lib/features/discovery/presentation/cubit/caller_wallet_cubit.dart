import 'package:flutter_bloc/flutter_bloc.dart';
import '../../../billing/data/billing_repository.dart';
import '../../data/discovery_repository.dart';
import '../../../profile/data/user_profile_repository.dart';
import 'caller_wallet_state.dart';

class CallerWalletCubit extends Cubit<CallerWalletState> {
  CallerWalletCubit(this._repository, this._discoveryRepository, this._billingRepository)
      : super(const CallerWalletState());

  final UserProfileRepository _repository;
  final DiscoveryRepository _discoveryRepository;
  final BillingRepository _billingRepository;

  Future<void> load({required String accessToken}) async {
    emit(state.copyWith(isLoading: true, errorMessage: null));
    try {
      final responses = await Future.wait([
        _repository.getCallerBalance(accessToken: accessToken),
        _repository.getCallerTransactions(accessToken: accessToken),
        _discoveryRepository.getHosts(accessToken: accessToken),
      ]);
      final balanceResponse = responses[0] as Map<String, dynamic>;
      final txResponse = responses[1] as Map<String, dynamic>;
      final hosts = responses[2] as List<Map<String, dynamic>>;
      final txs = (txResponse['transactions'] as List<dynamic>? ?? [])
          .map((item) => Map<String, dynamic>.from(item as Map))
          .toList();
      emit(
        state.copyWith(
          isLoading: false,
          creditBalance: balanceResponse['creditBalance'] as num? ?? 0,
          transactions: txs,
          hosts: hosts,
        ),
      );
    } catch (error) {
      emit(state.copyWith(isLoading: false, errorMessage: error.toString()));
    }
  }

  Future<void> topup({required String accessToken, required String packageId}) async {
    emit(state.copyWith(isLoading: true, errorMessage: null));
    try {
      await _billingRepository.purchasePackage(
        accessToken: accessToken,
        packageId: packageId,
      );
      await load(accessToken: accessToken);
    } catch (error) {
      emit(state.copyWith(isLoading: false, errorMessage: error.toString()));
    }
  }

  Future<Map<String, dynamic>> getHostById({
    required String accessToken,
    required String hostId,
  }) {
    return _discoveryRepository.getHostById(accessToken: accessToken, hostId: hostId);
  }
}
