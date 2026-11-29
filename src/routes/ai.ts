import { Router, Request, Response } from 'express';
import { clearAgentSession, runAgentTurn } from '../ai/agent.js';
import { getProviderStatuses } from '../ai/providers.js';
import { transcribeAudioClip } from '../ai/transcribe.js';

export const aiRouter = Router();

function formatAiError(err: unknown): { status: number; message: string } {
  const statusHint = (err as { statusCode?: number } | null)?.statusCode;
  let rawMsg = err instanceof Error ? err.message : 'Unexpected AI error';
  try {
    const parsed = JSON.parse(rawMsg);
    if (parsed?.error?.message) {
      rawMsg = String(parsed.error.message);
    }
  } catch {
    // keep rawMsg as-is
  }

  if (
    rawMsg.includes('OPENAI_API_KEY') ||
    rawMsg.includes('ANTHROPIC_API_KEY') ||
    rawMsg.includes('XAI_API_KEY')
  ) {
    return { status: statusHint || 400, message: rawMsg };
  }

  if (
    rawMsg.includes('API_KEY_INVALID') ||
    rawMsg.includes('PERMISSION_DENIED') ||
    rawMsg.includes('GEMINI_API_KEY')
  ) {
    return {
      status: 500,
      message: 'Gemini API authentication failed. Please verify your API key in Settings > Secrets.',
    };
  }
  if (rawMsg.includes('OpenAI API error (401)') || rawMsg.includes('OpenAI API error (403)')) {
    return {
      status: 401,
      message: 'OpenAI API authentication failed. Please check OPENAI_API_KEY in Settings > Secrets.',
    };
  }
  if (rawMsg.includes('Claude API error (401)') || rawMsg.includes('Claude API error (403)')) {
    return {
      status: 401,
      message: 'Anthropic Claude authentication failed. Please check ANTHROPIC_API_KEY in Settings > Secrets.',
    };
  }
  if (rawMsg.includes('Grok API error (401)') || rawMsg.includes('Grok API error (403)')) {
    return {
      status: 401,
      message: 'xAI Grok authentication failed. Please check XAI_API_KEY in Settings > Secrets.',
    };
  }
  if (rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.includes('429')) {
    return {
      status: 429,
      message: 'Rate limit reached on the selected AI provider. Try again shortly or switch models in AI Settings.',
    };
  }
  if (rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE') || rawMsg.includes('high demand')) {
    return {
      status: 503,
      message: 'The selected AI model is temporarily busy. Try again in a moment or switch models in AI Settings.',
    };
  }
  return { status: statusHint && statusHint >= 400 && statusHint < 600 ? statusHint : 500, message: rawMsg };
}

// Report available AI providers & models (boolean configured status only; never exposes secrets)
aiRouter.get('/providers', (_req: Request, res: Response) => {
  res.json({ providers: getProviderStatuses() });
});

// Audio transcription endpoint powered by gemini-3.5-transcribe
aiRouter.post('/transcribe', async (req: Request, res: Response) => {
  const { audioBase64, mimeType } = req.body || {};
  if (!audioBase64 || typeof audioBase64 !== 'string' || !audioBase64.trim()) {
    return res.status(400).json({ error: 'Recorded audio data is required.' });
  }

  try {
    const result = await transcribeAudioClip({
      audioBase64,
      mimeType: typeof mimeType === 'string' ? mimeType : 'audio/webm',
    });
    res.json(result);
  } catch (err) {
    console.error('[Firefly AI] Transcription error:', err);
    const formatted = formatAiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// Streaming SSE endpoint — flushes headers immediately so reverse proxies never time out
aiRouter.post('/chat-stream', async (req: Request, res: Response) => {
  const { sessionId, message, currentPath, pageTitle, settings } = req.body || {};
  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  const safeSessionId =
    typeof sessionId === 'string' && sessionId.trim()
      ? sessionId.trim().slice(0, 64)
      : 'default';

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const sendEvent = (event: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('status', { text: 'Thinking...' });

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 2000);

  req.on('close', () => {
    clearInterval(heartbeat);
  });

  try {
    const result = await runAgentTurn({
      sessionId: safeSessionId,
      message: message.trim().slice(0, 4000),
      currentPath: typeof currentPath === 'string' ? currentPath : '/',
      pageTitle: typeof pageTitle === 'string' ? pageTitle : 'Dashboard',
      settings: settings && typeof settings === 'object' ? settings : undefined,
      onProgress: (evt) => {
        sendEvent(evt.type, evt);
      },
    });
    sendEvent('done', result);
  } catch (err) {
    console.error('[Firefly AI] Stream error:', err);
    const formatted = formatAiError(err);
    sendEvent('error', { error: formatted.message });
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded) {
      res.end();
    }
  }
});

// Standard JSON endpoint
aiRouter.post('/chat', async (req: Request, res: Response) => {
  const { sessionId, message, currentPath, pageTitle, settings } = req.body || {};
  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  const safeSessionId =
    typeof sessionId === 'string' && sessionId.trim()
      ? sessionId.trim().slice(0, 64)
      : 'default';

  try {
    const result = await runAgentTurn({
      sessionId: safeSessionId,
      message: message.trim().slice(0, 4000),
      currentPath: typeof currentPath === 'string' ? currentPath : '/',
      pageTitle: typeof pageTitle === 'string' ? pageTitle : 'Dashboard',
      settings: settings && typeof settings === 'object' ? settings : undefined,
    });
    res.json(result);
  } catch (err) {
    console.error('[Firefly AI] Error:', err);
    const formatted = formatAiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

aiRouter.post('/reset', (req: Request, res: Response) => {
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : 'default';
  clearAgentSession(sessionId);
  res.json({ ok: true });
});
