class AuthSession {
  const AuthSession({
    required this.userId,
    required this.email,
    required this.role,
    required this.displayName,
    required this.accessToken,
    required this.refreshToken,
  });

  final String userId;
  final String email;
  final String role;
  final String displayName;
  final String accessToken;
  final String refreshToken;
}
