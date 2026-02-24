import 'package:agora_rtc_engine/agora_rtc_engine.dart';

typedef AgoraTokenRefreshCallback = Future<String?> Function();

class AgoraCallService {
  RtcEngine? _engine;
  bool _joined = false;
  int? _remoteUid;
  AgoraTokenRefreshCallback? _onTokenWillExpire;

  bool get isJoined => _joined;
  int? get remoteUid => _remoteUid;

  Future<void> joinOrReconfigure({
    required String appId,
    required String token,
    required String channelName,
    required bool videoEnabled,
    required void Function(bool joined) onJoinChanged,
    required void Function(int? uid) onRemoteUidChanged,
    required AgoraTokenRefreshCallback onTokenWillExpire,
  }) async {
    if (appId.trim().isEmpty) {
      return;
    }

    _onTokenWillExpire = onTokenWillExpire;

    if (_engine == null) {
      _engine = createAgoraRtcEngine();
      await _engine!.initialize(
        RtcEngineContext(
          appId: appId,
          channelProfile: ChannelProfileType.channelProfileCommunication,
        ),
      );
      await _engine!.setClientRole(role: ClientRoleType.clientRoleBroadcaster);
      _engine!.registerEventHandler(
        RtcEngineEventHandler(
          onJoinChannelSuccess: (connection, elapsed) {
            _joined = true;
            onJoinChanged(true);
          },
          onLeaveChannel: (connection, stats) {
            _joined = false;
            _remoteUid = null;
            onJoinChanged(false);
            onRemoteUidChanged(null);
          },
          onUserJoined: (connection, remoteUid, elapsed) {
            _remoteUid = remoteUid;
            onRemoteUidChanged(_remoteUid);
          },
          onUserOffline: (connection, remoteUid, reason) {
            if (_remoteUid == remoteUid) {
              _remoteUid = null;
              onRemoteUidChanged(null);
            }
          },
          onTokenPrivilegeWillExpire: (connection, expiringToken) async {
            final refresh = _onTokenWillExpire;
            if (refresh == null) {
              return;
            }
            final newToken = await refresh();
            if (newToken != null && newToken.isNotEmpty) {
              await _engine?.renewToken(newToken);
            }
          },
        ),
      );
      await _engine!.enableAudio();
    }

    if (videoEnabled) {
      await _engine!.enableVideo();
      await _engine!.startPreview();
    } else {
      await _engine!.disableVideo();
    }

    if (_joined) {
      await _engine!.updateChannelMediaOptions(
        ChannelMediaOptions(
          autoSubscribeAudio: true,
          autoSubscribeVideo: true,
          publishMicrophoneTrack: true,
          publishCameraTrack: videoEnabled,
          clientRoleType: ClientRoleType.clientRoleBroadcaster,
        ),
      );
      return;
    }

    await _engine!.joinChannel(
      token: token,
      channelId: channelName,
      uid: 0,
      options: ChannelMediaOptions(
        autoSubscribeAudio: true,
        autoSubscribeVideo: true,
        publishMicrophoneTrack: true,
        publishCameraTrack: videoEnabled,
        clientRoleType: ClientRoleType.clientRoleBroadcaster,
      ),
    );
  }

  Future<void> setVideoEnabled(bool enabled) async {
    final engine = _engine;
    if (engine == null) {
      return;
    }
    if (enabled) {
      await engine.enableVideo();
      await engine.startPreview();
      await engine.muteLocalVideoStream(false);
    } else {
      await engine.muteLocalVideoStream(true);
      await engine.disableVideo();
    }
  }

  Future<void> setMuted(bool muted) async {
    await _engine?.muteLocalAudioStream(muted);
  }

  Future<void> setSpeakerEnabled(bool enabled) async {
    await _engine?.setEnableSpeakerphone(enabled);
  }

  Future<void> switchCamera() async {
    await _engine?.switchCamera();
  }

  Future<void> leaveAndDispose() async {
    if (_engine != null) {
      if (_joined) {
        await _engine!.leaveChannel();
      }
      await _engine!.release();
    }
    _engine = null;
    _joined = false;
    _remoteUid = null;
    _onTokenWillExpire = null;
  }
}