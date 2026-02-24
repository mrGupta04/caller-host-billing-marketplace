import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

class RoleSelectScreen extends StatelessWidget {
  const RoleSelectScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Select Role')),
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ElevatedButton(
              onPressed: () => context.push('/login?role=caller'),
              child: const Text('I am a Caller'),
            ),
            const SizedBox(height: 12),
            ElevatedButton(
              onPressed: () => context.push('/login?role=host'),
              child: const Text('I am a Host'),
            ),
          ],
        ),
      ),
    );
  }
}
