const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { MongoClient } = require('mongodb');
const { v4: uuidv4 } = require('uuid');
const { createPushProviderDispatcher } = require('./push_providers');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const accessSecret = process.env.JWT_ACCESS_SECRET;
const mongoUrl = process.env.MONGO_URL;
const internalNotificationKey = process.env.INTERNAL_NOTIFICATION_KEY;
const authServiceUrl = process.env.AUTH_SERVICE_URL;
const fcmServerKey = process.env.FCM_SERVER_KEY || '';
const pushProviderMode = process.env.PUSH_PROVIDER_MODE || 'fcm';
const apnsProviderEnabled = process.env.APNS_PROVIDER_ENABLED || 'false';
const apnsTeamId = process.env.APNS_TEAM_ID || '';
const apnsKeyId = process.env.APNS_KEY_ID || '';
const apnsBundleId = process.env.APNS_BUNDLE_ID || '';
const apnsAuthKeyBase64 = process.env.APNS_AUTH_KEY_BASE64 || '';
const apnsUseSandbox = process.env.APNS_USE_SANDBOX || 'false';
const pushWorkerIntervalSeconds = Number(process.env.PUSH_WORKER_INTERVAL_SECONDS || 3);
const maxPushRetryAttempts = Number(process.env.MAX_PUSH_RETRY_ATTEMPTS || 4);
const pushRetryBaseSeconds = Number(process.env.PUSH_RETRY_BASE_SECONDS || 15);
const retentionIntervalSeconds = Number(process.env.RETENTION_INTERVAL_SECONDS || 3600);
const retentionDaysFailures = Number(process.env.RETENTION_DAYS_FAILURES || 30);
const retentionDaysRequeueAudit = Number(process.env.RETENTION_DAYS_REQUEUE_AUDIT || 60);
const retentionDaysSecurityEvents = Number(process.env.RETENTION_DAYS_SECURITY_EVENTS || 30);

if (!accessSecret) {
  throw new Error('Missing JWT_ACCESS_SECRET for notification-service');
}
if (!mongoUrl) {
  throw new Error('Missing MONGO_URL for notification-service');
}
if (!internalNotificationKey) {
  throw new Error('Missing INTERNAL_NOTIFICATION_KEY for notification-service');
}
if (!authServiceUrl) {
  throw new Error('Missing AUTH_SERVICE_URL for notification-service');
}
if (!Number.isFinite(maxPushRetryAttempts) || maxPushRetryAttempts < 1) {
  throw new Error('MAX_PUSH_RETRY_ATTEMPTS must be >= 1');
}
if (!Number.isFinite(pushRetryBaseSeconds) || pushRetryBaseSeconds < 1) {
  throw new Error('PUSH_RETRY_BASE_SECONDS must be >= 1');
}
if (!Number.isFinite(retentionIntervalSeconds) || retentionIntervalSeconds < 60) {
  throw new Error('RETENTION_INTERVAL_SECONDS must be >= 60');
}

const mongoClient = new MongoClient(mongoUrl);
let db;
const providerDispatcher = createPushProviderDispatcher({
  providerMode: pushProviderMode,
  fcmServerKey,
  apnsProviderEnabled,
  apnsTeamId,
  apnsKeyId,
  apnsBundleId,
  apnsAuthKeyBase64,
  apnsUseSandbox,
});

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

function internalGuard(req, res, next) {
  const provided = req.headers['x-internal-notification-key'];
  if (provided !== internalNotificationKey) {
    return res.status(401).json({ error: 'Unauthorized internal request' });
  }
  return next();
}

function getInternalActor(req) {
  const actorIdRaw = req.headers['x-actor-id'];
  const actorRoleRaw = req.headers['x-actor-role'];
  const requestIdRaw = req.headers['x-request-id'];
  return {
    actorId: typeof actorIdRaw === 'string' && actorIdRaw.trim() ? actorIdRaw.trim() : 'internal_system',
    actorRole: typeof actorRoleRaw === 'string' && actorRoleRaw.trim() ? actorRoleRaw.trim() : 'internal',
    requestId: typeof requestIdRaw === 'string' && requestIdRaw.trim() ? requestIdRaw.trim() : null,
  };
}

