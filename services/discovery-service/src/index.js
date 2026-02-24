const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { MongoClient } = require('mongodb');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const accessSecret = process.env.JWT_ACCESS_SECRET;
const mongoUrl = process.env.MONGO_URL;

if (!accessSecret) {
  throw new Error('Missing JWT_ACCESS_SECRET for discovery-service');
}
if (!mongoUrl) {
  throw new Error('Missing MONGO_URL for discovery-service');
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

function callerGuard(req, res, next) {
  if (req.user.role !== 'caller') {
    return res.status(403).json({ error: 'Caller role required for discovery APIs' });
  }
  return next();
}

function toDiscoveryHost(profile) {
  const availability = profile.availability || 'offline';
  const isContactable = availability === 'online';
  return {
    hostId: profile.userId,
    name: profile.displayName,
    photoUrl: profile.photoUrl,
    bioSnippet: profile.bio ? String(profile.bio).slice(0, 120) : null,
    bio: profile.bio,
    rates: {
      audioPerMinute: profile.rates?.audioPerMinute ?? null,
      videoPerMinute: profile.rates?.videoPerMinute ?? null,
      textPerMessage: profile.rates?.textPerMessage ?? null,
    },
    availability,
    isContactable,
    isInCall: availability === 'in-call',
  };
}

app.get('/health', (req, res) => {
  res.json({
    service: process.env.SERVICE_NAME || 'discovery-service',
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.get('/discovery/hosts', authGuard, callerGuard, async (req, res) => {
  const hosts = await db
    .collection('profiles')
    .find({ role: 'host' })
    .sort({ updatedAt: -1 })
    .limit(500)
    .toArray();

  const prioritizedHosts = hosts
    .map(toDiscoveryHost)
    .sort((a, b) => {
      const rank = {
        online: 0,
        busy: 1,
        'in-call': 2,
        offline: 3,
      };
      return (rank[a.availability] ?? 9) - (rank[b.availability] ?? 9);
    });

  return res.json({
    hosts: prioritizedHosts,
  });
});

app.get('/discovery/hosts/:hostId', authGuard, callerGuard, async (req, res) => {
  const host = await db.collection('profiles').findOne({
    role: 'host',
    userId: req.params.hostId,
  });
  if (!host) {
    return res.status(404).json({ error: 'Host not found' });
  }

  return res.json({
    host: toDiscoveryHost(host),
  });
});

const port = Number(process.env.PORT || 3000);
mongoClient
  .connect()
  .then(() => {
    db = mongoClient.db();
    return db.collection('profiles').createIndex({ role: 1, availability: 1, updatedAt: -1 });
  })
  .then(() => {
    app.listen(port, () => {
      console.log(`${process.env.SERVICE_NAME || 'discovery-service'} listening on ${port}`);
    });
  })
  .catch((error) => {
    console.error('discovery-service failed to initialize', error);
    process.exit(1);
  });
