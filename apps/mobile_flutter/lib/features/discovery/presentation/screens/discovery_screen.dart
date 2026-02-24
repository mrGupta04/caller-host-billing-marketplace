import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import '../../../auth/presentation/cubit/auth_cubit.dart';
import '../../../auth/presentation/cubit/auth_state.dart';
import '../../../billing/data/billing_repository.dart';
import '../../data/discovery_repository.dart';
import '../../../profile/data/user_profile_repository.dart';
import '../cubit/caller_wallet_cubit.dart';
import '../cubit/caller_wallet_state.dart';

class DiscoveryScreen extends StatelessWidget {
  const DiscoveryScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return BlocProvider(
      create: (_) => CallerWalletCubit(
        UserProfileRepository(),
        DiscoveryRepository(),
        BillingRepository(),
      ),
      child: const _DiscoveryView(),
    );
  }
}

class _DiscoveryView extends StatefulWidget {
  const _DiscoveryView();

  @override
  State<_DiscoveryView> createState() => _DiscoveryViewState();
}

class _DiscoveryViewState extends State<_DiscoveryView> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final authState = context.read<AuthCubit>().state;
      if (authState.status == AuthStatus.authenticated && authState.session != null) {
        context.read<CallerWalletCubit>().load(accessToken: authState.session!.accessToken);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final authState = context.watch<AuthCubit>().state;
    final token = authState.session?.accessToken;

    return Scaffold(
      appBar: AppBar(title: const Text('Host Discovery')),
      body: BlocConsumer<CallerWalletCubit, CallerWalletState>(
        listener: (context, state) {
          if (state.errorMessage != null) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(content: Text(state.errorMessage!)),
            );
          }
        },
        builder: (context, state) {
          return Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Caller: ${authState.session?.displayName ?? ''}'),
                const SizedBox(height: 8),
                Text('Credit Balance: ${state.creditBalance}'),
                const SizedBox(height: 8),
                ElevatedButton(
                  onPressed: token == null
                      ? null
                      : () => context.read<CallerWalletCubit>().topup(
                            accessToken: token,
                            packageId: 'pkg_100',
                          ),
                  child: const Text('Purchase Package (pkg_100)'),
                ),
                const SizedBox(height: 16),
                const Text('Available Hosts'),
                const SizedBox(height: 8),
                Expanded(
                  child: ListView.builder(
                    itemCount: state.hosts.length,
                    itemBuilder: (context, index) {
                      final host = state.hosts[index];
                      final status = (host['availability'] as String?) ?? 'offline';
                      final isBusyOrOffline = status == 'busy' || status == 'offline';
                      final isInCall = status == 'in-call';
                      return Card(
                        color: isBusyOrOffline ? Colors.grey.shade200 : null,
                        child: ListTile(
                          title: Text('${host['name'] ?? 'Host'}'),
                          subtitle: Text(
                            'Status: $status • Audio ${host['rates']?['audioPerMinute'] ?? '-'} • Video ${host['rates']?['videoPerMinute'] ?? '-'} • Text ${host['rates']?['textPerMessage'] ?? '-'}\n${host['bioSnippet'] ?? ''}',
                          ),
                          isThreeLine: true,
                          trailing: isInCall
                              ? const Icon(Icons.phone_disabled)
                              : isBusyOrOffline
                                  ? const Icon(Icons.do_not_disturb)
                                  : const Icon(Icons.chevron_right),
                          onTap: () => context.push('/caller/host/${host['hostId']}'),
                        ),
                      );
                    },
                  ),
                ),
                if (state.isLoading) const Center(child: CircularProgressIndicator()),
              ],
            ),
          );
        },
      ),
    );
  }
}
