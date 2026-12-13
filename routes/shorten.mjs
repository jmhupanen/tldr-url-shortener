import express from 'express';
import Url from '../models/Url.mjs';
import { nanoid } from 'nanoid';

function validateUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.href.length > 2048) return null;
  return url.href;
}

async function findOrCreate(url, generateId) {
  const existing = await Url.findOne({ url });
  if (existing) return existing;

  for (let attempt = 0; attempt < 5; attempt++) {
    const id = generateId(5);
    try {
      return await Url.create({ id, url });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const winner = await Url.findOne({ url });
      if (winner) return winner;
    }
  }
  throw new Error('ID retries exhausted');
}

export default function shortenRouter({ generateId = nanoid }) {
  const router = express.Router();
  router.post('/shorten', async (req, res) => {
    const url = validateUrl(req.body?.origUrl);
    if (!url) return res.status(400).json('Provided URL is invalid');

    try {
      const link = await findOrCreate(url, generateId);
      res.json({ id: link.id, url: link.url });
    } catch {
      res.status(500).json('Unable to shorten URL');
    }
  });
  return router;
}
