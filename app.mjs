import express from 'express';
import dotenv from 'dotenv';
import connectDB from './config/db.mjs';
import Url from './models/Url.mjs';
import shortenRouter from './routes/shorten.mjs';
import indexRouter from './routes/index.mjs';

export function createApp(options = {}) {
  const app = express();
  if (process.env.FLY_APP_NAME) app.set('trust proxy', 1);
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use('/api', shortenRouter(options));
  app.use(express.static('public'));
  app.use('/', indexRouter(options));
  return app;
}

if (import.meta.main) {
  dotenv.config();
  const app = createApp();
  await connectDB();
  await Url.init();
  const port = process.env.PORT || 3333;
  app.listen(port, () => {
    console.log(`Server is running at PORT: ${port}`);
  });
}
