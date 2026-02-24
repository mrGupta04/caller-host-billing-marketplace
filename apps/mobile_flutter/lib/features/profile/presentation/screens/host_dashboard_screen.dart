import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import '../../../auth/presentation/cubit/auth_cubit.dart';
import '../../../auth/presentation/cubit/auth_state.dart';
import '../../data/user_profile_repository.dart';
import '../cubit/host_dashboard_cubit.dart';
import '../cubit/host_dashboard_state.dart';

class HostDashboardScreen extends StatelessWidget {
  const HostDashboardScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return BlocProvider(
      create: (_) => HostDashboardCubit(UserProfileRepository()),
      child: const _HostDashboardView(),
    );
  }
}

class _HostDashboardView extends StatefulWidget {
  const _HostDashboardView();

  @override
  State<_HostDashboardView> createState() => _HostDashboardViewState();
}

class _HostDashboardViewState extends State<_HostDashboardView> {
  final _audioController = TextEditingController(text: '2');
  final _videoController = TextEditingController(text: '3');
  final _textController = TextEditingController(text: '1');
  String _availability = 'offline';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final authState = context.read<AuthCubit>().state;
      if (authState.status == AuthStatus.authenticated && authState.session != null) {
        context.read<HostDashboardCubit>().load(accessToken: authState.session!.accessToken);
      }
    });
  }

  @override
  void dispose() {
    _audioController.dispose();
    _videoController.dispose();
    _textController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final authState = context.watch<AuthCubit>().state;
    final token = authState.session?.accessToken;

    return Scaffold(
      appBar: AppBar(title: const Text('Host Dashboard')),
      body: BlocConsumer<HostDashboardCubit, HostDashboardState>(
        listener: (context, state) {
          if (state.errorMessage != null) {
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(content: Text(state.errorMessage!)),
            );
          }
        },
        builder: (context, state) {
          final profile = state.profile;
          final rates = (profile?['rates'] as Map<String, dynamic>?) ?? const {};
          _availability = (profile?['availability'] as String?) ?? _availability;

          return Padding(
            padding: const EdgeInsets.all(16),
            child: ListView(
              children: [
                Text('Welcome ${profile?['displayName'] ?? authState.session?.displayName ?? 'Host'}'),
                const SizedBox(height: 8),
                Text('Earnings Balance: ${state.earningsBalance}'),
                const SizedBox(height: 16),
                DropdownButtonFormField<String>(
                  value: _availability,
                  items: const [
                    DropdownMenuItem(value: 'online', child: Text('Online')),
                    DropdownMenuItem(value: 'busy', child: Text('Busy')),
                    DropdownMenuItem(value: 'offline', child: Text('Offline')),
                    DropdownMenuItem(value: 'in-call', child: Text('In-Call')),
                  ],
                  onChanged: (value) async {
                    if (value == null || token == null) {
                      return;
                    }
                    setState(() => _availability = value);
                    await context.read<HostDashboardCubit>().updateAvailability(
                          accessToken: token,
                          availability: value,
                        );
                  },
                  decoration: const InputDecoration(labelText: 'Availability'),
                ),
                const SizedBox(height: 12),
                TextFormField(
                  controller: _audioController,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(
                    labelText: 'Audio / minute',
                    hintText: '${rates['audioPerMinute'] ?? ''}',
                  ),
                ),
                TextFormField(
                  controller: _videoController,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(
                    labelText: 'Video / minute',
                    hintText: '${rates['videoPerMinute'] ?? ''}',
                  ),
                ),
                TextFormField(
                  controller: _textController,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(
                    labelText: 'Text / message',
                    hintText: '${rates['textPerMessage'] ?? ''}',
                  ),
                ),
                const SizedBox(height: 12),
                ElevatedButton(
                  onPressed: () => context.push('/chat/inbox'),
                  child: const Text('Open Chats'),
                ),
                const SizedBox(height: 12),
                ElevatedButton(
                  onPressed: () => context.push('/host/incoming-calls'),
                  child: const Text('Incoming Calls'),
                ),
                const SizedBox(height: 12),
                ElevatedButton(
                  onPressed: token == null
                      ? null
                      : () async {
                          final audio = double.tryParse(_audioController.text);
                          final video = double.tryParse(_videoController.text);
                          final text = double.tryParse(_textController.text);
                          if (audio == null || video == null || text == null) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(content: Text('Enter valid numeric rates')),
                            );
                            return;
                          }
                          await context.read<HostDashboardCubit>().updateRates(
                                accessToken: token,
                                audioPerMinute: audio,
                                videoPerMinute: video,
                                textPerMessage: text,
                              );
                        },
                  child: const Text('Save Rates'),
                ),
                if (state.isLoading) ...[
                  const SizedBox(height: 16),
                  const Center(child: CircularProgressIndicator()),
                ],
              ],
            ),
          );
        },
      ),
    );
  }
}
