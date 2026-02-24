const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const { MongoClient } = require('mongodb');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
  },
});

const accessSecret = process.env.JWT_ACCESS_SECRET;
const rtcSecret = process.env.RTC_TOKEN_SECRET;
const rtcTtlSeconds = Number(process.env.RTC_TOKEN_TTL_SECONDS || 120);
const mongoUrl = process.env.MONGO_URL;
const callRingTimeoutSeconds = Number(process.env.CALL_RING_TIMEOUT_SECONDS || 30);
const reconnectTimeoutSeconds = Number(process.env.CALL_RECONNECT_TIMEOUT_SECONDS || 10);
const maxCallInitiationsPerWindow = Number(process.env.MAX_CALL_INITIATIONS_PER_WINDOW || 5);
const callInitiationWindowSeconds = Number(process.env.CALL_INITIATION_WINDOW_SECONDS || 60);
const sameHostCallCooldownSeconds = Number(process.env.SAME_HOST_CALL_COOLDOWN_SECONDS || 15);
const billingServiceUrl = process.env.BILLING_SERVICE_URL;
const internalBillingKey = process.env.INTERNAL_BILLING_KEY;
const notificationServiceUrl = process.env.NOTIFICATION_SERVICE_URL;
const internalNotificationKey = process.env.INTERNAL_NOTIFICATION_KEY;

let db;
const mongoClient = new MongoClient(mongoUrl || '');

if (!accessSecret || !rtcSecret || !mongoUrl || !billingServiceUrl || !internalBillingKey || !notificationServiceUrl || !internalNotificationKey) {
  throw new Error('Missing configuration. Set JWT_ACCESS_SECRET, RTC_TOKEN_SECRET, MONGO_URL, BILLING_SERVICE_URL, INTERNAL_BILLING_KEY, NOTIFICATION_SERVICE_URL, and INTERNAL_NOTIFICATION_KEY.');
}
if (!Number.isFinite(maxCallInitiationsPerWindow) || maxCallInitiationsPerWindow < 1) {
  throw new Error('MAX_CALL_INITIATIONS_PER_WINDOW must be >= 1');
}
if (!Number.isFinite(callInitiationWindowSeconds) || callInitiationWindowSeconds < 1) {
  throw new Error('CALL_INITIATION_WINDOW_SECONDS must be >= 1');
}
if (!Number.isFinite(sameHostCallCooldownSeconds) || sameHostCallCooldownSeconds < 0) {
  throw new Error('SAME_HOST_CALL_COOLDOWN_SECONDS must be >= 0');
}

const ACTIVE_STATES = ['initiated', 'ringing', 'active'];
const ALLOWED_TRANSITIONS = {
  initiated: ['ringing', 'ended', 'expired'],
  ringing: ['active', 'ended', 'expired'],
  active: ['ended'],
};

function canTransition(from, to) {
  return (ALLOWED_TRANSITIONS[from] || []).includes(to);
}

async function emitSessionEvent(session, eventType, data = {}) {
  const event = {
    eventId: uuidv4(),
    sessionId: session.sessionId,
    eventType,
    callerId: session.callerId,
    hostId: session.hostId,
    callType: session.callType,
    occurredAt: new Date().toISOString(),
    data,
  };
  await db.collection('call_events').insertOne(event);
  io.to(`session:${session.sessionId}`).emit('call:event', event);
  io.to(`user:${session.callerId}`).emit('call:event', event);
  io.to(`user:${session.hostId}`).emit('call:event', event);
}

async function updateHostPresence(hostId, availability) {
  await db.collection('profiles').updateOne(
    { userId: hostId, role: 'host' },
    {
      $set: {
        availability,
        updatedAt: new Date().toISOString(),
      },
    }
  );
}

async function transitionSession(session, nextState, extras = {}) {
  if (!canTransition(session.state, nextState)) {
    throw new Error(`Invalid transition ${session.state} -> ${nextState}`);
  }
  const now = new Date().toISOString();
  const patch = {
    state: nextState,
    updatedAt: now,
    ...extras,
  };
  await db.collection('call_sessions').updateOne({ sessionId: session.sessionId }, { $set: patch });
  const updated = await db.collection('call_sessions').findOne({ sessionId: session.sessionId });
  if (nextState === 'active') {
    await updateHostPresence(updated.hostId, 'in-call');
  }
  if (nextState === 'ended' || nextState === 'expired') {
    await updateHostPresence(updated.hostId, 'online');
  }
  await emitSessionEvent(updated, `session.${nextState}`, {
    reason: extras.terminationReason || null,
  });

  if (nextState === 'ended' || nextState === 'expired') {
    try {
      await releasePreAuthForSession(updated, extras.terminationReason || nextState);
    } catch (error) {
      console.error('releasePreAuthForSession failed', {
        sessionId: updated.sessionId,
        error: error.message,
      });
    }
  }

  return updated;
}

