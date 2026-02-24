const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { MongoClient } = require('mongodb');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const accessSecret = process.env.JWT_ACCESS_SECRET;
const mongoUrl = process.env.MONGO_URL;
const platformCutPercent = Number(process.env.PLATFORM_CUT_PERCENT || 30);
const billingTickSeconds = Number(process.env.BILLING_TICK_SECONDS || 5);
const internalBillingKey = process.env.INTERNAL_BILLING_KEY;

if (!accessSecret) {
  throw new Error('Missing JWT_ACCESS_SECRET for billing-service');
}
if (!mongoUrl) {
  throw new Error('Missing MONGO_URL for billing-service');
}
if (!internalBillingKey) {
  throw new Error('Missing INTERNAL_BILLING_KEY for billing-service');
}
if (!Number.isFinite(platformCutPercent) || platformCutPercent < 0 || platformCutPercent >= 100) {
  throw new Error('PLATFORM_CUT_PERCENT must be a number between 0 and 99.99');
}

const mongoClient = new MongoClient(mongoUrl);
let db;

const creditPackages = [
  { packageId: 'pkg_100', amount: 100, priceLabel: 'Mock ₹99' },
  { packageId: 'pkg_300', amount: 300, priceLabel: 'Mock ₹249' },
  { packageId: 'pkg_700', amount: 700, priceLabel: 'Mock ₹499' },
];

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

function internalGuard(req, res, next) {
  const provided = req.headers['x-internal-billing-key'];
  if (provided !== internalBillingKey) {
    return res.status(401).json({ error: 'Unauthorized internal request' });
  }
  return next();
}

async function getCallerBalance(callerId) {
  const wallet = await db.collection('wallets').findOne({ userId: callerId, role: 'caller' });
  return wallet?.creditBalance ?? 0;
}

async function ensureCallerWallet(user) {
  await db.collection('wallets').updateOne(
    { userId: user.sub },
    {
      $setOnInsert: {
        userId: user.sub,
        role: 'caller',
        creditBalance: 0,
        updatedAt: new Date().toISOString(),
      },
    },
    { upsert: true }
  );
}

async function ensureWallet({ userId, role }) {
  const nowIso = new Date().toISOString();
  const baseInsert =
    role === 'host'
      ? {
          userId,
          role,
          earningsBalance: 0,
          updatedAt: nowIso,
        }
      : {
          userId,
          role,
          creditBalance: 0,
          updatedAt: nowIso,
        };

  await db.collection('wallets').updateOne(
    { userId, role },
    {
      $setOnInsert: baseInsert,
    },
    { upsert: true }
  );

  if (role === 'host') {
    await db.collection('wallets').updateOne(
      {
        userId,
        role,
        earningsBalance: { $exists: false },
      },
      {
        $set: {
          earningsBalance: 0,
          updatedAt: nowIso,
        },
      }
    );
  }
}

function money2(value) {
  return Number(Number(value || 0).toFixed(2));
}