async function resolveUserDeviceTokens(userIds) {
  const response = await fetch(`${authServiceUrl}/internal/auth/device-tokens`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-notification-key': internalNotificationKey,
    },
    body: JSON.stringify({ userIds }),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || 'Failed to resolve device tokens');
  }
  return Array.isArray(payload.tokens) ? payload.tokens : [];
}

function computeRetryDelaySeconds(attemptNumber) {
  const exponential = pushRetryBaseSeconds * Math.pow(2, Math.max(0, attemptNumber - 1));
  return Math.min(300, Math.floor(exponential));
}

async function scheduleRetryOrDeadLetter(dispatch, summary) {
  const attemptCount = Number(dispatch.attemptCount || 0) + 1;
  const terminalFailureReason = String(summary.failureReason || 'unknown_failure');
  const forceDeadLetter = summary.forceDeadLetter === true;
  const basePatch = {
    attemptCount,
    tokenCount: Number(summary.tokenCount || 0),
    deliveredCount: Number(summary.deliveredCount || 0),
    failedCount: Number(summary.failedCount || 0),
    lastFailureReason: terminalFailureReason,
    updatedAt: new Date().toISOString(),
  };

  if (forceDeadLetter || attemptCount >= Number(dispatch.maxAttempts || maxPushRetryAttempts)) {
    await db.collection('push_dispatches').updateOne(
      { pushDispatchId: dispatch.pushDispatchId },
      {
        $set: {
          ...basePatch,
          status: 'dead_letter',
          completedAt: new Date().toISOString(),
        },
      }
    );
    await db.collection('push_dead_letters').insertOne({
      pushDispatchId: dispatch.pushDispatchId,
      eventType: dispatch.eventType,
      recipientUserIds: dispatch.recipientUserIds || [],
      failureReason: terminalFailureReason,
      attempts: attemptCount,
      tokenCount: Number(summary.tokenCount || 0),
      deliveredCount: Number(summary.deliveredCount || 0),
      failedCount: Number(summary.failedCount || 0),
      createdAt: new Date().toISOString(),
    });
    return;
  }

  const retryDelaySeconds = computeRetryDelaySeconds(attemptCount);
  const nextAttemptAt = new Date(Date.now() + retryDelaySeconds * 1000).toISOString();
  await db.collection('push_dispatches').updateOne(
    { pushDispatchId: dispatch.pushDispatchId },
    {
      $set: {
        ...basePatch,
        status: 'retry_scheduled',
        nextAttemptAt,
      },
    }
  );
}

