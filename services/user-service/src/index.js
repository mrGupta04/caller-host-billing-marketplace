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

if (!accessSecret) {
  throw new Error('Missing JWT_ACCESS_SECRET for user-service');
}
if (!mongoUrl) {
  throw new Error('Missing MONGO_URL for user-service');
}

const mongoClient = new MongoClient(mongoUrl);
let db;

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

function assertHost(req, res) {
  if (req.user.role !== 'host') {
    res.status(403).json({ error: 'Host role required' });
    return false;
  }
  return true;
}

function assertCaller(req, res) {
  if (req.user.role !== 'caller') {
    res.status(403).json({ error: 'Caller role required' });
    return false;
  }
  return true;
}

async function ensureBaseDocuments({ userId, role, email, displayName }) {
  const profiles = db.collection('profiles');
  const wallets = db.collection('wallets');
  const existingProfile = await profiles.findOne({ userId });
  if (!existingProfile) {
    await profiles.insertOne({
      userId,
      role,
      email,
      displayName,
      photoUrl: null,
      bio: null,
      availability: role === 'host' ? 'offline' : null,
      rates:
        role === 'host'
          ? {
              audioPerMinute: null,
              videoPerMinute: null,
              textPerMessage: null,
            }
          : null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  const existingWallet = await wallets.findOne({ userId });
  if (!existingWallet) {
    await wallets.insertOne({
      userId,
      role,
      creditBalance: role === 'caller' ? 0 : null,
      earningsBalance: role === 'host' ? 0 : null,
      updatedAt: new Date().toISOString(),
    });
  }
}

app.get('/health', (req, res) => {
  res.json({
    service: process.env.SERVICE_NAME || 'user-service',
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.get('/profiles/me', authGuard, async (req, res) => {
  await ensureBaseDocuments({
    userId: req.user.sub,
    role: req.user.role,
    email: req.user.email,
    displayName: req.user.displayName,
  });
  const profile = await db.collection('profiles').findOne({ userId: req.user.sub });
  return res.json({ profile });
});

app.put('/profiles/me', authGuard, async (req, res) => {
  await ensureBaseDocuments({
    userId: req.user.sub,
    role: req.user.role,
    email: req.user.email,
    displayName: req.user.displayName,
  });

  const { displayName, photoUrl, bio } = req.body || {};
  const updateDoc = {
    updatedAt: new Date().toISOString(),
  };
  if (displayName !== undefined) {
    updateDoc.displayName = String(displayName);
  }
  if (photoUrl !== undefined) {
    updateDoc.photoUrl = photoUrl ? String(photoUrl) : null;
  }
  if (bio !== undefined) {
    updateDoc.bio = bio ? String(bio) : null;
  }

  if (req.user.role === 'host') {
    const { availability, rates } = req.body || {};
    if (availability !== undefined) {
      if (!['online', 'busy', 'offline', 'in-call'].includes(availability)) {
        return res.status(400).json({ error: 'availability must be online, busy, offline, or in-call' });
      }
      updateDoc.availability = availability;
    }
    if (rates !== undefined) {
      const audio = Number(rates.audioPerMinute);
      const video = Number(rates.videoPerMinute);
      const text = Number(rates.textPerMessage);
      if (!Number.isFinite(audio) || !Number.isFinite(video) || !Number.isFinite(text)) {
        return res.status(400).json({ error: 'Host rates must be numeric' });
      }
      if (audio <= 0 || video <= 0 || text <= 0) {
        return res.status(400).json({ error: 'Host rates must be greater than zero' });
      }
      if (video <= audio) {
        return res.status(400).json({ error: 'videoPerMinute must be greater than audioPerMinute' });
      }
      updateDoc.rates = {
        audioPerMinute: audio,
        videoPerMinute: video,
        textPerMessage: text,
      };
    }
  }

  await db.collection('profiles').updateOne({ userId: req.user.sub }, { $set: updateDoc });
  const profile = await db.collection('profiles').findOne({ userId: req.user.sub });
  return res.json({ profile });
});

app.patch('/hosts/me/availability', authGuard, async (req, res) => {
  if (!assertHost(req, res)) {
    return;
  }
  const { availability } = req.body || {};
  if (!['online', 'busy', 'offline', 'in-call'].includes(availability)) {
    return res.status(400).json({ error: 'availability must be online, busy, offline, or in-call' });
  }
  await ensureBaseDocuments({
    userId: req.user.sub,
    role: req.user.role,
    email: req.user.email,
    displayName: req.user.displayName,
  });
  await db.collection('profiles').updateOne(
    { userId: req.user.sub },
    {
      $set: {
        availability,
        updatedAt: new Date().toISOString(),
      },
    }
  );
  const profile = await db.collection('profiles').findOne({ userId: req.user.sub });
  return res.json({ profile });
});

app.patch('/hosts/me/rates', authGuard, async (req, res) => {
  if (!assertHost(req, res)) {
    return;
  }
  const audio = Number(req.body?.audioPerMinute);
  const video = Number(req.body?.videoPerMinute);
  const text = Number(req.body?.textPerMessage);
  if (!Number.isFinite(audio) || !Number.isFinite(video) || !Number.isFinite(text)) {
    return res.status(400).json({ error: 'Host rates must be numeric' });
  }
  if (audio <= 0 || video <= 0 || text <= 0) {
    return res.status(400).json({ error: 'Host rates must be greater than zero' });
  }
  if (video <= audio) {
    return res.status(400).json({ error: 'videoPerMinute must be greater than audioPerMinute' });
  }

  await ensureBaseDocuments({
    userId: req.user.sub,
    role: req.user.role,
    email: req.user.email,
    displayName: req.user.displayName,
  });
  await db.collection('profiles').updateOne(
    { userId: req.user.sub },
    {
      $set: {
        rates: {
          audioPerMinute: audio,
          videoPerMinute: video,
          textPerMessage: text,
        },
        updatedAt: new Date().toISOString(),
      },
    }
  );
  const profile = await db.collection('profiles').findOne({ userId: req.user.sub });
  return res.json({ profile });
});

app.get('/hosts/me/earnings', authGuard, async (req, res) => {
  if (!assertHost(req, res)) {
    return;
  }
  await ensureBaseDocuments({
    userId: req.user.sub,
    role: req.user.role,
    email: req.user.email,
    displayName: req.user.displayName,
  });
  const wallet = await db.collection('wallets').findOne({ userId: req.user.sub });
  const history = await db
    .collection('transactions')
    .find({ userId: req.user.sub, type: 'host_credit' })
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray();
  return res.json({
    earningsBalance: wallet?.earningsBalance ?? 0,
    history,
  });
});

app.get('/callers/me/balance', authGuard, async (req, res) => {
  if (!assertCaller(req, res)) {
    return;
  }
  await ensureBaseDocuments({
    userId: req.user.sub,
    role: req.user.role,
    email: req.user.email,
    displayName: req.user.displayName,
  });
  const wallet = await db.collection('wallets').findOne({ userId: req.user.sub });
  return res.json({
    creditBalance: wallet?.creditBalance ?? 0,
  });
});

app.get('/callers/me/transactions', authGuard, async (req, res) => {
  if (!assertCaller(req, res)) {
    return;
  }
  const transactions = await db
    .collection('transactions')
    .find({ userId: req.user.sub })
    .sort({ createdAt: -1 })
    .limit(200)
    .toArray();
  return res.json({ transactions });
});

app.post('/callers/me/topup', authGuard, async (req, res) => {
  if (!assertCaller(req, res)) {
    return;
  }
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: 'amount must be a positive number' });
  }

  await ensureBaseDocuments({
    userId: req.user.sub,
    role: req.user.role,
    email: req.user.email,
    displayName: req.user.displayName,
  });

  await db.collection('wallets').updateOne(
    { userId: req.user.sub },
    {
      $inc: { creditBalance: amount },
      $set: { updatedAt: new Date().toISOString() },
    }
  );
  await db.collection('transactions').insertOne({
    transactionId: uuidv4(),
    userId: req.user.sub,
    type: 'credit_topup',
    amount,
    metadata: {
      source: 'mock_package',
    },
    createdAt: new Date().toISOString(),
  });
  const wallet = await db.collection('wallets').findOne({ userId: req.user.sub });
  return res.json({
    creditBalance: wallet?.creditBalance ?? 0,
  });
});

app.post('/users/me/block', authGuard, async (req, res) => {
  const targetUserId = String(req.body?.targetUserId || '').trim();
  if (!targetUserId) {
    return res.status(400).json({ error: 'targetUserId is required' });
  }
  if (targetUserId === req.user.sub) {
    return res.status(400).json({ error: 'Cannot block self' });
  }

  const target = await db.collection('profiles').findOne({ userId: targetUserId });
  if (!target) {
    return res.status(404).json({ error: 'Target user not found' });
  }

  const nowIso = new Date().toISOString();
  await db.collection('user_blocks').updateOne(
    { blockerId: req.user.sub, blockedId: targetUserId },
    {
      $setOnInsert: {
        blockerId: req.user.sub,
        blockedId: targetUserId,
        createdAt: nowIso,
      },
      $set: {
        updatedAt: nowIso,
      },
    },
    { upsert: true }
  );

  return res.status(201).json({
    blocked: true,
    blockerId: req.user.sub,
    blockedId: targetUserId,
  });
});

app.delete('/users/me/block/:targetUserId', authGuard, async (req, res) => {
  const targetUserId = String(req.params.targetUserId || '').trim();
  if (!targetUserId) {
    return res.status(400).json({ error: 'targetUserId is required' });
  }

  const result = await db.collection('user_blocks').deleteOne({
    blockerId: req.user.sub,
    blockedId: targetUserId,
  });

  return res.json({
    unblocked: true,
    removed: result.deletedCount > 0,
    blockerId: req.user.sub,
    blockedId: targetUserId,
  });
});

app.get('/users/me/blocks', authGuard, async (req, res) => {
  const rows = await db
    .collection('user_blocks')
    .find({ blockerId: req.user.sub })
    .sort({ createdAt: -1 })
    .limit(500)
    .toArray();

  return res.json({
    blocks: rows.map((row) => ({
      blockerId: row.blockerId,
      blockedId: row.blockedId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt || null,
    })),
  });
});

app.get('/hosts/:hostId/public', authGuard, async (req, res) => {
  const { hostId } = req.params;
  const host = await db.collection('profiles').findOne({ userId: hostId, role: 'host' });
  if (!host) {
    return res.status(404).json({ error: 'Host not found' });
  }
  return res.json({
    host: {
      userId: host.userId,
      displayName: host.displayName,
      photoUrl: host.photoUrl,
      bio: host.bio,
      availability: host.availability,
      rates: host.rates,
    },
  });
});

const port = Number(process.env.PORT || 3000);
mongoClient
  .connect()
  .then(() => {
    db = mongoClient.db();
    return Promise.all([
      db.collection('profiles').createIndex({ userId: 1 }, { unique: true }),
      db.collection('wallets').createIndex({ userId: 1 }, { unique: true }),
      db.collection('transactions').createIndex({ userId: 1, createdAt: -1 }),
      db.collection('user_blocks').createIndex({ blockerId: 1, blockedId: 1 }, { unique: true }),
      db.collection('user_blocks').createIndex({ blockerId: 1, createdAt: -1 }),
    ]);
  })
  .then(() => {
    app.listen(port, () => {
      console.log(`${process.env.SERVICE_NAME || 'user-service'} listening on ${port}`);
    });
  })
  .catch((error) => {
    console.error('user-service failed to initialize', error);
    process.exit(1);
  });
