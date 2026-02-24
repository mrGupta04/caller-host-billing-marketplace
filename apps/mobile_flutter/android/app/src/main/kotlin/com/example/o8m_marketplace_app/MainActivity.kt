package com.example.o8m_marketplace_app

import android.content.Intent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
	private val channelName = "o8m/native_call_lifecycle"

	override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
		super.configureFlutterEngine(flutterEngine)

		MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName)
			.setMethodCallHandler { call, result ->
				when (call.method) {
					"startAndroidForegroundCall" -> {
						val sessionId = call.argument<String>("sessionId") ?: "-"
						val callType = call.argument<String>("callType") ?: "audio"
						val peerLabel = call.argument<String>("peerLabel") ?: "Active call"
						val intent = Intent(this, O8MCallForegroundService::class.java).apply {
							action = O8MCallForegroundService.ACTION_START
							putExtra(O8MCallForegroundService.EXTRA_SESSION_ID, sessionId)
							putExtra(O8MCallForegroundService.EXTRA_CALL_TYPE, callType)
							putExtra(O8MCallForegroundService.EXTRA_PEER_LABEL, peerLabel)
						}
						startForegroundService(intent)
						result.success(null)
					}

					"stopAndroidForegroundCall" -> {
						val intent = Intent(this, O8MCallForegroundService::class.java).apply {
							action = O8MCallForegroundService.ACTION_STOP
						}
						startService(intent)
						result.success(null)
					}

					else -> result.notImplemented()
				}
			}
	}
}