async function processDispatch(dispatch) {
  const nowIso = new Date().toISOString();
  const claim = await db.collection('push_dispatches').updateOne(
    {
      pushDispatchId: dispatch.pushDispatchId,
      status: { $in: ['queued', 'retry_scheduled'] },
      nextAttemptAt: { $lte: nowIso },
    },
    {
      $set: {
        status: 'processing',
        processingStartedAt: nowIso,
        updatedAt: nowIso,
      },
    }
  );
  if (!claim.modifiedCount) {
    return;
  }

  let tokens = [];
  try {
    tokens = await resolveUserDeviceTokens(dispatch.recipientUserIds || []);
  } catch (error) {
    await scheduleRetryOrDeadLetter(dispatch, {
      failureReason: `token_resolution_failed:${error.message}`,
      tokenCount: 0,
      deliveredCount: 0,
      failedCount: 0,
    });
    return;
  }

  if (tokens.length === 0) {
    await db.collection('push_dispatches').updateOne(
      { pushDispatchId: dispatch.pushDispatchId },
      {
        $set: {
          status: 'no_tokens',
          tokenCount: 0,
          deliveredCount: 0,
          failedCount: 0,
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      }
    );
    return;
  }

  let deliveredCount = 0;
  let failedCount = 0;
  let retryableFailureCount = 0;
  let providerErrorExample = null;
  for (const tokenRow of tokens) {
    const sendResult = await providerDispatcher.sendToToken({
      token: tokenRow.pushToken,
      title: dispatch.title,
      body: dispatch.body,
      data: {
        ...(dispatch.data || {}),
        eventType: dispatch.eventType,
        pushDispatchId: dispatch.pushDispatchId,
      },
      priority: dispatch.priority,
    });

    if (sendResult.sent) {
      deliveredCount += 1;
      continue;
    }

    failedCount += 1;
    if (sendResult.retryable) {
      retryableFailureCount += 1;
    }
    if (!providerErrorExample && sendResult.error) {
      providerErrorExample = String(sendResult.error);
    }
    await db.collection('push_delivery_failures').insertOne({
      pushDispatchId: dispatch.pushDispatchId,
      userId: tokenRow.userId,
      deviceId: tokenRow.deviceId,
      provider: sendResult.provider || null,
      retryable: sendResult.retryable === true,
      failureReason: sendResult.error || 'provider_send_failed',
      createdAt: new Date().toISOString(),
    });
  }

  if (failedCount > 0 && deliveredCount === 0) {
    if (retryableFailureCount === 0) {
      await scheduleRetryOrDeadLetter(dispatch, {
        failureReason: providerErrorExample || 'provider_send_non_retryable',
        tokenCount: tokens.length,
        deliveredCount,
        failedCount,
        forceDeadLetter: true,
      });
      return;
    }

    await scheduleRetryOrDeadLetter(dispatch, {
      failureReason: providerErrorExample || 'provider_send_failed',
      tokenCount: tokens.length,
      deliveredCount,
      failedCount,
    });
    return;
  }

  await db.collection('push_dispatches').updateOne(
    { pushDispatchId: dispatch.pushDispatchId },
    {
      $set: {
        status: failedCount === 0 ? 'sent' : 'partial',
        attemptCount: Number(dispatch.attemptCount || 0) + 1,
        tokenCount: tokens.length,
        deliveredCount,
        failedCount,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    }
  );
}

app.get('/internal/push/providers/status', internalGuard, async (req, res) => {
  return res.json(providerDispatcher.status());
});

async function runPushWorkerTick() {
  const nowIso = new Date().toISOString();
  const queued = await db
    .collection('push_dispatches')
    .find({
      status: { $in: ['queued', 'retry_scheduled'] },
      nextAttemptAt: { $lte: nowIso },
    })
    .sort({ createdAt: 1 })
    .limit(30)
    .toArray();

  for (const dispatch of queued) {
    await processDispatch(dispatch);
  }
}

function thresholdIso(days) {
  return new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000).toISOString();
}

async function runRetentionTick() {
  const failuresBefore = thresholdIso(retentionDaysFailures);
  const requeueBefore = thresholdIso(retentionDaysRequeueAudit);
  const securityBefore = thresholdIso(retentionDaysSecurityEvents);

  const [failuresResult, requeueAuditResult, securityEventsResult] = await Promise.all([
    db.collection('push_delivery_failures').deleteMany({ createdAt: { $lt: failuresBefore } }),
    db.collection('push_requeue_audit').deleteMany({ requeuedAt: { $lt: requeueBefore } }),
    db.collection('security_events').deleteMany({ createdAt: { $lt: securityBefore } }),
  ]);

  return {
    deletedFailures: Number(failuresResult.deletedCount || 0),
    deletedRequeueAudit: Number(requeueAuditResult.deletedCount || 0),
    deletedSecurityEvents: Number(securityEventsResult.deletedCount || 0),
    ranAt: new Date().toISOString(),
  };
}

app.get('/health', (req, res) => {
  res.json({
    service: process.env.SERVICE_NAME || 'notification-service',
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.post('/security/events', authGuard, async (req, res) => {
  const { eventType, screen, metadata } = req.body || {};
  if (!eventType || !screen) {
    return res.status(400).json({ error: 'eventType and screen are required' });
  }

  const event = {
    securityEventId: uuidv4(),
    userId: req.user.sub,
    role: req.user.role,
    eventType,
    screen,
    metadata: metadata && typeof metadata === 'object' ? metadata : {},
    createdAt: new Date().toISOString(),
  };

  await db.collection('security_events').insertOne(event);
  return res.status(201).json({
    success: true,
    securityEventId: event.securityEventId,
  });
});

app.post('/internal/push/dispatch', internalGuard, async (req, res) => {
  const { recipientUserIds, eventType, title, body, data, priority } = req.body || {};
  if (!Array.isArray(recipientUserIds) || recipientUserIds.length === 0 || !eventType) {
    return res.status(400).json({ error: 'recipientUserIds (non-empty array) and eventType are required' });
  }

  const dispatch = {
    pushDispatchId: uuidv4(),
    recipientUserIds: recipientUserIds.map((id) => String(id)),
    eventType: String(eventType),
    title: title ? String(title) : null,
    body: body ? String(body) : null,
    data: data && typeof data === 'object' ? data : {},
    priority: priority ? String(priority) : 'normal',
    status: 'queued',
    attemptCount: 0,
    maxAttempts: maxPushRetryAttempts,
    nextAttemptAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };

  await db.collection('push_dispatches').insertOne(dispatch);
  return res.status(202).json({
    accepted: true,
    pushDispatchId: dispatch.pushDispatchId,
    recipientCount: dispatch.recipientUserIds.length,
  });
});

app.get('/internal/push/ops/summary', internalGuard, async (req, res) => {
  const statusCounts = await db
    .collection('push_dispatches')
    .aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();

  const totals = await db.collection('push_dispatches').aggregate([
    {
      $group: {
        _id: null,
        dispatches: { $sum: 1 },
        delivered: { $sum: '$deliveredCount' },
        failed: { $sum: '$failedCount' },
      },
    },
  ]).toArray();

  const deadLetterCount = await db.collection('push_dead_letters').countDocuments({});
  const recentFailures = await db
    .collection('push_delivery_failures')
    .find({})
    .sort({ createdAt: -1 })
    .limit(10)
    .toArray();

  return res.json({
    statusCounts: statusCounts.map((row) => ({ status: row._id, count: row.count })),
    totals: totals[0]
      ? {
          dispatches: Number(totals[0].dispatches || 0),
          delivered: Number(totals[0].delivered || 0),
          failed: Number(totals[0].failed || 0),
        }
      : {
          dispatches: 0,
          delivered: 0,
          failed: 0,
        },
    deadLetterCount,
    recentFailures,
  });
});

app.get('/internal/push/dead-letters', internalGuard, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
  const rows = await db
    .collection('push_dead_letters')
    .find({})
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();

  return res.json({
    deadLetters: rows,
  });
});

app.post('/internal/push/dead-letters/:pushDispatchId/requeue', internalGuard, async (req, res) => {
  const pushDispatchId = req.params.pushDispatchId;
  const { reason } = req.body || {};
  const actor = getInternalActor(req);
  const requeueReason = String(reason || 'manual_requeue').slice(0, 200);

  const dispatch = await db.collection('push_dispatches').findOne({ pushDispatchId });
  if (!dispatch) {
    return res.status(404).json({ error: 'Dispatch not found' });
  }
  if (dispatch.status !== 'dead_letter') {
    return res.status(409).json({ error: `Dispatch is not dead-lettered (current status: ${dispatch.status})` });
  }

  await db.collection('push_dispatches').updateOne(
    { pushDispatchId },
    {
      $set: {
        status: 'queued',
        attemptCount: 0,
        nextAttemptAt: new Date().toISOString(),
        lastRequeuedAt: new Date().toISOString(),
        lastRequeuedBy: actor.actorId,
        lastRequeueReason: requeueReason,
        updatedAt: new Date().toISOString(),
      },
      $unset: {
        completedAt: '',
        lastFailureReason: '',
      },
    }
  );

  await db.collection('push_requeue_audit').insertOne({
    requeueAuditId: uuidv4(),
    pushDispatchId,
    actorId: actor.actorId,
    actorRole: actor.actorRole,
    requestId: actor.requestId,
    reason: requeueReason,
    previousStatus: dispatch.status,
    previousAttemptCount: Number(dispatch.attemptCount || 0),
    previousLastFailureReason: dispatch.lastFailureReason || null,
    previousCompletedAt: dispatch.completedAt || null,
    requeuedAt: new Date().toISOString(),
  });

  await db.collection('push_dead_letters').deleteOne({ pushDispatchId });
  return res.json({
    requeued: true,
    pushDispatchId,
    actorId: actor.actorId,
    reason: requeueReason,
  });
});

app.get('/internal/push/requeue-audit', internalGuard, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
  const pushDispatchId = typeof req.query.pushDispatchId === 'string' ? req.query.pushDispatchId.trim() : '';
  const actorId = typeof req.query.actorId === 'string' ? req.query.actorId.trim() : '';

  const filter = {};
  if (pushDispatchId) {
    filter.pushDispatchId = pushDispatchId;
  }
  if (actorId) {
    filter.actorId = actorId;
  }

  const rows = await db
    .collection('push_requeue_audit')
    .find(filter)
    .sort({ requeuedAt: -1 })
    .limit(limit)
    .toArray();

  return res.json({
    filters: {
      pushDispatchId: pushDispatchId || null,
      actorId: actorId || null,
      limit,
    },
    rows,
  });
});

app.post('/internal/push/ops/retention/run', internalGuard, async (req, res) => {
  const result = await runRetentionTick();
  return res.json({
    success: true,
    ...result,
  });
});

const port = Number(process.env.PORT || 3000);
mongoClient
  .connect()
  .then(() => {
    db = mongoClient.db();
    return Promise.all([
      db.collection('security_events').createIndex({ userId: 1, createdAt: -1 }),
      db.collection('push_dispatches').createIndex({ createdAt: -1 }),
      db.collection('push_dispatches').createIndex({ eventType: 1, createdAt: -1 }),
      db.collection('push_dispatches').createIndex({ status: 1, createdAt: 1 }),
      db.collection('push_dispatches').createIndex({ status: 1, nextAttemptAt: 1 }),
      db.collection('push_delivery_failures').createIndex({ pushDispatchId: 1, createdAt: -1 }),
      db.collection('push_dead_letters').createIndex({ createdAt: -1 }),
      db.collection('push_dead_letters').createIndex({ pushDispatchId: 1 }, { unique: true }),
      db.collection('push_requeue_audit').createIndex({ pushDispatchId: 1, requeuedAt: -1 }),
      db.collection('push_requeue_audit').createIndex({ actorId: 1, requeuedAt: -1 }),
      db.collection('push_requeue_audit').createIndex({ requeuedAt: -1 }),
    ]);
  })
  .then(() => {
    setInterval(() => {
      runPushWorkerTick().catch((error) => {
        console.error('runPushWorkerTick failed', error);
      });
    }, Math.max(1000, pushWorkerIntervalSeconds * 1000));

    setInterval(() => {
      runRetentionTick().catch((error) => {
        console.error('runRetentionTick failed', error);
      });
    }, Math.max(60000, retentionIntervalSeconds * 1000));

    app.listen(port, () => {
      console.log(`${process.env.SERVICE_NAME || 'notification-service'} listening on ${port}`);
    });
  })
  .catch((error) => {
    console.error('notification-service failed to initialize', error);
    process.exit(1);
  });
