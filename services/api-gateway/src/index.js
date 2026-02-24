const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(helmet());
app.use(express.json());

const accessSecret = process.env.JWT_ACCESS_SECRET;

function parseBearer(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    return null;
  }
  return auth.slice(7);
}

function authGuard(req, res, next) {
  if (!accessSecret) {
    return res.status(500).json({ error: 'Gateway access secret is not configured' });
  }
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

app.use((req, res, next) => {
  if (process.env.NODE_ENV === 'production') {
    const forwardedProto = req.headers['x-forwarded-proto'];
    if (forwardedProto !== 'https') {
      return res.status(400).json({ error: 'HTTPS is required' });
    }
  }
  return next();
});

app.get('/health', (req, res) => {
  res.json({
    service: process.env.SERVICE_NAME || 'api-gateway',
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.get('/v1/me', authGuard, (req, res) => {
  return res.json({
    user: {
      id: req.user.sub,
      role: req.user.role,
      email: req.user.email,
      displayName: req.user.displayName,
    },
  });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`${process.env.SERVICE_NAME || 'api-gateway'} listening on ${port}`);
});
