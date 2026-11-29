// Cloudflare Worker for NERO AI. Set GEMINI_API_KEY as a Worker secret.
const ALLOWED_ORIGIN = '*';
const DEFAULT_MODEL = 'gemini-3.8-flash';
// Curated stable Flash models plus the existing Pro option.
const CURATED_MODELS = new Set(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.5-pro']);
const API = 'https://generativelanguage.googleapis.com/v1beta/models/';
const MODELS_API = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_PROMPT_CHARS = 100000;
const MAX_IMAGES = 4;
const MAX_IMAGE_CHARS = 4000000;
const MAX_TOTAL_IMAGE_CHARS = 12000000;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const SYSTEM = 'You are NERO AI, a helpful assistant inside a web app. Be clear and reasonably concise. ' +
  'Follow the context and rules given in the user message.';

export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!env.GEMINI_API_KEY) {
      return json({ error: 'API key missing', detail: 'Add a secret named GEMINI_API_KEY, then redeploy' }, 500);
    }

    const key = String(env.GEMINI_API_KEY).trim().replace(/^["']|["']$/g, '');
    const url = new URL(request.url);

    // The frontend calls GET /models to populate its model selector from Google's
    // current list of models that support generateContent.
    if (request.method === 'GET' && url.pathname.replace(/\/+$/, '') === '/models') {
      try {
        const response = await fetch(MODELS_API, {
          headers: { 'x-goog-api-key': key },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          const detail = data?.error?.message || 'Could not retrieve Gemini models';
          return json({ error: 'Model list request failed', detail }, 502);
        }
        const models = (Array.isArray(data.models) ? data.models : [])
          .filter(model => Array.isArray(model.supportedGenerationMethods) &&
            model.supportedGenerationMethods.includes('generateContent'))
          .map(model => ({
            id: String(model.name || '').replace(/^models\//, ''),
            displayName: String(model.displayName || model.name || '').replace(/^models\//, ''),
            description: String(model.description || ''),
            supportsThinking: /^(?:gemini-2\.5|gemini-(?:3|4)(?:\.|-))/.test(String(model.name || '').replace(/^models\//, '')),
          }))
          .filter(model => CURATED_MODELS.has(model.id))
          .sort((a, b) => a.displayName.localeCompare(b.displayName));
        return json({ models });
      } catch (error) {
        return json({ error: 'Model list request failed', detail: String(error?.message || error) }, 502);
      }
    }

    if (request.method !== 'POST') return json({ error: 'Use POST, or GET /models to list models' }, 405);

    let body;
    try {
      body = await request.json();
    } catch (error) {
      return json({ error: 'Bad JSON' }, 400);
    }
    body = body && typeof body === 'object' ? body : {};

    const prompt = body.prompt;
    if (typeof prompt !== 'string' || !prompt.trim()) return json({ error: 'Missing prompt' }, 400);
    if (prompt.length > MAX_PROMPT_CHARS) return json({ error: 'Prompt too long' }, 400);

    const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : DEFAULT_MODEL;
    if (!/^[a-zA-Z0-9._-]{1,100}$/.test(model)) return json({ error: 'Invalid model' }, 400);

    const images = Array.isArray(body.images) ? body.images : [];
    if (images.length > MAX_IMAGES) return json({ error: 'Too many images', detail: 'Up to ' + MAX_IMAGES + ' per message' }, 400);

    const parts = [];
    let total = 0;
    for (const img of images) {
      const mime = img && typeof img.mimeType === 'string' ? img.mimeType.toLowerCase() : '';
      const data = img && typeof img.data === 'string' ? img.data : '';
      if (!IMAGE_TYPES.has(mime) || !data || data.length > MAX_IMAGE_CHARS || !BASE64.test(data)) {
        return json({ error: 'Bad image', detail: 'Send PNG, JPEG, WebP or GIF as base64, under about 3 MB each' }, 400);
      }
      total += data.length;
      if (total > MAX_TOTAL_IMAGE_CHARS) return json({ error: 'Images too large', detail: 'Try fewer or smaller images' }, 400);
      parts.push({ inlineData: { mimeType: mime, data } });
    }
    parts.push({ text: prompt });

    try {
      const response = await fetch(API + model + ':generateContent', {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM }] },
          contents: [{ role: 'user', parts }],
          generationConfig: {
            maxOutputTokens: 4096,
            ...(() => {
              const level = ['auto', 'low', 'medium', 'high'].includes(body.thinking) ? body.thinking : 'auto';
              if (level === 'auto') return {};
              if (/^gemini-2\.5/.test(model)) {
                return { thinkingConfig: { thinkingBudget: ({ low: 1024, medium: 4096, high: 8192 })[level] } };
              }
              if (/^gemini-(?:3|4)(?:\.|-)/.test(model)) {
                return { thinkingConfig: { thinkingLevel: level.toUpperCase() } };
              }
              return {};
            })(),
          },
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = data?.error?.message || 'Gemini returned ' + response.status;
        return json({ error: 'AI request failed', detail: message }, 502);
      }

      const candidate = data.candidates && data.candidates[0];
      const output = (candidate && candidate.content && candidate.content.parts) || [];
      const reply = output.filter(part => part.text && !part.thought).map(part => part.text).join('');
      if (!reply) {
        const reason = data.promptFeedback?.blockReason || candidate?.finishReason || 'empty reply';
        return json({ reply: 'No answer was returned (' + reason + ').' });
      }
      return json({ reply });
    } catch (error) {
      return json({ error: 'AI request failed', detail: String(error?.message || error) }, 502);
    }
  },
};