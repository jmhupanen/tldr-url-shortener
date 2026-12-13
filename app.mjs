import { isIP } from 'node:net';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import express from 'express';
import dotenv from 'dotenv';
import connectDB from './config/db.mjs';
import Url from './models/Url.mjs';
import shortenRouter from './routes/shorten.mjs';
import indexRouter from './routes/index.mjs';

export function createApp(options = {}) {
  const app = express();
  const onFly = Boolean(process.env.FLY_APP_NAME);
  if (onFly) app.set('trust proxy', 1);

  function perMinute(limit) {
    return rateLimit({
      windowMs: 60_000,
      limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      keyGenerator(req) {
        // Fly Proxy supplies the connecting client independently of the forwarded chain.
        const client = onFly && req.get('Fly-Client-IP');
        return ipKeyGenerator(client && isIP(client) ? client : req.socket.remoteAddress);
      },
      handler(_req, res) {
        res.status(429).json('Too many requests');
      }
    });
  }

  app.post('/api/shorten', perMinute(options.creationLimit ?? 30));
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use('/api', shortenRouter(options));
  app.use(express.static('public'));
  app.use(
    '/',
    indexRouter({ ...options, redirectLimiter: perMinute(options.redirectLimit ?? 300) })
  );
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status >= 400 && error.status < 500) {
      return res.status(error.status).json('Invalid request');
    }
    res.status(500).json('Internal server error');
  });
  return app;
}

if (import.meta.main) {
  dotenv.config();
  const app = createApp();
  await connectDB();
  try {
    await Url.init();
  } catch {
    console.error('Failed to initialize database indexes');
    process.exit(1);
  }
  const port = process.env.PORT || 3333;
  app.listen(port, () => {
    console.log(`Server is running at PORT: ${port}`);
  });
}
