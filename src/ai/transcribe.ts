import { GoogleGenAI } from '@google/genai';

const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

function getTranscribeClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error('GEMINI_API_KEY is not configured. Please verify your API key in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const ALLOWED_AUDIO_MIME_PREFIXES = [
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'audio/m4a',
  'audio/x-m4a',
];

function sanitizeAudioMimeType(raw?: string): string {
  const base = String(raw || 'audio/webm')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (ALLOWED_AUDIO_MIME_PREFIXES.includes(base)) {
    return base === 'audio/x-wav' ? 'audio/wav' : base === 'audio/x-m4a' ? 'audio/mp4' : base;
  }
  return 'audio/webm';
}

export async function transcribeAudioClip(params: {
  audioBase64: string;
  mimeType?: string;
}): Promise<{ transcript: string; model: string }> {
  const cleanData = String(params.audioBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanData) {
    throw new Error('Audio data is required for transcription.');
  }

  const ai = getTranscribeClient();
  const mimeType = sanitizeAudioMimeType(params.mimeType);

  const response = await ai.models.generateContent({
    model: TRANSCRIBE_MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: cleanData,
          },
        },
        {
          text: 'Transcribe this audio accurately. Return only the spoken words with clean punctuation, preserving all numbers, currency amounts, dates, account names, and merchant names exactly as spoken.',
        },
      ],
    },
  });

  const transcript = (response.text || '').trim();
  return {
    transcript,
    model: TRANSCRIBE_MODEL,
  };
}
