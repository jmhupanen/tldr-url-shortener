import express from 'express';
import path from 'node:path';
import { google } from 'googleapis';
import Url from '../models/Url.mjs';

function parseShortcuts(value) {
  if (!value?.trim()) return [];
  let keywords;
  try {
    keywords = JSON.parse(value)?.youtube?.keywords;
  } catch {
    throw new Error('CUSTOM_KEYWORDS must be valid JSON');
  }
  if (!Array.isArray(keywords)) {
    throw new Error('CUSTOM_KEYWORDS must contain a youtube.keywords array');
  }
  for (const [index, keyword] of keywords.entries()) {
    if (
      ![keyword?.name, keyword?.channelId].every(field => typeof field === 'string' && field.trim())
    ) {
      throw new Error(
        `CUSTOM_KEYWORDS youtube.keywords[${index}] requires non-empty name and channelId strings`
      );
    }
  }
  return keywords;
}

export default function indexRouter({
  redirectLimiter,
  shortcuts = process.env.CUSTOM_KEYWORDS,
  youtube = google.youtube({ version: 'v3', auth: process.env.YOUTUBE_API_KEY })
}) {
  const keywords = parseShortcuts(shortcuts);
  const router = express.Router();
  const destinations = new Map();

  function remember(id, url, linkId) {
    if (destinations.size >= 1000) destinations.delete(destinations.keys().next().value);
    destinations.set(id, { url, linkId, expires: Date.now() + 10 * 60 * 1000 });
  }

  async function redirect(req, res, url, linkId) {
    if (linkId && req.method === 'GET') {
      try {
        await Url.updateOne({ _id: linkId }, { $inc: { clicks: 1 } });
      } catch {
        console.error('Failed to record link click');
      }
    }
    res.redirect(url);
  }

  router.get('/', (_req, res) => {
    res.sendFile(path.join(import.meta.dirname, '../index.html'));
  });

  router.get('/:id', redirectLimiter, async (req, res) => {
    const { id } = req.params;
    const cached = destinations.get(id);
    if (cached?.expires > Date.now()) return redirect(req, res, cached.url, cached.linkId);
    destinations.delete(id);

    let url, linkId;
    const channel = keywords.find(keyword => keyword.name === id);
    if (channel) {
      const response = await youtube.search.list({
        part: 'id',
        channelId: channel.channelId,
        type: 'video',
        order: 'date',
        maxResults: 1
      });
      const videoId = response.data.items?.[0]?.id?.videoId;
      if (videoId) url = `https://www.youtube.com/watch?v=${videoId}`;
    } else {
      const link = await Url.findOne({ id });
      url = link?.url;
      linkId = link?._id;
    }

    if (!url) return res.redirect('/');
    remember(id, url, linkId);
    return redirect(req, res, url, linkId);
  });

  return router;
}
