class CallerWalletState {
  const CallerWalletState({
    this.isLoading = false,
    this.errorMessage,
    this.creditBalance = 0,
    this.transactions = const [],
    this.hosts = const [],
  });

  final bool isLoading;
  final String? errorMessage;
  final num creditBalance;
  final List<Map<String, dynamic>> transactions;
  final List<Map<String, dynamic>> hosts;

  CallerWalletState copyWith({
    bool? isLoading,
    String? errorMessage,
    num? creditBalance,
    List<Map<String, dynamic>>? transactions,
    List<Map<String, dynamic>>? hosts,
  }) {
    return CallerWalletState(
      isLoading: isLoading ?? this.isLoading,
      errorMessage: errorMessage,
      creditBalance: creditBalance ?? this.creditBalance,
      transactions: transactions ?? this.transactions,
      hosts: hosts ?? this.hosts,
    );
  }
}
