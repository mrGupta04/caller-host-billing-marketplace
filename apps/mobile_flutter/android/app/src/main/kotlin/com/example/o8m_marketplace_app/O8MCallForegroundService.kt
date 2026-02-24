package com.example.o8m_marketplace_app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

class O8MCallForegroundService : Service() {
    companion object {
        const val CHANNEL_ID = "o8m_active_call_channel"
        const val NOTIFICATION_ID = 8001
        const val ACTION_START = "o8m.action.START_CALL_FOREGROUND"
        const val ACTION_STOP = "o8m.action.STOP_CALL_FOREGROUND"
        const val EXTRA_SESSION_ID = "sessionId"
        const val EXTRA_CALL_TYPE = "callType"
        const val EXTRA_PEER_LABEL = "peerLabel"
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_START
        if (action == ACTION_STOP) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val sessionId = intent?.getStringExtra(EXTRA_SESSION_ID) ?: "-"
        val callType = intent?.getStringExtra(EXTRA_CALL_TYPE) ?: "audio"
        val peer = intent?.getStringExtra(EXTRA_PEER_LABEL) ?: "Active call"

        ensureChannel()
        val notification = buildNotification(sessionId = sessionId, callType = callType, peer = peer)
        startForeground(NOTIFICATION_ID, notification)
        return START_STICKY
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return
        }
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Active Call",
            NotificationManager.IMPORTANCE_HIGH,
        )
        channel.description = "Shown while an audio/video call is active"
        channel.setShowBadge(false)
        manager.createNotificationChannel(channel)
    }

    private fun buildNotification(sessionId: String, callType: String, peer: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Call in progress ($callType)")
            .setContentText("$peer • Session $sessionId")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
    }
}
