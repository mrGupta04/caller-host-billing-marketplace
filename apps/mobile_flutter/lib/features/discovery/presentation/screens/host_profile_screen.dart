import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:dio/dio.dart';
import '../../../auth/presentation/cubit/auth_cubit.dart';
import '../../../auth/presentation/cubit/auth_state.dart';
import '../../../billing/data/billing_repository.dart';
import '../../../call/data/call_repository.dart';
import '../../data/discovery_repository.dart';
import '../../../profile/data/user_profile_repository.dart';

class HostProfileScreen extends StatefulWidget {
  const HostProfileScreen({super.key, required this.hostId});

  final String hostId;

  @override
  State<HostProfileScreen> createState() => _HostProfileScreenState();
}

class _HostProfileScreenState extends State<HostProfileScreen> {
  final BillingRepository _billingRepository = BillingRepository();
  final CallRepository _callRepository = CallRepository();
  Map<String, dynamic>? _host;
  num _creditBalance = 0;
  String? _error;
  bool _isLoading = true;
  bool _interactionInProgress = false;

  bool get _isBusyOrOffline {
    final status = _host?['availability'] as String? ?? 'offline';
    return status == 'busy' || status == 'offline';
  }

  Future<void> _attemptInteraction(String interactionType) async {
    if (_interactionInProgress) {
      return;
    }

    final authState = context.read<AuthCubit>().state;
    final token = authState.session?.accessToken;
    if (token == null || _host == null) {
      return;
    }

    final hostId = _host?['hostId'] as String?;
    if (hostId == null) {
      return;
    }

    setState(() {
      _interactionInProgress = true;
    });

    try {
      final result = await _billingRepository.checkEligibility(
        accessToken: token,
        hostId: hostId,
        interactionType: interactionType,
      );
      final eligible = result['eligible'] == true;
      final latestBalance = (result['creditBalance'] as num?) ?? _creditBalance;
      setState(() {
        _creditBalance = latestBalance;
      });

      if (!eligible) {
        final shortfall = (result['shortfall'] as num?) ?? 0;
        if (!mounted) {
          return;
        }
        await showDialog<void>(
          context: context,
          builder: (dialogContext) {
            return AlertDialog(
              title: const Text('Insufficient balance'),
              content: Text(
                'You need at least ${result['requiredAmount']} credits for this interaction. Shortfall: $shortfall.',
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.of(dialogContext).pop(),
                  child: const Text('Cancel'),
                ),
                ElevatedButton(
                  onPressed: () async {
                    await _billingRepository.purchasePackage(
                      accessToken: token,
                      packageId: 'pkg_100',
                    );
                    if (!mounted) {
                      return;
                    }
                    Navigator.of(dialogContext).pop();
                    await _load();
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Top-up successful. You can retry now.')),
                    );
                  },
                  child: const Text('Top-up'),
                ),
              ],
            );
          },
        );
        return;
      }