async function findSessionById(sessionId) {
  return db.collection('call_sessions').findOne({ sessionId });
}

async function ensureSessionParticipant(session, userId) {
  return session && (session.callerId === userId || session.hostId === userId);
}

async function isBlockedInEitherDirection(userA, userB) {
  const relation = await db.collection('user_blocks').findOne({
    $or: [
      { blockerId: userA, blockedId: userB },
      { blockerId: userB, blockedId: userA },
    ],
  });
  return Boolean(relation);
}

async function logCallInitiationAttempt({ callerId, hostId, outcome, reason }) {
  await db.collection('call_initiation_attempts').insertOne({
    attemptId: uuidv4(),
    callerId,
    hostId,
    outcome,
    reason,
    createdAt: new Date().toISOString(),
  });
}

async function checkCallInitiationRateLimits({ callerId, hostId }) {
  const now = Date.now();
  const windowStartIso = new Date(now - callInitiationWindowSeconds * 1000).toISOString();

  const totalAttempts = await db.collection('call_initiation_attempts').countDocuments({
    callerId,
    createdAt: { $gte: windowStartIso },
  });
  if (totalAttempts >= maxCallInitiationsPerWindow) {
    return {
      allowed: false,
      reason: 'rate_limit_exceeded',
      retryAfterSeconds: callInitiationWindowSeconds,
    };
  }

  if (sameHostCallCooldownSeconds > 0) {
    const sameHostThresholdIso = new Date(now - sameHostCallCooldownSeconds * 1000).toISOString();
    const recentSameHostAttempt = await db.collection('call_initiation_attempts').findOne({
      callerId,
      hostId,
      createdAt: { $gte: sameHostThresholdIso },
    });
    if (recentSameHostAttempt) {
      return {
        allowed: false,
        reason: 'same_host_cooldown',
        retryAfterSeconds: sameHostCallCooldownSeconds,
      };
    }
  }

  return { allowed: true };
}

