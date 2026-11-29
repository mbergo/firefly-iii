import type http from 'node:http';
import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';
import { primaryCurrency, store } from '../store.js';
import {
  ASSISTANT_ROLE_PROMPTS,
  buildCompactLedgerContext,
  executeTool,
  toolDeclarations,
  type AssistantRole,
  type ExecutedActionLog,
  type InteractionMode,
  type UiAction,
} from './agent.js';

const LIVE_MODEL = 'gemini-3.8-live';
const ALLOWED_VOICES = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir'] as const;
type AllowedVoice = (typeof ALLOWED_VOICES)[number];

function getLiveGeminiClient(): GoogleGenAI {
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

interface ClientStartMessage {
  type: 'start';
  currentPath?: string;
  pageTitle?: string;
  voiceName?: string;
  interactionMode?: InteractionMode;
  assistantRole?: AssistantRole;
}

interface ClientAudioMessage {
  type: 'audio';
  data: string;
}

interface ClientTextMessage {
  type: 'text';
  text: string;
}

interface ClientStopMessage {
  type: 'stop';
}

type ClientMessage =
  | ClientStartMessage
  | ClientAudioMessage
  | ClientTextMessage
  | ClientStopMessage;

function sanitizeVoice(raw?: string): AllowedVoice {
  if (raw && (ALLOWED_VOICES as readonly string[]).includes(raw)) {
    return raw as AllowedVoice;
  }
  return 'Zephyr';
}

function safeSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function buildVoiceSystemInstruction(params: {
  currentPath: string;
  pageTitle: string;
  interactionMode: InteractionMode;
  assistantRole: AssistantRole;
}): string {
  const today = new Date().toISOString().slice(0, 10);
  const rolePrompt =
    ASSISTANT_ROLE_PROMPTS[params.assistantRole]?.instruction ||
    ASSISTANT_ROLE_PROMPTS.bookkeeper.instruction;
  const modeRule =
    params.interactionMode === 'review'
      ? '- Interaction Mode: REVIEW FIRST. When the user wants to record a single item, call fill_form (with submit=false) using the IDs from the ledger snapshot so the form opens pre-filled on screen for review — unless they explicitly ask you to save it immediately.'
      : '- Interaction Mode: EXECUTE DIRECTLY. When the user asks to log, create, update, or delete items and the details are clear, execute the appropriate Firefly III tool calls right away (or use fill_form if they ask to draft/fill a form).';

  return [
    'You are Firefly AI, a warm, conversational live voice financial assistant built into Firefly III.',
    rolePrompt,
    'Your job is to make managing personal finances effortless through natural voice chat: you can read, create, update, and delete accounts, transactions, budgets, categories, piggy banks, bills/subscriptions, change date ranges, navigate pages, and visually pre-fill forms on screen.',
    `Today's date is ${today}. Active viewing period: ${store.currentRange.start} to ${store.currentRange.end} (${store.currentRange.label}). Currency: ${primaryCurrency.code} (${primaryCurrency.symbol}).`,
    `The user is currently viewing "${params.pageTitle}" at path "${params.currentPath}".`,
    `Live ledger snapshot: ${buildCompactLedgerContext()}`,
    'CRITICAL CONVERSATION & CONFIRMATION RULES:',
    '- ALWAYS confirm what the user said out loud in every turn! Clearly repeat back the key details you heard (such as exact dollar amounts, merchants/descriptions, account names, categories, budgets, or dates) before or as you act — for example: "Got it, I heard $48.50 for groceries at Trader Joe\'s from Main Checking..."',
    '- If anything the user said sounds unclear, incomplete, or could be misheard (especially amounts, account names, or delete actions), repeat back what you heard and ask a quick, friendly yes/no or clarifying question before modifying the ledger.',
    '- After executing any tool, clearly confirm the exact saved result back to the user.',
    modeRule,
    '- Keep spoken responses friendly, natural, and concise (1 to 3 short sentences) so back-and-forth voice chat feels smooth and fast. Avoid markdown formatting, bullet symbols, or code syntax in speech.',
  ].join('\n');
}

export function attachLiveVoiceServer(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws/live' });

  wss.on('connection', (ws: WebSocket) => {
    let sessionPromise: Promise<Session> | null = null;
    let activeSession: Session | null = null;
    let closed = false;

    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }, 15000);

    const closeGeminiSession = () => {
      const s = activeSession;
      activeSession = null;
      sessionPromise = null;
      if (s) {
        try {
          s.close();
        } catch {
          // ignore close errors
        }
      }
    };

    const startLiveSession = (msg: ClientStartMessage) => {
      if (sessionPromise) {
        closeGeminiSession();
      }

      let ai;
      try {
        ai = getLiveGeminiClient();
      } catch (err) {
        safeSend(ws, {
          type: 'error',
          error: err instanceof Error ? err.message : 'Gemini API key is not configured.',
        });
        return;
      }

      const voiceName = sanitizeVoice(msg.voiceName);
      const interactionMode: InteractionMode =
        msg.interactionMode === 'review' ? 'review' : 'direct';
      const assistantRole: AssistantRole =
        msg.assistantRole && msg.assistantRole in ASSISTANT_ROLE_PROMPTS
          ? msg.assistantRole
          : 'bookkeeper';
      const currentPath =
        typeof msg.currentPath === 'string' && msg.currentPath.startsWith('/')
          ? msg.currentPath
          : '/';
      const pageTitle =
        typeof msg.pageTitle === 'string' && msg.pageTitle.trim()
          ? msg.pageTitle.trim()
          : 'Dashboard';

      const systemInstruction = buildVoiceSystemInstruction({
        currentPath,
        pageTitle,
        interactionMode,
        assistantRole,
      });

      safeSend(ws, { type: 'status', status: 'connecting', voiceName });

      const pending = ai.live.connect({
        model: LIVE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: toolDeclarations }],
          systemInstruction,
        },
        callbacks: {
          onopen: () => {
            if (!closed) {
              safeSend(ws, {
                type: 'ready',
                model: LIVE_MODEL,
                voiceName,
              });
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (closed || ws.readyState !== WebSocket.OPEN) return;

            const serverContent = message.serverContent;
            if (serverContent) {
              if (serverContent.interrupted) {
                safeSend(ws, { type: 'interrupted' });
              }

              if (serverContent.inputTranscription?.text) {
                safeSend(ws, {
                  type: 'input_transcript',
                  text: serverContent.inputTranscription.text,
                });
              }

              if (serverContent.outputTranscription?.text) {
                safeSend(ws, {
                  type: 'output_transcript',
                  text: serverContent.outputTranscription.text,
                });
              }

              const parts = serverContent.modelTurn?.parts;
              if (parts && parts.length > 0) {
                for (const part of parts) {
                  if (part.inlineData?.data) {
                    safeSend(ws, {
                      type: 'audio',
                      data: part.inlineData.data,
                      mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                    });
                  }
                }
              }

              if (serverContent.turnComplete) {
                safeSend(ws, { type: 'turn_complete' });
              }
            }

            const functionCalls = message.toolCall?.functionCalls;
            if (functionCalls && functionCalls.length > 0) {
              const uiActions: UiAction[] = [];
              const actionLogs: ExecutedActionLog[] = [];
              let mutated = false;

              const functionResponses = functionCalls.map((fc) => {
                const toolName = fc.name || '';
                const toolArgs = (fc.args || {}) as Record<string, unknown>;
                const prevLen = actionLogs.length;
                const exec = executeTool(toolName, toolArgs, uiActions, actionLogs);
                if (exec.mutated) mutated = true;

                for (let i = prevLen; i < actionLogs.length; i++) {
                  safeSend(ws, { type: 'action', action: actionLogs[i] });
                }

                return {
                  id: fc.id,
                  name: toolName,
                  response: exec.result,
                };
              });

              if (uiActions.length > 0 || mutated) {
                safeSend(ws, {
                  type: 'ui_actions',
                  uiActions,
                  mutated,
                });
              }

              sessionPromise
                ?.then((session) => {
                  if (!closed) {
                    session.sendToolResponse({ functionResponses });
                  }
                })
                .catch((err) => {
                  console.error('[Firefly Live] Failed to send tool response:', err);
                });
            }
          },
          onerror: (event: ErrorEvent) => {
            console.error('[Firefly Live] Gemini Live error:', event?.message || event);
            if (!closed) {
              safeSend(ws, {
                type: 'error',
                error: event?.message || 'Live voice connection encountered an error.',
              });
            }
          },
          onclose: (event: CloseEvent) => {
            activeSession = null;
            sessionPromise = null;
            if (!closed) {
              safeSend(ws, {
                type: 'closed',
                reason: event?.reason || 'Voice session ended.',
              });
            }
          },
        },
      });

      sessionPromise = pending;
      pending
        .then((session) => {
          if (closed || sessionPromise !== pending) {
            try {
              session.close();
            } catch {
              // ignore
            }
            return;
          }
          activeSession = session;
        })
        .catch((err) => {
          console.error('[Firefly Live] Failed to connect to Gemini Live:', err);
          if (!closed) {
            safeSend(ws, {
              type: 'error',
              error:
                err instanceof Error
                  ? err.message
                  : 'Unable to start live voice session with Gemini.',
            });
          }
        });
    };

    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientMessage;
      } catch {
        return;
      }

      if (msg.type === 'start') {
        startLiveSession(msg);
      } else if (msg.type === 'audio' && typeof msg.data === 'string' && sessionPromise) {
        sessionPromise
          .then((session) => {
            if (!closed && activeSession === session) {
              session.sendRealtimeInput({
                audio: {
                  data: msg.data,
                  mimeType: 'audio/pcm;rate=16000',
                },
              });
            }
          })
          .catch(() => {
            // ignore dropped frame if session failed
          });
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim() && sessionPromise) {
        const cleanText = msg.text.trim();
        sessionPromise
          .then((session) => {
            if (!closed && activeSession === session) {
              session.sendRealtimeInput({ text: cleanText });
            }
          })
          .catch(() => {
            // ignore
          });
      } else if (msg.type === 'stop') {
        closeGeminiSession();
      }
    });

    ws.on('close', () => {
      closed = true;
      clearInterval(pingInterval);
      closeGeminiSession();
    });

    ws.on('error', () => {
      closed = true;
      clearInterval(pingInterval);
      closeGeminiSession();
    });
  });

  return wss;
}