      if (!mounted) {
        return;
      }
      if (interactionType == 'text') {
        final hostName = Uri.encodeComponent('${_host?['name'] ?? 'Host'}');
        context.push('/chat/$hostId?name=$hostName');
        return;
      }
      final session = await _callRepository.initiateCall(
        accessToken: token,
        hostId: hostId,
        callType: interactionType,
        idempotencyKey: '${DateTime.now().microsecondsSinceEpoch}_${interactionType}_$hostId',
      );
      final sessionId = '${session['sessionId']}';
      final hostName = Uri.encodeComponent('${_host?['name'] ?? 'Host'}');
      context.push('/call/session/$sessionId?name=$hostName');
    } catch (error) {
      if (error is DioException) {
        final statusCode = error.response?.statusCode;
        final data = error.response?.data;
        final backendError = data is Map<String, dynamic> ? '${data['error'] ?? ''}' : '';
        final retryAfter = data is Map<String, dynamic> ? data['retryAfterSeconds'] : null;

        if (statusCode == 429) {
          final waitHint = retryAfter == null ? '' : ' Retry after ${retryAfter}s.';
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(content: Text('Call attempt throttled.$waitHint')),
            );
          }
          return;
        }
        if (statusCode == 403) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text(
                  backendError.isNotEmpty
                      ? backendError
                      : 'Interaction blocked by user privacy settings.',
                ),
              ),
            );
          }
          return;
        }
      }

      final message = error.toString();
      if (message.contains('Single active call limit reached')) {
        try {
          final sessions = await _callRepository.getActiveMine(accessToken: token);
          if (!mounted) {
            return;
          }
          if (sessions.isNotEmpty) {
            final existing = sessions.first;
            final sessionId = '${existing['sessionId']}';
            final existingHostId = '${existing['hostId'] ?? ''}';
            final targetName = existingHostId == hostId
                ? Uri.encodeComponent('${_host?['name'] ?? 'Host'}')
                : Uri.encodeComponent('Active Call');
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('You already have an active call. Rejoining session.')),
            );
            context.push('/call/session/$sessionId?name=$targetName');
            return;
          }
        } catch (_) {
          // Fall back to standard error toast below.
        }
      }

      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(message)),
      );
    } finally {
      if (mounted) {
        setState(() {
          _interactionInProgress = false;
        });
      }
    }
  }

  bool get _isInCall => (_host?['availability'] as String? ?? '') == 'in-call';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final authState = context.read<AuthCubit>().state;
    final token = authState.session?.accessToken;
    if (authState.status != AuthStatus.authenticated || token == null) {
      setState(() {
        _isLoading = false;
        _error = 'Session not available';
      });
      return;
    }

    try {
      final discoveryRepo = DiscoveryRepository();
      final userRepo = UserProfileRepository();
      final responses = await Future.wait([
        discoveryRepo.getHostById(accessToken: token, hostId: widget.hostId),
        userRepo.getCallerBalance(accessToken: token),
      ]);
      setState(() {
        _host = responses[0] as Map<String, dynamic>;
        _creditBalance = ((responses[1] as Map<String, dynamic>)['creditBalance'] as num?) ?? 0;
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
    final rates = (_host?['rates'] as Map<String, dynamic>?) ?? const {};
    final availability = (_host?['availability'] as String?) ?? 'offline';

    return Scaffold(
      appBar: AppBar(title: const Text('Host Profile')),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: _isLoading
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? Center(child: Text(_error!))
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Credit Balance: $_creditBalance'),
                      const SizedBox(height: 16),
                      Text('Name: ${_host?['name'] ?? ''}'),
                      Text('Status: $availability'),
                      const SizedBox(height: 8),
                      Text('Bio: ${_host?['bio'] ?? '-'}'),
                      const SizedBox(height: 12),
                      Text('Audio/min: ${rates['audioPerMinute'] ?? '-'}'),
                      Text('Video/min: ${rates['videoPerMinute'] ?? '-'}'),
                      Text('Text/msg: ${rates['textPerMessage'] ?? '-'}'),
                      const SizedBox(height: 16),
                      ElevatedButton(
                        onPressed: (_isBusyOrOffline || _interactionInProgress)
                            ? null
                            : () => _attemptInteraction('text'),
                        child: Text(_interactionInProgress ? 'Please wait...' : 'Message'),
                      ),
                      ElevatedButton(
                        onPressed: (_isBusyOrOffline || _isInCall || _interactionInProgress)
                            ? null
                            : () => _attemptInteraction('audio'),
                        child: const Text('Audio Call'),
                      ),
                      ElevatedButton(
                        onPressed: (_isBusyOrOffline || _isInCall || _interactionInProgress)
                            ? null
                            : () => _attemptInteraction('video'),
                        child: const Text('Video Call'),
                      ),
                      if (_isBusyOrOffline)
                        const Padding(
                          padding: EdgeInsets.only(top: 8),
                          child: Text('Host is Busy/Offline and cannot be contacted.'),
                        ),
                      if (_isInCall)
                        const Padding(
                          padding: EdgeInsets.only(top: 8),
                          child: Text('Host is currently in-call. New calls are blocked.'),
                        ),
                    ],
                  ),
      ),
    );
  }
}