async function billingInternal(path, payload) {
  const response = await fetch(`${billingServiceUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-billing-key': internalBillingKey,
    },
    body: JSON.stringify(payload || {}),
  });
  let body = {};
  try {
    body = await response.json();
  } catch (error) {
    body = {};
  }
  if (!response.ok) {
    const error = new Error(body.error || 'Billing internal request failed');
    error.statusCode = response.status;
    error.payload = body;
    throw error;
  }
  return body;
}

async function lockPreAuthForSession(session) {
  return billingInternal('/internal/calls/preauth/lock', {
    sessionId: session.sessionId,
    callerId: session.callerId,
    hostId: session.hostId,
    billingRatePerMinute: session.billingRatePerMinute,
  });
}

async function releasePreAuthForSession(session, reason) {
  return billingInternal('/internal/calls/preauth/release', {
    sessionId: session.sessionId,
    reason,
  });
}

async function dispatchPushNotification({ recipientUserIds, eventType, title, body, data, priority = 'high' }) {
  const response = await fetch(`${notificationServiceUrl}/internal/push/dispatch`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-notification-key': internalNotificationKey,
    },
    body: JSON.stringify({
      recipientUserIds,
      eventType,
      title,
      body,
      data,
      priority,
    }),
  });
  if (!response.ok) {
    const payload = await response.text();
    throw new Error(`Push dispatch failed: ${payload}`);
  }
}

async function autoExpireRingingSessions() {
  const nowIso = new Date().toISOString();
  const expiredSessions = await db
    .collection('call_sessions')
    .find({
      state: 'ringing',
      expiresAt: { $lte: nowIso },
    })
    .toArray();

  for (const session of expiredSessions) {
    await transitionSession(session, 'expired', {
      endedAt: nowIso,
      terminationReason: 'host_timeout',
      preAuthReleased: true,
      cleanup: {
        signalingReleased: true,
        mediaLocksReleased: true,
      },
    });
  }
}

async function autoExpireReconnectSessions() {
  const nowIso = new Date().toISOString();
  const staleReconnects = await db
    .collection('call_sessions')
    .find({
      state: 'active',
      reconnecting: true,
      reconnectDeadlineAt: { $lte: nowIso },
    })
    .toArray();

  for (const session of staleReconnects) {
    await transitionSession(session, 'ended', {
      endedAt: nowIso,
      terminationReason: 'reconnect_timeout',
      reconnecting: false,
      reconnectDeadlineAt: null,
      cleanup: {
        signalingReleased: true,
        mediaLocksReleased: true,
      },
    });
  }
}

async function autoForceEndRequestedSessions() {
  const forcedSessions = await db
    .collection('call_sessions')
    .find({
      state: 'active',
      forceEndRequested: true,
    })
    .toArray();

  for (const session of forcedSessions) {
    await transitionSession(session, 'ended', {
      endedAt: new Date().toISOString(),
      terminationReason: session.forceEndReason || 'balance_depleted',
      reconnecting: false,
      reconnectDeadlineAt: null,
      cleanup: {
        signalingReleased: true,
        mediaLocksReleased: true,
      },
      forceEndRequested: false,
    });
  }
}

function parseBearer(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    return null;
  }
  return auth.slice(7);
}

function authGuard(req, res, next) {
  const token = parseBearer(req);
  if (!token) {
    return res.status(401).json({ error: 'Missing bearer token' });
  }
  try {
    req.user = jwt.verify(token, accessSecret);
    return next();
  } catch (error) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function callerGuard(req, res, next) {
  if (req.user.role !== 'caller') {
    return res.status(403).json({ error: 'Caller role required' });
  }
  return next();
}

function hostGuard(req, res, next) {
  if (req.user.role !== 'host') {
    return res.status(403).json({ error: 'Host role required' });
  }
  return next();
}

function signRtcToken({ sessionId, channelName, callType, uid, role }) {
  return jwt.sign(
    {
      tid: uuidv4(),
      sid: sessionId,
      channelName,
      callType,
      uid,
      role,
    },
    rtcSecret,
    { expiresIn: rtcTtlSeconds }
  );
}

app.get('/health', (req, res) => {
  res.json({
    service: process.env.SERVICE_NAME || 'call-service',
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.post('/calls/initiate', authGuard, callerGuard, async (req, res) => {
  const { hostId, callType, idempotencyKey } = req.body || {};
  if (!hostId || !callType || !idempotencyKey) {
    return res.status(400).json({ error: 'hostId, callType, and idempotencyKey are required' });
  }
  if (!['audio', 'video'].includes(callType)) {
    return res.status(400).json({ error: 'callType must be audio or video' });
  }

  const callerId = req.user.sub;

  const blocked = await isBlockedInEitherDirection(callerId, hostId);
  if (blocked) {
    await logCallInitiationAttempt({
      callerId,
      hostId,
      outcome: 'rejected',
      reason: 'blocked_user',
    });
    return res.status(403).json({ error: 'Call blocked by user privacy settings' });
  }

  const rateLimit = await checkCallInitiationRateLimits({ callerId, hostId });
  if (!rateLimit.allowed) {
    await logCallInitiationAttempt({
      callerId,
      hostId,
      outcome: 'rejected',
      reason: rateLimit.reason,
    });
    return res.status(429).json({
      error:
        rateLimit.reason === 'same_host_cooldown'
          ? 'Too many repeated call attempts to this Host'
          : 'Call initiation rate limit exceeded',
      reason: rateLimit.reason,
      retryAfterSeconds: rateLimit.retryAfterSeconds,
    });
  }

  const existingRequest = await db.collection('call_initiation_keys').findOne({ callerId, idempotencyKey });
  if (existingRequest) {
    const existingSession = await findSessionById(existingRequest.sessionId);
    if (existingSession) {
      return res.json({
        session: existingSession,
        duplicate: true,
      });
    }
  }

  const hostProfile = await db.collection('profiles').findOne({ userId: hostId, role: 'host' });
  if (!hostProfile) {
    return res.status(404).json({ error: 'Host not found' });
  }
  if (['busy', 'offline', 'in-call'].includes(hostProfile.availability || 'offline')) {
    return res.status(409).json({ error: 'Host is not available' });
  }

  const [callerActive, hostActive] = await Promise.all([
    db.collection('call_sessions').findOne({ callerId, state: { $in: ACTIVE_STATES } }),
    db.collection('call_sessions').findOne({ hostId, state: { $in: ACTIVE_STATES } }),
  ]);
  if (callerActive) {
    return res.status(409).json({ error: 'Caller already has an active session' });
  }
  if (hostActive) {
    return res.status(409).json({ error: 'Host already has an active session' });
  }

  const audioRate = Number(hostProfile.rates?.audioPerMinute || 0);
  const videoRate = Number(hostProfile.rates?.videoPerMinute || 0);
  const rate = Number(callType === 'audio' ? audioRate : videoRate);
  if (!Number.isFinite(rate) || rate <= 0) {
    return res.status(400).json({ error: 'Host rate unavailable for requested call type' });
  }
  if (!Number.isFinite(audioRate) || !Number.isFinite(videoRate) || audioRate <= 0 || videoRate <= 0) {
    return res.status(400).json({ error: 'Host audio/video rates are invalid' });
  }
  if (videoRate <= audioRate) {
    return res.status(400).json({ error: 'Host video rate must be higher than audio rate' });
  }

  const callerWallet = await db.collection('wallets').findOne({ userId: callerId, role: 'caller' });
  const balance = Number(callerWallet?.creditBalance || 0);
  if (balance < rate) {
    return res.status(402).json({
      error: 'Insufficient balance for minimum 1 minute',
      requiredAmount: rate,
      currentBalance: balance,
    });
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + callRingTimeoutSeconds * 1000).toISOString();
  const session = {
    sessionId: uuidv4(),
    callerId,
    hostId,
    callType,
    mediaMode: callType,
    videoEnabled: callType === 'video',
    audioRatePerMinute: audioRate,
    videoRatePerMinute: videoRate,
    state: 'initiated',
    initiatedAt: now.toISOString(),
    expiresAt,
    ratePerMinute: rate,
    billingRatePerMinute: rate,
    preAuthLockedAmount: rate,
    preAuthReleased: false,
    cleanup: {
      signalingReleased: false,
      mediaLocksReleased: false,
    },
    updatedAt: now.toISOString(),
  };

  let preAuthLocked = false;
  let idempotencyInserted = false;

  try {
    await lockPreAuthForSession(session);
    preAuthLocked = true;
  } catch (error) {
    if (error.statusCode === 402) {
      return res.status(402).json({
        error: 'Insufficient balance for minimum 1 minute',
        requiredAmount: rate,
        currentBalance: Number(error.payload?.currentBalance || balance),
      });
    }
    return res.status(502).json({ error: 'Failed to pre-authorize call billing' });
  }

  try {
    await db.collection('call_initiation_keys').insertOne({
      callerId,
      idempotencyKey,
      sessionId: session.sessionId,
      createdAt: now.toISOString(),
    });
    idempotencyInserted = true;
  } catch (error) {
    if (error.code === 11000) {
      const duplicateRequest = await db.collection('call_initiation_keys').findOne({ callerId, idempotencyKey });
      const duplicateSession = duplicateRequest ? await findSessionById(duplicateRequest.sessionId) : null;
      if (duplicateSession) {
        if (preAuthLocked) {
          await releasePreAuthForSession(session, 'idempotent_duplicate');
        }
        return res.json({ session: duplicateSession, duplicate: true });
      }
    }
    if (preAuthLocked) {
      await releasePreAuthForSession(session, 'idempotency_lock_failed');
    }
    return res.status(500).json({ error: 'Failed to create idempotency lock' });
  }

  try {
    await db.collection('call_sessions').insertOne(session);
  } catch (error) {
    if (preAuthLocked) {
      await releasePreAuthForSession(session, 'session_insert_failed');
    }
    if (idempotencyInserted) {
      await db.collection('call_initiation_keys').deleteOne({
        callerId,
        idempotencyKey,
        sessionId: session.sessionId,
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        error: 'Single active call limit reached for caller or host',
      });
    }
    return res.status(500).json({ error: 'Failed to create session' });
  }

  await emitSessionEvent(session, 'session.initiated', {
    idempotencyKey,
  });
  const ringing = await transitionSession(session, 'ringing');
  await logCallInitiationAttempt({
    callerId,
    hostId,
    outcome: 'accepted',
    reason: 'session_created',
  });

  dispatchPushNotification({
    recipientUserIds: [hostId],
    eventType: callType === 'video' ? 'incoming_video_call' : 'incoming_audio_call',
    title: 'Incoming call',
    body: `You have an incoming ${callType} call`,
    data: {
      sessionId: ringing.sessionId,
      callerId,
      hostId,
      callType,
      state: ringing.state,
    },
    priority: 'high',
  }).catch((error) => {
    console.error('incoming call push dispatch failed', {
      sessionId: ringing.sessionId,
      hostId,
      error: error.message,
    });
  });

  return res.status(201).json({ session: ringing });
});

app.post('/calls/:sessionId/accept', authGuard, hostGuard, async (req, res) => {
  const session = await findSessionById(req.params.sessionId);
  if (!session || session.hostId !== req.user.sub) {
    return res.status(404).json({ error: 'Session not found for host' });
  }
  if (session.state !== 'ringing') {
    return res.status(409).json({ error: `Cannot accept in state ${session.state}` });
  }
  const active = await transitionSession(session, 'active', {
    answeredAt: new Date().toISOString(),
  });

  dispatchPushNotification({
    recipientUserIds: [active.callerId],
    eventType: 'call_accepted',
    title: 'Call accepted',
    body: 'Your call has been accepted',
    data: {
      sessionId: active.sessionId,
      callType: active.callType,
      hostId: active.hostId,
      callerId: active.callerId,
      state: active.state,
    },
    priority: 'high',
  }).catch((error) => {
    console.error('call accepted push dispatch failed', {
      sessionId: active.sessionId,
      callerId: active.callerId,
      error: error.message,
    });
  });

  return res.json({ session: active });
});

app.post('/calls/:sessionId/decline', authGuard, hostGuard, async (req, res) => {
  const session = await findSessionById(req.params.sessionId);
  if (!session || session.hostId !== req.user.sub) {
    return res.status(404).json({ error: 'Session not found for host' });
  }
  if (session.state !== 'ringing') {
    return res.status(409).json({ error: `Cannot decline in state ${session.state}` });
  }
  const ended = await transitionSession(session, 'ended', {
    endedAt: new Date().toISOString(),
    terminationReason: 'host_declined',
    preAuthReleased: true,
    cleanup: {
      signalingReleased: true,
      mediaLocksReleased: true,
    },
  });

  dispatchPushNotification({
    recipientUserIds: [ended.callerId],
    eventType: 'call_declined',
    title: 'Call declined',
    body: 'Host declined your call',
    data: {
      sessionId: ended.sessionId,
      callType: ended.callType,
      hostId: ended.hostId,
      callerId: ended.callerId,
      terminationReason: ended.terminationReason,
    },
  }).catch((error) => {
    console.error('call declined push dispatch failed', {
      sessionId: ended.sessionId,
      callerId: ended.callerId,
      error: error.message,
    });
  });

  return res.json({ session: ended });
});

app.post('/calls/:sessionId/video/upgrade/request', authGuard, async (req, res) => {
  const session = await findSessionById(req.params.sessionId);
  if (!session || !(await ensureSessionParticipant(session, req.user.sub))) {
    return res.status(404).json({ error: 'Session not found for participant' });
  }
  if (session.state !== 'active') {
    return res.status(409).json({ error: `Upgrade request not allowed in state ${session.state}` });
  }
  if (session.mediaMode === 'video' || session.videoEnabled === true) {
    return res.status(409).json({ error: 'Session already in video mode' });
  }

  const requestedBy = req.user.sub;
  const requestedTo = requestedBy === session.callerId ? session.hostId : session.callerId;
  const request = {
    requestedBy,
    requestedTo,
    status: 'pending',
    requestedAt: new Date().toISOString(),
  };

  await db.collection('call_sessions').updateOne(
    { sessionId: session.sessionId },
    {
      $set: {
        videoUpgradeRequest: request,
        updatedAt: new Date().toISOString(),
      },
    }
  );
  const updated = await findSessionById(session.sessionId);
  await emitSessionEvent(updated, 'session.video-upgrade.requested', {
    requestedBy,
    requestedTo,
  });
  return res.json({ session: updated });
});

app.post('/calls/:sessionId/video/upgrade/respond', authGuard, async (req, res) => {
  const { accept } = req.body || {};
  const session = await findSessionById(req.params.sessionId);
  if (!session || !(await ensureSessionParticipant(session, req.user.sub))) {
    return res.status(404).json({ error: 'Session not found for participant' });
  }
  if (session.state !== 'active') {
    return res.status(409).json({ error: `Upgrade response not allowed in state ${session.state}` });
  }
  const request = session.videoUpgradeRequest;
  if (!request || request.status !== 'pending') {
    return res.status(409).json({ error: 'No pending video upgrade request' });
  }
  if (request.requestedTo !== req.user.sub) {
    return res.status(403).json({ error: 'Only requested participant can respond' });
  }

  if (accept === true) {
    const updatedAt = new Date().toISOString();
    await db.collection('call_sessions').updateOne(
      { sessionId: session.sessionId },
      {
        $set: {
          mediaMode: 'video',
          callType: 'video',
          videoEnabled: true,
          ratePerMinute: session.videoRatePerMinute,
          billingRatePerMinute: session.videoRatePerMinute,
          videoUpgradeRequest: {
            ...request,
            status: 'accepted',
            respondedAt: updatedAt,
          },
          updatedAt,
        },
      }
    );
    const updated = await findSessionById(session.sessionId);
    await emitSessionEvent(updated, 'session.video-upgrade.accepted', {
      requestedBy: request.requestedBy,
      respondedBy: req.user.sub,
      billingRatePerMinute: updated.billingRatePerMinute,
    });
    return res.json({ session: updated });
  }

  const updatedAt = new Date().toISOString();
  await db.collection('call_sessions').updateOne(
    { sessionId: session.sessionId },
    {
      $set: {
        videoUpgradeRequest: {
          ...request,
          status: 'declined',
          respondedAt: updatedAt,
        },
        updatedAt,
      },
    }
  );
  const updated = await findSessionById(session.sessionId);
  await emitSessionEvent(updated, 'session.video-upgrade.declined', {
    requestedBy: request.requestedBy,
    respondedBy: req.user.sub,
  });
  return res.json({ session: updated });
});

app.post('/calls/:sessionId/video/degrade', authGuard, async (req, res) => {
  const { reason } = req.body || {};
  const session = await findSessionById(req.params.sessionId);
  if (!session || !(await ensureSessionParticipant(session, req.user.sub))) {
    return res.status(404).json({ error: 'Session not found for participant' });
  }
  if (session.state !== 'active') {
    return res.status(409).json({ error: `Video downgrade not allowed in state ${session.state}` });
  }
  if (session.mediaMode !== 'video' && session.videoEnabled !== true) {
    return res.status(409).json({ error: 'Session is not currently in video mode' });
  }

  const updatedAt = new Date().toISOString();
  await db.collection('call_sessions').updateOne(
    { sessionId: session.sessionId },
    {
      $set: {
        mediaMode: 'audio',
        callType: 'audio',
        videoEnabled: false,
        ratePerMinute: session.audioRatePerMinute,
        billingRatePerMinute: session.audioRatePerMinute,
        videoDowngradedAt: updatedAt,
        videoDowngradeReason: reason || 'network_degradation',
        updatedAt,
      },
    }
  );
  const updated = await findSessionById(session.sessionId);
  await emitSessionEvent(updated, 'session.video-downgraded', {
    reason: updated.videoDowngradeReason,
    billingRatePerMinute: updated.billingRatePerMinute,
  });
  return res.json({ session: updated });
});

app.post('/calls/:sessionId/cancel', authGuard, callerGuard, async (req, res) => {
  const session = await findSessionById(req.params.sessionId);
  if (!session || session.callerId !== req.user.sub) {
    return res.status(404).json({ error: 'Session not found for caller' });
  }
  if (!['initiated', 'ringing'].includes(session.state)) {
    return res.status(409).json({ error: `Cannot cancel in state ${session.state}` });
  }
  const ended = await transitionSession(session, 'ended', {
    endedAt: new Date().toISOString(),
    terminationReason: 'caller_cancelled',
    preAuthReleased: true,
    cleanup: {
      signalingReleased: true,
      mediaLocksReleased: true,
    },
  });
  return res.json({ session: ended });
});

app.post('/calls/:sessionId/end', authGuard, async (req, res) => {
  const session = await findSessionById(req.params.sessionId);
  if (!session || !(await ensureSessionParticipant(session, req.user.sub))) {
    return res.status(404).json({ error: 'Session not found for participant' });
  }
  if (!['active', 'ringing'].includes(session.state)) {
    return res.status(409).json({ error: `Cannot end in state ${session.state}` });
  }
  const reason = req.user.sub === session.hostId ? 'host_ended' : 'caller_ended';
  const ended = await transitionSession(session, 'ended', {
    endedAt: new Date().toISOString(),
    terminationReason: reason,
    reconnecting: false,
    reconnectDeadlineAt: null,
    cleanup: {
      signalingReleased: true,
      mediaLocksReleased: true,
    },
  });

  dispatchPushNotification({
    recipientUserIds: [ended.callerId, ended.hostId],
    eventType: ended.terminationReason === 'balance_depleted' ? 'low_balance_call_ended' : 'call_ended',
    title: 'Call ended',
    body: ended.terminationReason === 'balance_depleted' ? 'Call ended due to low balance' : 'Call has ended',
    data: {
      sessionId: ended.sessionId,
      callType: ended.callType,
      hostId: ended.hostId,
      callerId: ended.callerId,
      terminationReason: ended.terminationReason,
    },
  }).catch((error) => {
    console.error('call ended push dispatch failed', {
      sessionId: ended.sessionId,
      error: error.message,
    });
  });

  return res.json({ session: ended });
});

app.post('/calls/:sessionId/reconnect/start', authGuard, async (req, res) => {
  const session = await findSessionById(req.params.sessionId);
  if (!session || !(await ensureSessionParticipant(session, req.user.sub))) {
    return res.status(404).json({ error: 'Session not found for participant' });
  }
  if (session.state !== 'active') {
    return res.status(409).json({ error: `Reconnect not allowed in state ${session.state}` });
  }

  const deadline = new Date(Date.now() + reconnectTimeoutSeconds * 1000).toISOString();
  await db.collection('call_sessions').updateOne(
    { sessionId: session.sessionId },
    {
      $set: {
        reconnecting: true,
        reconnectStartedAt: new Date().toISOString(),
        reconnectDeadlineAt: deadline,
        updatedAt: new Date().toISOString(),
      },
    }
  );
  const updated = await findSessionById(session.sessionId);
  await emitSessionEvent(updated, 'session.reconnecting', {
    reconnectDeadlineAt: deadline,
  });
  return res.json({ session: updated });
});

app.post('/calls/:sessionId/reconnect/complete', authGuard, async (req, res) => {
  const session = await findSessionById(req.params.sessionId);
  if (!session || !(await ensureSessionParticipant(session, req.user.sub))) {
    return res.status(404).json({ error: 'Session not found for participant' });
  }
  if (session.state !== 'active') {
    return res.status(409).json({ error: `Reconnect completion not allowed in state ${session.state}` });
  }

  await db.collection('call_sessions').updateOne(
    { sessionId: session.sessionId },
    {
      $set: {
        reconnecting: false,
        reconnectCompletedAt: new Date().toISOString(),
        reconnectDeadlineAt: null,
        updatedAt: new Date().toISOString(),
      },
    }
  );
  const updated = await findSessionById(session.sessionId);
  await emitSessionEvent(updated, 'session.reconnected', {});
  return res.json({ session: updated });
});

app.get('/calls/:sessionId', authGuard, async (req, res) => {
  const session = await findSessionById(req.params.sessionId);
  if (!session || !(await ensureSessionParticipant(session, req.user.sub))) {
    return res.status(404).json({ error: 'Session not found for participant' });
  }
  return res.json({ session });
});

app.get('/calls/:sessionId/summary', authGuard, async (req, res) => {
  const session = await findSessionById(req.params.sessionId);
  if (!session || !(await ensureSessionParticipant(session, req.user.sub))) {
    return res.status(404).json({ error: 'Session not found for participant' });
  }

  const ledger = await db.collection('call_ledger').findOne({ sessionId: session.sessionId });
  if (!ledger) {
    return res.json({
      summary: {
        sessionId: session.sessionId,
        status: session.state === 'active' ? 'in_progress' : 'pending',
        billedMinutes: 0,
        settledCallerDebit: 0,
        settledHostCredit: 0,
        settledPlatformCut: 0,
        durationSeconds: 0,
        preAuthLockedAmount: Number(session.preAuthLockedAmount || 0),
        preAuthReleased: session.preAuthReleased === true,
        heldAmount: Number(session.preAuthLockedAmount || 0),
        forceEndedForLowBalance: false,
        terminationReason: session.terminationReason || null,
      },
    });
  }

  return res.json({
    summary: {
      sessionId: session.sessionId,
      status: ledger.status,
      billedMinutes: Number(ledger.billedMinutes || 0),
      settledCallerDebit: Number(Number(ledger.settledCallerDebit || 0).toFixed(2)),
      settledHostCredit: Number(Number(ledger.settledHostCredit || 0).toFixed(2)),
      settledPlatformCut: Number(Number(ledger.settledPlatformCut || 0).toFixed(2)),
      durationSeconds: Number(ledger.durationSeconds || 0),
      preAuthLockedAmount: Number(Number(ledger.preAuthLockedAmount || 0).toFixed(2)),
      preAuthReleased: ledger.preAuthReleased === true,
      heldAmount: Number(Number(ledger.heldAmount || 0).toFixed(2)),
      forceEndedForLowBalance: ledger.forceEndedForLowBalance === true,
      terminationReason: ledger.finalTerminationReason || session.terminationReason || null,
    },
  });
});

app.get('/calls/active/me', authGuard, async (req, res) => {
  const userId = req.user.sub;
  const sessions = await db
    .collection('call_sessions')
    .find({
      state: { $in: ACTIVE_STATES },
      $or: [{ callerId: userId }, { hostId: userId }],
    })
    .sort({ initiatedAt: -1 })
    .toArray();
  return res.json({ sessions });
});

app.post('/calls/rtc/token', authGuard, (req, res) => {
  const { sessionId, channelName, callType } = req.body || {};
  if (!sessionId || !channelName || !callType) {
    return res.status(400).json({ error: 'sessionId, channelName, and callType are required' });
  }
  if (!['audio', 'video'].includes(callType)) {
    return res.status(400).json({ error: 'callType must be audio or video' });
  }

  return findSessionById(sessionId).then((session) => {
    if (!session || ![session.callerId, session.hostId].includes(req.user.sub)) {
      return res.status(404).json({ error: 'Session not found for participant' });
    }
    if (!['ringing', 'active'].includes(session.state)) {
      return res.status(409).json({ error: `Cannot issue RTC token for state ${session.state}` });
    }

    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = issuedAt + rtcTtlSeconds;
    const rtcToken = signRtcToken({
      sessionId,
      channelName,
      callType,
      uid: req.user.sub,
      role: req.user.role,
    });

    return res.json({
      sessionId,
      channelName,
      rtcToken,
      issuedAt,
      expiresAt,
      ttlSeconds: rtcTtlSeconds,
    });
  });
});

app.post('/calls/rtc/token/refresh', authGuard, (req, res) => {
  const { sessionId, channelName, callType } = req.body || {};
  if (!sessionId || !channelName || !callType) {
    return res.status(400).json({ error: 'sessionId, channelName, and callType are required' });
  }
  if (!['audio', 'video'].includes(callType)) {
    return res.status(400).json({ error: 'callType must be audio or video' });
  }

  return findSessionById(sessionId).then((session) => {
    if (!session || ![session.callerId, session.hostId].includes(req.user.sub)) {
      return res.status(404).json({ error: 'Session not found for participant' });
    }
    if (!['ringing', 'active'].includes(session.state)) {
      return res.status(409).json({ error: `Cannot refresh RTC token for state ${session.state}` });
    }

    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = issuedAt + rtcTtlSeconds;
    const rtcToken = signRtcToken({
      sessionId,
      channelName,
      callType,
      uid: req.user.sub,
      role: req.user.role,
    });

    return res.json({
      sessionId,
      channelName,
      rtcToken,
      issuedAt,
      expiresAt,
      ttlSeconds: rtcTtlSeconds,
      rotated: true,
    });
  });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error('Missing token'));
  }
  try {
    socket.data.user = jwt.verify(token, accessSecret);
    return next();
  } catch (error) {
    return next(new Error('Invalid token'));
  }
});

io.on('connection', (socket) => {
  const userId = socket.data.user.sub;
  socket.join(`user:${userId}`);
  socket.on('call:join-session', ({ sessionId }) => {
    if (!sessionId) {
      return;
    }
    socket.join(`session:${sessionId}`);
  });
  socket.on('call:leave-session', ({ sessionId }) => {
    if (!sessionId) {
      return;
    }
    socket.leave(`session:${sessionId}`);
  });
});

const port = Number(process.env.PORT || 3000);
mongoClient
  .connect()
  .then(() => {
    db = mongoClient.db();
    return Promise.all([
      db.collection('call_sessions').createIndex({ sessionId: 1 }, { unique: true }),
      db.collection('call_sessions').createIndex({ callerId: 1, state: 1 }),
      db.collection('call_sessions').createIndex({ hostId: 1, state: 1 }),
      db.collection('call_sessions').createIndex(
        { callerId: 1 },
        {
          unique: true,
          partialFilterExpression: { state: { $in: ACTIVE_STATES } },
          name: 'uniq_caller_active_session',
        }
      ),
      db.collection('call_sessions').createIndex(
        { hostId: 1 },
        {
          unique: true,
          partialFilterExpression: { state: { $in: ACTIVE_STATES } },
          name: 'uniq_host_active_session',
        }
      ),
      db.collection('call_sessions').createIndex({ state: 1, expiresAt: 1 }),
      db.collection('call_sessions').createIndex({ state: 1, reconnecting: 1, reconnectDeadlineAt: 1 }),
      db.collection('call_initiation_keys').createIndex({ callerId: 1, idempotencyKey: 1 }, { unique: true }),
      db.collection('call_events').createIndex({ sessionId: 1, occurredAt: 1 }),
      db.collection('user_blocks').createIndex({ blockerId: 1, blockedId: 1 }, { unique: true }),
      db.collection('call_initiation_attempts').createIndex({ callerId: 1, createdAt: -1 }),
      db.collection('call_initiation_attempts').createIndex({ callerId: 1, hostId: 1, createdAt: -1 }),
    ]);
  })
  .then(() => {
    setInterval(() => {
      autoExpireRingingSessions().catch((error) => {
        console.error('autoExpireRingingSessions failed', error);
      });
      autoExpireReconnectSessions().catch((error) => {
        console.error('autoExpireReconnectSessions failed', error);
      });
      autoForceEndRequestedSessions().catch((error) => {
        console.error('autoForceEndRequestedSessions failed', error);
      });
    }, 5000);

    httpServer.listen(port, () => {
      console.log(`${process.env.SERVICE_NAME || 'call-service'} listening on ${port}`);
    });
  })
  .catch((error) => {
    console.error('call-service failed to initialize', error);
    process.exit(1);
  });