async function getOrCreateCallLedger({ sessionId, callerId, hostId }) {
  const existing = await db.collection('call_ledger').findOne({ sessionId });
  if (existing) {
    return existing;
  }
  const base = {
    sessionId,
    callerId,
    hostId,
    preAuthLockedAmount: 0,
    preAuthReleased: false,
    heldAmount: 0,
    billedMinutes: 0,
    settledCallerDebit: 0,
    settledHostCredit: 0,
    settledPlatformCut: 0,
    forceEndedForLowBalance: false,
    status: 'initialized',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await db.collection('call_ledger').insertOne(base);
  return base;
}

async function settleMinuteForSession(session, minuteIndex) {
  const sessionId = session.sessionId;
  const ledger = await getOrCreateCallLedger({
    sessionId,
    callerId: session.callerId,
    hostId: session.hostId,
  });
  if (ledger.status === 'settled') {
    return { processed: false, reason: 'already_settled' };
  }

  const eventKey = `${sessionId}:${minuteIndex}`;
  try {
    await db.collection('call_billing_events').insertOne({
      eventKey,
      sessionId,
      minuteIndex,
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    if (error.code === 11000) {
      return { processed: false, reason: 'duplicate_minute' };
    }
    throw error;
  }

  const rawRate = Number(session.billingRatePerMinute || session.ratePerMinute || 0);
  const rate = money2(rawRate);
  if (!Number.isFinite(rate) || rate <= 0) {
    await db.collection('call_ledger').updateOne(
      { sessionId },
      {
        $set: {
          status: 'ended_invalid_rate',
          updatedAt: new Date().toISOString(),
        },
      }
    );
    await db.collection('call_sessions').updateOne(
      { sessionId },
      {
        $set: {
          forceEndRequested: true,
          forceEndReason: 'invalid_rate',
          forceEndRequestedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      }
    );
    return { processed: false, reason: 'invalid_rate' };
  }

  const currentLedger = await db.collection('call_ledger').findOne({ sessionId });
  const heldAmount = money2(currentLedger?.heldAmount || 0);
  const consumeFromHeld = money2(Math.min(heldAmount, rate));
  const remainingCharge = money2(rate - consumeFromHeld);

  if (remainingCharge > 0) {
    const debitResult = await db.collection('wallets').updateOne(
      { userId: session.callerId, role: 'caller', creditBalance: { $gte: remainingCharge } },
      {
        $inc: { creditBalance: -remainingCharge },
        $set: { updatedAt: new Date().toISOString() },
      }
    );
    if (!debitResult.modifiedCount) {
      await db.collection('call_ledger').updateOne(
        { sessionId },
        {
          $set: {
            status: 'ended_insufficient_balance',
            forceEndedForLowBalance: true,
            updatedAt: new Date().toISOString(),
          },
        }
      );
      await db.collection('call_sessions').updateOne(
        { sessionId },
        {
          $set: {
            forceEndRequested: true,
            forceEndReason: 'balance_depleted',
            forceEndRequestedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        }
      );
      return { processed: false, reason: 'insufficient_balance' };
    }
  }

  const hostCredit = money2(rate * (1 - platformCutPercent / 100));
  const platformCut = money2(rate - hostCredit);

  await ensureWallet({ userId: session.hostId, role: 'host' });
  await db.collection('wallets').updateOne(
    { userId: session.hostId, role: 'host' },
    {
      $inc: { earningsBalance: hostCredit },
      $set: { updatedAt: new Date().toISOString() },
    }
  );

  await db.collection('transactions').insertMany([
    {
      transactionId: uuidv4(),
      userId: session.callerId,
      type: 'call_minute_debit',
      amount: -rate,
      metadata: {
        sessionId,
        minuteIndex,
        usedHeldAmount: consumeFromHeld,
        walletDebitAmount: remainingCharge,
        billingRatePerMinute: rate,
      },
      createdAt: new Date().toISOString(),
    },
    {
      transactionId: uuidv4(),
      userId: session.hostId,
      type: 'call_minute_credit',
      amount: hostCredit,
      metadata: {
        sessionId,
        minuteIndex,
        billingRatePerMinute: rate,
      },
      createdAt: new Date().toISOString(),
    },
    {
      transactionId: uuidv4(),
      userId: 'platform',
      type: 'call_minute_platform_cut',
      amount: platformCut,
      metadata: {
        sessionId,
        minuteIndex,
        billingRatePerMinute: rate,
      },
      createdAt: new Date().toISOString(),
    },
  ]);

  await db.collection('call_ledger').updateOne(
    { sessionId },
    {
      $inc: {
        billedMinutes: 1,
        settledCallerDebit: rate,
        settledHostCredit: hostCredit,
        settledPlatformCut: platformCut,
        heldAmount: -consumeFromHeld,
      },
      $set: {
        status: 'active_billing',
        updatedAt: new Date().toISOString(),
      },
    }
  );

  return { processed: true, rate, minuteIndex };
}

async function releaseHeldAmount({ sessionId, reason }) {
  const ledger = await db.collection('call_ledger').findOne({ sessionId });
  if (!ledger) {
    return { releasedAmount: 0, missingLedger: true };
  }
  if (ledger.preAuthReleased === true) {
    return { releasedAmount: 0, alreadyReleased: true };
  }

  const heldAmount = money2(ledger.heldAmount || 0);
  if (heldAmount > 0) {
    await db.collection('wallets').updateOne(
      { userId: ledger.callerId, role: 'caller' },
      {
        $inc: { creditBalance: heldAmount },
        $set: { updatedAt: new Date().toISOString() },
      }
    );
    await db.collection('transactions').insertOne({
      transactionId: uuidv4(),
      userId: ledger.callerId,
      type: 'call_preauth_release',
      amount: heldAmount,
      metadata: {
        sessionId,
        reason,
      },
      createdAt: new Date().toISOString(),
    });
  }

  await db.collection('call_ledger').updateOne(
    { sessionId },
    {
      $set: {
        preAuthReleased: true,
        heldAmount: 0,
        updatedAt: new Date().toISOString(),
      },
    }
  );

  return { releasedAmount: heldAmount, alreadyReleased: false };
}

async function reconcileEndedSessions() {
  const endedSessions = await db
    .collection('call_sessions')
    .find({
      state: { $in: ['ended', 'expired'] },
      answeredAt: { $exists: true },
    })
    .sort({ updatedAt: -1 })
    .limit(100)
    .toArray();

  for (const session of endedSessions) {
    const ledger = await db.collection('call_ledger').findOne({ sessionId: session.sessionId });
    if (!ledger || ledger.status === 'settled') {
      continue;
    }
    await releaseHeldAmount({
      sessionId: session.sessionId,
      reason: session.terminationReason || session.state,
    });

    const answeredAt = Date.parse(session.answeredAt || session.initiatedAt || session.updatedAt);
    const endedAt = Date.parse(session.endedAt || session.updatedAt);
    const durationSeconds =
      Number.isFinite(answeredAt) && Number.isFinite(endedAt) && endedAt > answeredAt
        ? Math.floor((endedAt - answeredAt) / 1000)
        : 0;

    await db.collection('call_ledger').updateOne(
      { sessionId: session.sessionId },
      {
        $set: {
          status: 'settled',
          settledAt: new Date().toISOString(),
          finalTerminationReason: session.terminationReason || session.state,
          durationSeconds,
          updatedAt: new Date().toISOString(),
        },
      }
    );
  }
}

async function runBillingTick() {
  const activeSessions = await db
    .collection('call_sessions')
    .find({
      state: 'active',
      answeredAt: { $exists: true },
    })
    .toArray();

  const now = Date.now();
  for (const session of activeSessions) {
    const answeredAtMs = Date.parse(session.answeredAt || session.updatedAt);
    if (!Number.isFinite(answeredAtMs)) {
      continue;
    }
    const elapsedMinutes = Math.floor((now - answeredAtMs) / 60000);
    if (elapsedMinutes <= 0) {
      continue;
    }

    const ledger = await getOrCreateCallLedger({
      sessionId: session.sessionId,
      callerId: session.callerId,
      hostId: session.hostId,
    });
    if ((ledger.status || '').startsWith('ended_') || ledger.status === 'settled') {
      continue;
    }

    let minute = Number(ledger.billedMinutes || 0);
    while (minute < elapsedMinutes) {
      const result = await settleMinuteForSession(session, minute);
      if (result.reason === 'insufficient_balance' || result.reason === 'invalid_rate') {
        break;
      }
      minute += 1;
    }
  }

  await reconcileEndedSessions();
}

function resolveRequiredAmount({ hostProfile, interactionType }) {
  const rates = hostProfile?.rates || {};
  if (interactionType === 'audio') {
    return Number(rates.audioPerMinute || 0);
  }
  if (interactionType === 'video') {
    return Number(rates.videoPerMinute || 0);
  }
  if (interactionType === 'text') {
    return Number(rates.textPerMessage || 0);
  }
  return 0;
}

app.get('/health', (req, res) => {
  res.json({
    service: process.env.SERVICE_NAME || 'billing-service',
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.get('/billing/packages', authGuard, callerGuard, (req, res) => {
  return res.json({
    packages: creditPackages,
  });
});

app.post('/billing/purchase', authGuard, callerGuard, async (req, res) => {
  const { packageId } = req.body || {};
  const selectedPackage = creditPackages.find((item) => item.packageId === packageId);
  if (!selectedPackage) {
    return res.status(400).json({ error: 'Invalid packageId' });
  }

  await ensureCallerWallet(req.user);
  await db.collection('wallets').updateOne(
    { userId: req.user.sub, role: 'caller' },
    {
      $inc: { creditBalance: selectedPackage.amount },
      $set: { updatedAt: new Date().toISOString() },
    }
  );
  await db.collection('transactions').insertOne({
    transactionId: uuidv4(),
    userId: req.user.sub,
    type: 'credit_purchase',
    amount: selectedPackage.amount,
    metadata: {
      packageId: selectedPackage.packageId,
      priceLabel: selectedPackage.priceLabel,
      source: 'billing-service',
    },
    createdAt: new Date().toISOString(),
  });

  const creditBalance = await getCallerBalance(req.user.sub);
  return res.json({
    success: true,
    purchased: selectedPackage,
    creditBalance,
  });
});

app.post('/billing/eligibility/check', authGuard, callerGuard, async (req, res) => {
  const { hostId, interactionType } = req.body || {};
  if (!hostId || !interactionType) {
    return res.status(400).json({ error: 'hostId and interactionType are required' });
  }
  if (!['text', 'audio', 'video'].includes(interactionType)) {
    return res.status(400).json({ error: 'interactionType must be text, audio, or video' });
  }

  const host = await db.collection('profiles').findOne({ userId: hostId, role: 'host' });
  if (!host) {
    return res.status(404).json({ error: 'Host not found' });
  }

  await ensureCallerWallet(req.user);
  const creditBalance = await getCallerBalance(req.user.sub);
  const requiredAmount = resolveRequiredAmount({ hostProfile: host, interactionType });
  if (requiredAmount <= 0) {
    return res.status(400).json({
      error: 'Host rate not configured for this interaction',
      interactionType,
    });
  }

  const eligible = creditBalance >= requiredAmount;
  return res.json({
    eligible,
    interactionType,
    hostId,
    creditBalance,
    requiredAmount,
    shortfall: eligible ? 0 : requiredAmount - creditBalance,
    message: eligible
      ? 'Sufficient balance available'
      : 'Insufficient balance. Please top up before initiating interaction.',
  });
});

app.post('/internal/calls/preauth/lock', internalGuard, async (req, res) => {
  const { sessionId, callerId, hostId, billingRatePerMinute } = req.body || {};
  if (!sessionId || !callerId || !hostId || !billingRatePerMinute) {
    return res.status(400).json({ error: 'sessionId, callerId, hostId, billingRatePerMinute are required' });
  }

  const rate = money2(Number(billingRatePerMinute));
  if (!Number.isFinite(rate) || rate <= 0) {
    return res.status(400).json({ error: 'billingRatePerMinute must be > 0' });
  }

  const existing = await db.collection('call_ledger').findOne({ sessionId });
  if (existing && existing.preAuthLockedAmount > 0) {
    return res.json({
      locked: true,
      duplicate: true,
      preAuthLockedAmount: existing.preAuthLockedAmount,
      heldAmount: existing.heldAmount,
    });
  }

  await ensureWallet({ userId: callerId, role: 'caller' });
  await ensureWallet({ userId: hostId, role: 'host' });

  const debit = await db.collection('wallets').updateOne(
    { userId: callerId, role: 'caller', creditBalance: { $gte: rate } },
    {
      $inc: { creditBalance: -rate },
      $set: { updatedAt: new Date().toISOString() },
    }
  );
  if (!debit.modifiedCount) {
    const wallet = await db.collection('wallets').findOne({ userId: callerId, role: 'caller' });
    return res.status(402).json({
      error: 'Insufficient balance for pre-auth lock',
      requiredAmount: rate,
      currentBalance: Number(wallet?.creditBalance || 0),
    });
  }

  await db.collection('call_ledger').updateOne(
    { sessionId },
    {
      $set: {
        sessionId,
        callerId,
        hostId,
        preAuthLockedAmount: rate,
        preAuthReleased: false,
        heldAmount: rate,
        billedMinutes: 0,
        settledCallerDebit: 0,
        settledHostCredit: 0,
        settledPlatformCut: 0,
        forceEndedForLowBalance: false,
        status: 'locked',
        updatedAt: new Date().toISOString(),
      },
      $setOnInsert: {
        createdAt: new Date().toISOString(),
      },
    },
    { upsert: true }
  );

  await db.collection('transactions').insertOne({
    transactionId: uuidv4(),
    userId: callerId,
    type: 'call_preauth_lock',
    amount: -rate,
    metadata: {
      sessionId,
      billingRatePerMinute: rate,
    },
    createdAt: new Date().toISOString(),
  });

  return res.status(201).json({
    locked: true,
    preAuthLockedAmount: rate,
    heldAmount: rate,
  });
});

app.post('/internal/calls/preauth/release', internalGuard, async (req, res) => {
  const { sessionId, reason } = req.body || {};
  if (!sessionId) {
    return res.status(400).json({ error: 'sessionId is required' });
  }
  const result = await releaseHeldAmount({ sessionId, reason: reason || 'call_ended' });
  return res.json({
    sessionId,
    released: true,
    ...result,
  });
});

app.get('/billing/calls/:sessionId/summary', authGuard, async (req, res) => {
  const sessionId = req.params.sessionId;
  const session = await db.collection('call_sessions').findOne({ sessionId });
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }
  if (![session.callerId, session.hostId].includes(req.user.sub)) {
    return res.status(403).json({ error: 'Forbidden for this session' });
  }

  const ledger = await db.collection('call_ledger').findOne({ sessionId });
  if (!ledger) {
    return res.json({
      sessionId,
      status: 'pending',
      billedMinutes: 0,
      settledCallerDebit: 0,
      settledHostCredit: 0,
      settledPlatformCut: 0,
      durationSeconds: 0,
      terminationReason: session.terminationReason || null,
    });
  }

  return res.json({
    sessionId,
    status: ledger.status,
    billedMinutes: Number(ledger.billedMinutes || 0),
    settledCallerDebit: money2(ledger.settledCallerDebit || 0),
    settledHostCredit: money2(ledger.settledHostCredit || 0),
    settledPlatformCut: money2(ledger.settledPlatformCut || 0),
    durationSeconds: Number(ledger.durationSeconds || 0),
    preAuthLockedAmount: money2(ledger.preAuthLockedAmount || 0),
    preAuthReleased: ledger.preAuthReleased === true,
    heldAmount: money2(ledger.heldAmount || 0),
    forceEndedForLowBalance: ledger.forceEndedForLowBalance === true,
    terminationReason: ledger.finalTerminationReason || session.terminationReason || null,
  });
});

const port = Number(process.env.PORT || 3000);
mongoClient
  .connect()
  .then(() => {
    db = mongoClient.db();
    return Promise.all([
      db.collection('wallets').createIndex({ userId: 1, role: 1 }, { unique: true }),
      db.collection('transactions').createIndex({ userId: 1, createdAt: -1 }),
      db.collection('call_ledger').createIndex({ sessionId: 1 }, { unique: true }),
      db.collection('call_billing_events').createIndex({ eventKey: 1 }, { unique: true }),
      db.collection('call_billing_events').createIndex({ sessionId: 1, minuteIndex: 1 }),
      db.collection('call_sessions').createIndex({ state: 1, answeredAt: 1 }),
    ]);
  })
  .then(() => {
    setInterval(() => {
      runBillingTick().catch((error) => {
        console.error('runBillingTick failed', error);
      });
    }, Math.max(1000, billingTickSeconds * 1000));

    app.listen(port, () => {
      console.log(`${process.env.SERVICE_NAME || 'billing-service'} listening on ${port}`);
    });
  })
  .catch((error) => {
    console.error('billing-service failed to initialize', error);
    process.exit(1);
  });
