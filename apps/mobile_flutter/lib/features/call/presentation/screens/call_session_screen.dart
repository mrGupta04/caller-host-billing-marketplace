import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:permission_handler/permission_handler.dart';
import '../../../../core/config/app_config.dart';
import '../../../../core/security/screen_security_service.dart';
import '../../../auth/presentation/cubit/auth_cubit.dart';
import '../../../auth/presentation/cubit/auth_state.dart';
import '../../data/agora_call_service.dart';
import '../../data/call_repository.dart';
import '../../data/native_call_lifecycle_service.dart';
import '../../../profile/data/user_profile_repository.dart';

class CallSessionScreen extends StatefulWidget {
  const CallSessionScreen({
    super.key,
    required this.sessionId,
    this.peerName,
  });

  final String sessionId;
  final String? peerName;

  @override
  State<CallSessionScreen> createState() => _CallSessionScreenState();
}

class _CallSessionScreenState extends State<CallSessionScreen> {
  final CallRepository _callRepository = CallRepository();
  final UserProfileRepository _userProfileRepository = UserProfileRepository();
  final ScreenSecurityService _screenSecurityService = ScreenSecurityService();
  final AgoraCallService _agoraCallService = AgoraCallService();
  Timer? _pollTimer;
  Map<String, dynamic>? _session;
  String? _error;
  bool _loading = true;
  bool _mute = false;
  bool _speaker = true;
  bool _cameraEnabled = true;
  bool _frontCamera = true;
  bool _lowBalanceWarned = false;
  num? _callerBalance;
  Map<String, dynamic>? _settledSummary;
  String? _accessToken;
  bool _agoraJoined = false;
  int? _agoraRemoteUid;
  bool _agoraInitInProgress = false;
  bool _agoraWarningShown = false;
  bool _permissionsDeniedShown = false;
  bool _androidForegroundRunning = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final token = context.read<AuthCubit>().state.session?.accessToken;
      _accessToken = token;
      if (token != null) {
        _screenSecurityService.enableSecureScreen(
          accessToken: token,
          screenName: 'call_session_screen',
        );
      }
      _refresh();
      _pollTimer = Timer.periodic(const Duration(seconds: 2), (_) => _refresh());
    });
  }

  @override
  void dispose() {
    final token = _accessToken;
    if (token != null) {
      _screenSecurityService.disableSecureScreen(
        accessToken: token,
        screenName: 'call_session_screen',
      );
    }
    if (_androidForegroundRunning) {
      NativeCallLifecycleService.stopAndroidForegroundCall();
      _androidForegroundRunning = false;
    }
    _pollTimer?.cancel();
    _agoraCallService.leaveAndDispose();
    super.dispose();
  }

  Future<bool> _ensurePermissions({required bool videoWanted}) async {
    final microphone = await Permission.microphone.request();
    if (!microphone.isGranted) {
      return false;
    }
    if (!videoWanted) {
      return true;
    }
    final camera = await Permission.camera.request();
    return camera.isGranted;
  }

  Future<void> _syncAgoraWithSession({
    required Map<String, dynamic> session,
    required String accessToken,
  }) async {
    final state = '${session['state']}';
    final mediaMode = '${session['mediaMode'] ?? session['callType'] ?? 'audio'}';
    final videoWanted = mediaMode == 'video';

    if (state == 'ended' || state == 'expired') {
      if (_androidForegroundRunning) {
        await NativeCallLifecycleService.stopAndroidForegroundCall();
        _androidForegroundRunning = false;
      }
      await _agoraCallService.leaveAndDispose();
      if (mounted) {
        setState(() {
          _agoraJoined = false;
          _agoraRemoteUid = null;
        });
      }
      return;
    }

    if (!['ringing', 'active'].contains(state)) {
      if (_androidForegroundRunning) {
        await NativeCallLifecycleService.stopAndroidForegroundCall();
        _androidForegroundRunning = false;
      }
      return;
    }

    if (state == 'active' && !_androidForegroundRunning) {
      final peerLabel = widget.peerName?.trim().isNotEmpty == true ? widget.peerName!.trim() : 'Live session';
      await NativeCallLifecycleService.startAndroidForegroundCall(
        sessionId: widget.sessionId,
        callType: videoWanted ? 'video' : 'audio',
        peerLabel: peerLabel,
      );
      _androidForegroundRunning = true;
    }

    if (AppConfig.agoraAppId.trim().isEmpty) {
      if (!_agoraWarningShown && mounted) {
        _agoraWarningShown = true;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('AGORA_APP_ID missing. Media is disabled; signaling and billing still run.'),
          ),
        );
      }
      return;
    }

    if (_agoraInitInProgress) {
      return;
    }

    final permissionsOk = await _ensurePermissions(videoWanted: videoWanted);
    if (!permissionsOk) {
      if (!_permissionsDeniedShown && mounted) {
        _permissionsDeniedShown = true;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Microphone/Camera permission denied. Media cannot start.')),
        );
      }
      return;
    }

    _agoraInitInProgress = true;
    try {
      final tokenResponse = await _callRepository.issueRtcToken(
        accessToken: accessToken,
        sessionId: widget.sessionId,
        channelName: widget.sessionId,
        callType: videoWanted ? 'video' : 'audio',
      );
      final rtcToken = '${tokenResponse['rtcToken'] ?? ''}';
      if (rtcToken.isEmpty) {
        return;
      }

      await _agoraCallService.joinOrReconfigure(
        appId: AppConfig.agoraAppId,
        token: rtcToken,
        channelName: widget.sessionId,
        videoEnabled: videoWanted,
        onJoinChanged: (joined) {
          if (!mounted) {
            return;
          }
          setState(() {
            _agoraJoined = joined;
          });
        },
        onRemoteUidChanged: (uid) {
          if (!mounted) {
            return;
          }
          setState(() {
            _agoraRemoteUid = uid;
          });
        },
        onTokenWillExpire: () async {
          final refreshed = await _callRepository.refreshRtcToken(
            accessToken: accessToken,
            sessionId: widget.sessionId,
            channelName: widget.sessionId,
            callType: videoWanted ? 'video' : 'audio',
          );
          final token = '${refreshed['rtcToken'] ?? ''}';
          return token.isEmpty ? null : token;
        },
      );

      await _agoraCallService.setMuted(_mute);
      await _agoraCallService.setSpeakerEnabled(_speaker);
      await _agoraCallService.setVideoEnabled(videoWanted && _cameraEnabled);
    } finally {
      _agoraInitInProgress = false;
    }
  }

  Future<void> _refresh() async {
    final authState = context.read<AuthCubit>().state;
    final token = authState.session?.accessToken;
    final role = authState.session?.role;
    if (token == null) {
      setState(() {
        _loading = false;
        _error = 'Session not available';
      });
      return;
    }

    try {
      final session = await _callRepository.getSession(
        accessToken: token,
        sessionId: widget.sessionId,
      );

      if (role == 'caller') {
        final balanceResponse = await _userProfileRepository.getCallerBalance(accessToken: token);
        _callerBalance = (balanceResponse['creditBalance'] as num?) ?? 0;
      }

      if (!mounted) {
        return;
      }
      setState(() {
        _session = session;
        _loading = false;
      });

      final state = '${session['state']}';
      if (state == 'ended' || state == 'expired') {
        final summary = await _callRepository.getCallSummary(
          accessToken: token,
          sessionId: widget.sessionId,
        );
        if (mounted) {
          setState(() {
            _settledSummary = summary;
          });
        }
      }

      await _handleLowBalanceAndAutoEnd(session: session, role: role, accessToken: token);
      await _syncAgoraWithSession(session: session, accessToken: token);
      if (state == 'ended' || state == 'expired') {
        _pollTimer?.cancel();
      }
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  Future<void> _handleLowBalanceAndAutoEnd({
    required Map<String, dynamic> session,
    required String? role,
    required String accessToken,
  }) async {
    if (role != 'caller' || '${session['state']}' != 'active') {
      return;
    }

    final balance = _callerBalance;
    final rate = (session['ratePerMinute'] as num?) ?? 0;
    if (balance == null || rate <= 0) {
      return;
    }

    final remainingMinutes = balance / rate;
    if (remainingMinutes < 2 && !_lowBalanceWarned && mounted) {
      _lowBalanceWarned = true;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Low balance: less than 2 minutes remaining.')),
      );
    }

    if (balance <= 0) {
      await _callRepository.endCall(accessToken: accessToken, sessionId: widget.sessionId);
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Call ended — balance depleted')),
      );
      final ended = await _callRepository.getSession(accessToken: accessToken, sessionId: widget.sessionId);
      setState(() {
        _session = ended;
      });
      _pollTimer?.cancel();
    }
  }

  Future<void> _cancelOrEnd() async {
    final authState = context.read<AuthCubit>().state;
    final token = authState.session?.accessToken;
    final userId = authState.session?.userId;
    final current = _session;
    if (token == null || userId == null || current == null) {
      return;
    }

    final state = '${current['state']}';
    try {
      if (state == 'ringing' || state == 'initiated') {
        if ('${current['callerId']}' == userId) {
          await _callRepository.cancelCall(accessToken: token, sessionId: widget.sessionId);
        } else {
          await _callRepository.declineCall(accessToken: token, sessionId: widget.sessionId);
        }
      } else if (state == 'active') {
        await _callRepository.endCall(accessToken: token, sessionId: widget.sessionId);
      }
      await _refresh();
    } catch (error) {
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.toString())));
    }
  }

  Future<void> _requestVideoUpgrade() async {
    final token = context.read<AuthCubit>().state.session?.accessToken;
    if (token == null) {
      return;
    }
    await _callRepository.requestVideoUpgrade(accessToken: token, sessionId: widget.sessionId);
    await _refresh();
  }

  Future<void> _respondVideoUpgrade(bool accept) async {
    final token = context.read<AuthCubit>().state.session?.accessToken;
    if (token == null) {
      return;
    }
    await _callRepository.respondVideoUpgrade(
      accessToken: token,
      sessionId: widget.sessionId,
      accept: accept,
    );
    await _refresh();
  }

  Future<void> _degradeVideo() async {
    final token = context.read<AuthCubit>().state.session?.accessToken;
    if (token == null) {
      return;
    }
    await _callRepository.degradeVideo(
      accessToken: token,
      sessionId: widget.sessionId,
      reason: 'network_degradation',
    );
    await _refresh();
    if (!mounted) {
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Video downgraded to audio due to network conditions.')),
    );
  }

  @override
  Widget build(BuildContext context) {
    final authState = context.watch<AuthCubit>().state;
    final selfRole = authState.session?.role;
    final selfUserId = authState.session?.userId;
    final session = _session;
    final state = session == null ? '-' : '${session['state']}';
    final callType = session == null ? '-' : '${session['callType']}';
    final ratePerMinute = (session?['ratePerMinute'] as num?) ?? 0;
    final rate = session == null ? '-' : '$ratePerMinute';
    final reason = session == null ? '-' : '${session['terminationReason'] ?? '-'}';
    final mediaMode = session == null ? 'audio' : '${session['mediaMode'] ?? session['callType'] ?? 'audio'}';
    final videoEnabled = '${session?['videoEnabled']}' == 'true';
    final upgradeRequest = session?['videoUpgradeRequest'] as Map<String, dynamic>?;
    final upgradePending = upgradeRequest != null && '${upgradeRequest['status']}' == 'pending';
    final requestedToSelf = upgradePending && '${upgradeRequest['requestedTo']}' == '${authState.session?.userId}';
    final requestedBySelf = upgradePending && '${upgradeRequest['requestedBy']}' == '${authState.session?.userId}';

    DateTime? startAt;
    if (session?['answeredAt'] != null) {
      startAt = DateTime.tryParse('${session?['answeredAt']}');
    } else if (session?['initiatedAt'] != null) {
      startAt = DateTime.tryParse('${session?['initiatedAt']}');
    }
    final elapsedSeconds = startAt == null ? 0 : DateTime.now().difference(startAt).inSeconds.clamp(0, 1 << 30);
    final elapsedMinutes = elapsedSeconds / 60;
    final estimatedCallerCost = ratePerMinute <= 0 ? 0 : double.parse((elapsedMinutes * ratePerMinute).toStringAsFixed(2));
    const platformCutPercent = 30;
    final estimatedHostEarnings = double.parse(
      (estimatedCallerCost * (1 - platformCutPercent / 100)).toStringAsFixed(2),
    );
    final isCaller = selfRole == 'caller';
    final isHost = selfRole == 'host';
    final callerName = selfUserId == session?['callerId'] ? 'You' : '${session?['callerId'] ?? '-'}';
    final hostName = selfUserId == session?['hostId'] ? 'You' : '${session?['hostId'] ?? '-'}';
    final remainingMinutes =
        (isCaller && _callerBalance != null && ratePerMinute > 0) ? (_callerBalance! / ratePerMinute) : null;
    final settled = _settledSummary;
    final settledDurationSeconds = (settled?['durationSeconds'] as num?)?.toInt();
    final settledDuration = settledDurationSeconds == null
      ? null
      : Duration(seconds: settledDurationSeconds).toString().split('.').first;

    return Scaffold(
      appBar: AppBar(title: Text(widget.peerName?.isNotEmpty == true ? widget.peerName! : 'Call Session')),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? Center(child: Text(_error!))
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Session: ${widget.sessionId}'),
                      const SizedBox(height: 8),
                      Text(state == 'ringing' && isCaller ? 'State: Calling...' : 'State: $state'),
                      Text('Call Type: $callType'),
                      Text('Media Mode: $mediaMode'),
                      Text('Rate / minute: $rate'),
                      Text('Caller: $callerName'),
                      Text('Host: $hostName'),
                      Text('Elapsed: ${Duration(seconds: elapsedSeconds).toString().split('.').first}'),
                      if (isCaller) Text('Running Cost (est.): $estimatedCallerCost'),
                      if (isHost) Text('Earnings (est.): $estimatedHostEarnings'),
                      if (isCaller && _callerBalance != null)
                        Text('Balance: $_callerBalance (${remainingMinutes?.toStringAsFixed(2) ?? '-'} min left)'),
                      if (isCaller && remainingMinutes != null && remainingMinutes < 2 && state == 'active')
                        const Text('Warning: Low balance (<2 mins remaining).'),
                      if ('${session?['reconnecting']}' == 'true')
                        Text('Reconnecting... (deadline: ${session?['reconnectDeadlineAt'] ?? '-'})'),
                      Text('Termination reason: $reason'),
                      Text('Media: ${_agoraJoined ? 'Connected' : 'Not connected'}'),
                      const SizedBox(height: 16),
                      if (state == 'active')
                        Row(
                          children: [
                            ElevatedButton(
                              onPressed: () async {
                                final next = !_mute;
                                await _agoraCallService.setMuted(next);
                                if (!mounted) {
                                  return;
                                }
                                setState(() => _mute = next);
                              },
                              child: Text(_mute ? 'Unmute' : 'Mute'),
                            ),
                            const SizedBox(width: 8),
                            ElevatedButton(
                              onPressed: () async {
                                final next = !_speaker;
                                await _agoraCallService.setSpeakerEnabled(next);
                                if (!mounted) {
                                  return;
                                }
                                setState(() => _speaker = next);
                              },
                              child: Text(_speaker ? 'Speaker On' : 'Speaker Off'),
                            ),
                          ],
                        ),
                      const SizedBox(height: 8),
                      if (state == 'ringing' && mediaMode == 'video')
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(12),
                          color: Colors.black12,
                          child: const Text('Local camera preview (placeholder)'),
                        ),
                      if (state == 'active' && mediaMode == 'video') ...[
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(12),
                          color: Colors.black12,
                          child: Text(
                            _agoraRemoteUid == null
                                ? 'Waiting for remote video stream...'
                                : 'Remote video stream connected (uid: $_agoraRemoteUid)',
                          ),
                        ),
                        const SizedBox(height: 8),
                        Row(
                          children: [
                            ElevatedButton(
                              onPressed: () async {
                                final next = !_cameraEnabled;
                                await _agoraCallService.setVideoEnabled(next);
                                if (!mounted) {
                                  return;
                                }
                                setState(() => _cameraEnabled = next);
                              },
                              child: Text(_cameraEnabled ? 'Camera On' : 'Camera Off'),
                            ),
                            const SizedBox(width: 8),
                            ElevatedButton(
                              onPressed: () async {
                                await _agoraCallService.switchCamera();
                                if (!mounted) {
                                  return;
                                }
                                setState(() => _frontCamera = !_frontCamera);
                              },
                              child: Text(_frontCamera ? 'Front Cam' : 'Rear Cam'),
                            ),
                          ],
                        ),
                      ],
                      if (state == 'active' && mediaMode == 'audio' && !upgradePending)
                        ElevatedButton(
                          onPressed: _requestVideoUpgrade,
                          child: const Text('Request Video Upgrade'),
                        ),
                      if (requestedBySelf)
                        const Padding(
                          padding: EdgeInsets.only(top: 8),
                          child: Text('Video upgrade request sent. Awaiting response...'),
                        ),
                      if (requestedToSelf) ...[
                        const SizedBox(height: 8),
                        const Text('Accept video upgrade request?'),
                        Row(
                          children: [
                            ElevatedButton(
                              onPressed: () => _respondVideoUpgrade(true),
                              child: const Text('Accept Video'),
                            ),
                            const SizedBox(width: 8),
                            OutlinedButton(
                              onPressed: () => _respondVideoUpgrade(false),
                              child: const Text('Decline'),
                            ),
                          ],
                        ),
                      ],
                      if (state == 'active' && mediaMode == 'video') ...[
                        const SizedBox(height: 8),
                        ElevatedButton(
                          onPressed: _degradeVideo,
                          child: const Text('Simulate Bandwidth Drop (Downgrade to Audio)'),
                        ),
                      ],
                      const SizedBox(height: 8),
                      ElevatedButton(
                        onPressed: () => _refresh(),
                        child: const Text('Refresh State'),
                      ),
                      const SizedBox(height: 8),
                      ElevatedButton(
                        onPressed: (state != 'active')
                            ? null
                            : () async {
                                final token = authState.session?.accessToken;
                                if (token == null) {
                                  return;
                                }
                                await _callRepository.startReconnect(
                                  accessToken: token,
                                  sessionId: widget.sessionId,
                                );
                                await _refresh();
                              },
                        child: const Text('Simulate Reconnect Start'),
                      ),
                      const SizedBox(height: 8),
                      ElevatedButton(
                        onPressed: ('${session?['reconnecting']}' != 'true')
                            ? null
                            : () async {
                                final token = authState.session?.accessToken;
                                if (token == null) {
                                  return;
                                }
                                await _callRepository.completeReconnect(
                                  accessToken: token,
                                  sessionId: widget.sessionId,
                                );
                                await _refresh();
                              },
                        child: const Text('Complete Reconnect'),
                      ),
                      const SizedBox(height: 8),
                      ElevatedButton(
                        onPressed: (state == 'ended' || state == 'expired') ? null : _cancelOrEnd,
                        child: Text(state == 'active' ? 'End Call' : 'Cancel / Decline'),
                      ),
                      if (state == 'ended' || state == 'expired') ...[
                        const SizedBox(height: 16),
                        const Divider(),
                        const Text('Post-call Summary'),
                        Text('Duration: ${settledDuration ?? Duration(seconds: elapsedSeconds).toString().split('.').first}'),
                        Text('Minutes billed: ${settled?['billedMinutes'] ?? 0}'),
                        if (isCaller)
                          Text(
                            'Total Spent: ${settled?['settledCallerDebit'] ?? estimatedCallerCost}',
                          ),
                        if (isHost)
                          Text(
                            'Earnings: ${settled?['settledHostCredit'] ?? estimatedHostEarnings}',
                          ),
                        Text('Platform Cut: ${settled?['settledPlatformCut'] ?? 0}'),
                        if (settled != null)
                          Text('Settlement Status: ${settled['status'] ?? 'pending'}'),
                      ],
                    ],
                  ),
      ),
    );
  }
}
