import { FunctionDeclaration, Schema, Type } from '@google/genai';

export type AiProviderId = 'gemini' | 'openai' | 'claude' | 'grok';

export type AllowedAiModel =
  | 'auto'
  | 'gemini-3.1-flash-lite'
  | 'gemini-4-hydrogen'
  | 'openai:gpt-4.1'
  | 'openai:gpt-4.1-mini'
  | 'claude:claude-sonnet-4-5'
  | 'claude:claude-haiku-4-5'
  | 'grok:grok-3'
  | 'grok:grok-3-mini';

export type ConcreteAiModel = Exclude<AllowedAiModel, 'auto'>;

export interface AiModelSpec {
  id: AllowedAiModel;
  provider: AiProviderId;
  apiModel: string;
  label: string;
  badge: string;
  badgeTone: 'recommended' | 'fast' | 'deep';
  description: string;
}

export interface AiProviderInfo {
  id: AiProviderId;
  label: string;
  envVar: string;
  configured: boolean;
  models: AiModelSpec[];
}

export interface PortableHistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface ProviderToolCallResult {
  reply: string;
  mutated: boolean;
}

export const AI_MODEL_SPECS: readonly AiModelSpec[] = [
  {
    id: 'auto',
    provider: 'gemini',
    apiModel: 'auto',
    label: 'Auto — Smart Routing',
    badge: 'Recommended',
    badgeTone: 'recommended',
    description: 'Routes quick logging to Flash Lite and complex financial analysis to Hydrogen.',
  },
  {
    id: 'gemini-3.1-flash-lite',
    provider: 'gemini',
    apiModel: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    badge: 'Fastest',
    badgeTone: 'fast',
    description: 'Low-latency responses for rapid expense entry, form fills, and quick lookups.',
  },
  {
    id: 'gemini-4-hydrogen',
    provider: 'gemini',
    apiModel: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    badge: 'Deep Reasoning',
    badgeTone: 'deep',
    description: 'Higher accuracy for multi-step ledger audits, cashflow planning, and budgeting.',
  },
  {
    id: 'openai:gpt-4.1',
    provider: 'openai',
    apiModel: 'gpt-4.1',
    label: 'GPT-4.1',
    badge: 'Flagship',
    badgeTone: 'deep',
    description: 'Strong multi-step tool calling, financial synthesis, and structured ledger updates.',
  },
  {
    id: 'openai:gpt-4.1-mini',
    provider: 'openai',
    apiModel: 'gpt-4.1-mini',
    label: 'GPT-4.1 Mini',
    badge: 'Fastest',
    badgeTone: 'fast',
    description: 'Fast, cost-efficient OpenAI model for everyday transaction logging and queries.',
  },
  {
    id: 'claude:claude-sonnet-4-5',
    provider: 'claude',
    apiModel: 'claude-sonnet-4-5',
    label: 'Claude Sonnet 4.5',
    badge: 'Balanced',
    badgeTone: 'deep',
    description: 'Thoughtful financial coaching, careful confirmation, and reliable tool execution.',
  },
  {
    id: 'claude:claude-haiku-4-5',
    provider: 'claude',
    apiModel: 'claude-haiku-4-5',
    label: 'Claude Haiku 4.5',
    badge: 'Fastest',
    badgeTone: 'fast',
    description: 'Snappy Anthropic model built for rapid bookkeeping and quick ledger answers.',
  },
  {
    id: 'grok:grok-3',
    provider: 'grok',
    apiModel: 'grok-3',
    label: 'Grok 3',
    badge: 'Flagship',
    badgeTone: 'deep',
    description: 'xAI flagship model for deep spending breakdowns, planning, and full tool control.',
  },
  {
    id: 'grok:grok-3-mini',
    provider: 'grok',
    apiModel: 'grok-3-mini',
    label: 'Grok 3 Mini',
    badge: 'Fastest',
    badgeTone: 'fast',
    description: 'Fast xAI reasoning model for quick expense capture and budget checks.',
  },
];

export const ALLOWED_MODELS: readonly AllowedAiModel[] = AI_MODEL_SPECS.map((m) => m.id);

const PROVIDER_META: Record<AiProviderId, { label: string; envVar: string; endpoint?: string }> = {
  gemini: { label: 'Gemini', envVar: 'GEMINI_API_KEY' },
  openai: {
    label: 'OpenAI',
    envVar: 'OPENAI_API_KEY',
    endpoint: 'https://api.openai.com/v1/chat/completions',
  },
  claude: {
    label: 'Claude',
    envVar: 'ANTHROPIC_API_KEY',
    endpoint: 'https://api.anthropic.com/v1/messages',
  },
  grok: {
    label: 'Grok',
    envVar: 'XAI_API_KEY',
    endpoint: 'https://api.x.ai/v1/chat/completions',
  },
};

