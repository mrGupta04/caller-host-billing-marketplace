import 'package:flutter/material.dart';
import 'app.dart';
import 'core/notifications/push_lifecycle_service.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await PushLifecycleService.initialize();
  runApp(const O8MApp());
}
