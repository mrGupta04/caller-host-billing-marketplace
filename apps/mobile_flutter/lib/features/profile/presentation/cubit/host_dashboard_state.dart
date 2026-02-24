class HostDashboardState {
  const HostDashboardState({
    this.isLoading = false,
    this.errorMessage,
    this.profile,
    this.earningsBalance = 0,
  });

  final bool isLoading;
  final String? errorMessage;
  final Map<String, dynamic>? profile;
  final num earningsBalance;

  HostDashboardState copyWith({
    bool? isLoading,
    String? errorMessage,
    Map<String, dynamic>? profile,
    num? earningsBalance,
  }) {
    return HostDashboardState(
      isLoading: isLoading ?? this.isLoading,
      errorMessage: errorMessage,
      profile: profile ?? this.profile,
      earningsBalance: earningsBalance ?? this.earningsBalance,
    );
  }
}