export function getModelSpec(modelId: AllowedAiModel): AiModelSpec {
  const found = AI_MODEL_SPECS.find((m) => m.id === modelId);
  return found ?? AI_MODEL_SPECS[0];
}

export function getProviderForModel(modelId: AllowedAiModel): AiProviderId {
  return getModelSpec(modelId).provider;
}

export function getProviderStatuses(): AiProviderInfo[] {
  const providerOrder: AiProviderId[] = ['gemini', 'openai', 'claude', 'grok'];
  return providerOrder.map((id) => {
    const meta = PROVIDER_META[id];
    const configured = Boolean(process.env[meta.envVar]?.trim());
    return {
      id,
      label: meta.label,
      envVar: meta.envVar,
      configured,
      models: AI_MODEL_SPECS.filter((m) => m.provider === id),
    };
  });
}

function getProviderApiKey(provider: Exclude<AiProviderId, 'gemini'>): string {
  const meta = PROVIDER_META[provider];
  const key = process.env[meta.envVar]?.trim();
  if (!key) {
    const err = new Error(
      `${meta.envVar} is not configured on the server. Add ${meta.envVar} in Settings > Secrets to use ${meta.label} models, or switch back to Gemini.`
    );
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  return key;
}

function convertGeminiSchemaToJsonSchema(schema?: Schema): Record<string, unknown> {
  if (!schema) {
    return { type: 'object', properties: {} };
  }
  const typeMap: Record<string, string> = {
    [Type.OBJECT]: 'object',
    [Type.STRING]: 'string',
    [Type.NUMBER]: 'number',
    [Type.INTEGER]: 'integer',
    [Type.BOOLEAN]: 'boolean',
    [Type.ARRAY]: 'array',
  };
  const out: Record<string, unknown> = {};
  if (schema.type) {
    out.type = typeMap[String(schema.type)] || String(schema.type).toLowerCase();
  }
  if (schema.description) {
    out.description = schema.description;
  }
  if (schema.properties && typeof schema.properties === 'object') {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      props[k] = convertGeminiSchemaToJsonSchema(v);
    }
    out.properties = props;
  }
  if (schema.items) {
    out.items = convertGeminiSchemaToJsonSchema(schema.items);
  }
  if (Array.isArray(schema.required) && schema.required.length > 0) {
    out.required = schema.required;
  }
  if (out.type === 'object' && !out.properties) {
    out.properties = {};
  }
  return out;
}

function toOpenAiTools(declarations: FunctionDeclaration[]) {
  return declarations.map((decl) => ({
    type: 'function' as const,
    function: {
      name: decl.name || '',
      description: decl.description || '',
      parameters: convertGeminiSchemaToJsonSchema(decl.parameters),
    },
  }));
}

function toAnthropicTools(declarations: FunctionDeclaration[]) {
  return declarations.map((decl) => ({
    name: decl.name || '',
    description: decl.description || '',
    input_schema: convertGeminiSchemaToJsonSchema(decl.parameters),
  }));
}

function safeParseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

interface ExternalTurnParams {
  provider: Exclude<AiProviderId, 'gemini'>;
  modelId: ConcreteAiModel;
  systemInstruction: string;
  history: PortableHistoryMessage[];
  userText: string;
  toolDeclarations: FunctionDeclaration[];
  maxToolRounds: number;
  onExecuteTool: (toolName: string, toolArgs: Record<string, unknown>) => {
    result: Record<string, unknown>;
    mutated: boolean;
  };
  onStatus?: (text: string) => void;
}

