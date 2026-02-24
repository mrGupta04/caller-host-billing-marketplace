import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'core/router/app_router.dart';
import 'features/auth/data/auth_repository.dart';
import 'features/auth/presentation/cubit/auth_cubit.dart';

class O8MApp extends StatelessWidget {
  const O8MApp({super.key});

  @override
  Widget build(BuildContext context) {
    return RepositoryProvider(
      create: (_) => AuthRepository(),
      child: Builder(
        builder: (context) {
          return BlocProvider(
            create: (_) => AuthCubit(context.read<AuthRepository>()),
            child: MaterialApp.router(
              title: 'o8m Marketplace',
              routerConfig: appRouter,
              theme: ThemeData(useMaterial3: true),
            ),
          );
        },
      ),
    );
  }
}
