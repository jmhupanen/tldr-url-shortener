import express from 'express';
import path from 'node:path';
import { google } from 'googleapis';
import Url from '../models/Url.mjs';

export default function indexRouter({
  shortcuts = process.env.CUSTOM_KEYWORDS,
  youtube = google.youtube({ version: 'v3', auth: process.env.YOUTUBE_API_KEY })
}) {
  const keywords = shortcuts ? JSON.parse(shortcuts).youtube.keywords : [];
  const router = express.Router();
  const destinations = new Map();

  function remember(id, url) {
    if (destinations.size >= 1000) destinations.delete(destinations.keys().next().value);
    destinations.set(id, { url, expires: Date.now() + 10 * 60 * 1000 });
  }

  router.get('/', (req, res) => {
    res.sendFile(path.join(import.meta.dirname, '../index.html'));
  });

  router.get('/:id', async (req, res) => {
    const { id } = req.params;
    const cached = destinations.get(id);
    if (cached?.expires > Date.now()) return res.redirect(cached.url);
    destinations.delete(id);

    let url;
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
    }

    if (url) remember(id, url);
    res.redirect(url || '/');
  });

  return router;
}