async function runOpenAiCompatibleTurn(params: ExternalTurnParams): Promise<ProviderToolCallResult> {
  const { provider, modelId, systemInstruction, history, userText, toolDeclarations, maxToolRounds, onExecuteTool, onStatus } = params;
  const meta = PROVIDER_META[provider];
  const apiKey = getProviderApiKey(provider);
  const endpoint = meta.endpoint!;
  const apiModel = getModelSpec(modelId).apiModel;
  const tools = toOpenAiTools(toolDeclarations);

  type OpenAiMsg =
    | { role: 'system' | 'user' | 'assistant'; content: string | null; tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> }
    | { role: 'tool'; tool_call_id: string; content: string };

  const messages: OpenAiMsg[] = [
    { role: 'system', content: systemInstruction },
    ...history.map((m) => ({ role: m.role, content: m.text })),
    { role: 'user', content: userText },
  ];

  let mutated = false;
  let finalReply = '';

  for (let round = 0; round < maxToolRounds; round++) {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: apiModel,
        messages,
        tools,
        tool_choice: 'auto',
      }),
      signal: AbortSignal.timeout(45000),
    });

    const data = (await resp.json().catch(() => null)) as {
      error?: { message?: string; code?: string };
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id?: string;
            type?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    } | null;

    if (!resp.ok || !data) {
      const errMsg = data?.error?.message || `${meta.label} API returned HTTP ${resp.status}`;
      const err = new Error(`${meta.label} API error (${resp.status}): ${errMsg}`);
      (err as Error & { statusCode?: number }).statusCode = resp.status;
      throw err;
    }

    const msg = data.choices?.[0]?.message;
    const rawToolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

    if (rawToolCalls.length === 0) {
      finalReply = typeof msg?.content === 'string' ? msg.content.trim() : '';
      break;
    }

    const normalizedCalls = rawToolCalls.map((tc, idx) => ({
      id: tc.id || `call_${round}_${idx}`,
      type: 'function' as const,
      function: {
        name: tc.function?.name || '',
        arguments: tc.function?.arguments || '{}',
      },
    }));

    messages.push({
      role: 'assistant',
      content: typeof msg?.content === 'string' ? msg.content : null,
      tool_calls: normalizedCalls,
    });

    for (const tc of normalizedCalls) {
      const toolArgs = safeParseJsonObject(tc.function.arguments);
      const exec = onExecuteTool(tc.function.name, toolArgs);
      if (exec.mutated) mutated = true;
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(exec.result),
      });
    }

    onStatus?.('Finalizing...');
  }

  return { reply: finalReply, mutated };
}

async function runAnthropicClaudeTurn(params: ExternalTurnParams): Promise<ProviderToolCallResult> {
  const { modelId, systemInstruction, history, userText, toolDeclarations, maxToolRounds, onExecuteTool, onStatus } = params;
  const apiKey = getProviderApiKey('claude');
  const endpoint = PROVIDER_META.claude.endpoint!;
  const apiModel = getModelSpec(modelId).apiModel;
  const tools = toAnthropicTools(toolDeclarations);

  type ClaudeBlock =
    | { type: 'text'; text: string }
    | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
    | { type: 'tool_result'; tool_use_id: string; content: string };

  type ClaudeMsg = {
    role: 'user' | 'assistant';
    content: string | ClaudeBlock[];
  };

  const messages: ClaudeMsg[] = [
    ...history.map((m) => ({ role: m.role, content: m.text })),
    { role: 'user', content: userText },
  ];

  let mutated = false;
  let finalReply = '';

  for (let round = 0; round < maxToolRounds; round++) {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: apiModel,
        max_tokens: 2048,
        system: systemInstruction,
        tools,
        messages,
      }),
      signal: AbortSignal.timeout(45000),
    });

    const data = (await resp.json().catch(() => null)) as {
      error?: { message?: string; type?: string };
      content?: Array<{
        type?: string;
        text?: string;
        id?: string;
        name?: string;
        input?: Record<string, unknown>;
      }>;
    } | null;

    if (!resp.ok || !data) {
      const errMsg = data?.error?.message || `Anthropic Claude API returned HTTP ${resp.status}`;
      const err = new Error(`Claude API error (${resp.status}): ${errMsg}`);
      (err as Error & { statusCode?: number }).statusCode = resp.status;
      throw err;
    }

    const blocks = Array.isArray(data.content) ? data.content : [];
    const textParts: string[] = [];
    const toolUses: Array<{ type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }> = [];

    for (const block of blocks) {
      if (block.type === 'text' && typeof block.text === 'string') {
        textParts.push(block.text);
      } else if (block.type === 'tool_use' && block.id && block.name) {
        toolUses.push({
          type: 'tool_use',
          id: block.id,
          name: block.name,
          input: safeParseJsonObject(block.input),
        });
      }
    }

    if (toolUses.length === 0) {
      finalReply = textParts.join('\n').trim();
      break;
    }

    const assistantBlocks: ClaudeBlock[] = [
      ...textParts.filter(Boolean).map((text) => ({ type: 'text' as const, text })),
      ...toolUses,
    ];
    messages.push({ role: 'assistant', content: assistantBlocks });

    const toolResults: ClaudeBlock[] = [];
    for (const tu of toolUses) {
      const exec = onExecuteTool(tu.name, tu.input);
      if (exec.mutated) mutated = true;
      toolResults.push({
        type: 'tool_result',
        tool_use_id: tu.id,
        content: JSON.stringify(exec.result),
      });
    }

    messages.push({ role: 'user', content: toolResults });
    onStatus?.('Finalizing...');
  }

  return { reply: finalReply, mutated };
}

export async function runExternalProviderTurn(params: ExternalTurnParams): Promise<ProviderToolCallResult> {
  if (params.provider === 'claude') {
    return runAnthropicClaudeTurn(params);
  }
  return runOpenAiCompatibleTurn(params);
}
