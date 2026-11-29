<?php

declare(strict_types=1);

namespace FireflyIII\Services\AiAgent;

use Illuminate\Support\Facades\Http;
use RuntimeException;

/**
 * Multi-provider LLM client (OpenAI, Grok/xAI, OpenAI-compatible, Anthropic, Gemini) with tool calling.
 */
final class LlmClient
{
    public function isConfigured(): bool
    {
        $provider = $this->provider();
        $apiKey   = trim((string) config('ai_agent.api_key', ''));
        $baseUrl  = trim((string) config('ai_agent.base_url', ''));

        if ('openai_compatible' === $provider && '' !== $baseUrl) {
            return true;
        }

        return '' !== $apiKey;
    }

    public function provider(): string
    {
        return strtolower(trim((string) config('ai_agent.provider', 'openai')));
    }

    public function model(): string
    {
        $configured = trim((string) config('ai_agent.model', ''));
        if ('' !== $configured) {
            return $configured;
        }

        return match ($this->provider()) {
            'grok', 'xai' => 'grok-3',
            'anthropic'   => 'claude-sonnet-4-20250514',
            'gemini'      => 'gemini-2.5-flash',
            default       => 'gpt-4o',
        };
    }

    /**
     * Run a single LLM completion step with tool definitions.
     *
     * @param array<int, array<string, mixed>> $messages Normalized chat messages
     * @param array<int, array<string, mixed>> $tools    Tool specifications (name, description, parameters)
     *
     * @return array{content: string, tool_calls: array<int, array{id: string, name: string, arguments: array<string, mixed>}>}
     */
    public function chat(string $systemPrompt, array $messages, array $tools): array
    {
        if (!$this->isConfigured()) {
            throw new RuntimeException('AI Agent is not configured. Set AI_AGENT_API_KEY (and optionally AI_AGENT_PROVIDER / AI_AGENT_MODEL) in your .env file.');
        }

        return match ($this->provider()) {
            'anthropic' => $this->callAnthropic($systemPrompt, $messages, $tools),
            'gemini'    => $this->callGemini($systemPrompt, $messages, $tools),
            default     => $this->callOpenAi($systemPrompt, $messages, $tools),
        };
    }

    /**
     * @param array<int, array<string, mixed>> $messages
     * @param array<int, array<string, mixed>> $tools
     *
     * @return array{content: string, tool_calls: array<int, array{id: string, name: string, arguments: array<string, mixed>}>}
     */
    private function callOpenAi(string $systemPrompt, array $messages, array $tools): array
    {
        $baseUrl = rtrim((string) config('ai_agent.base_url', ''), '/');
        if ('' === $baseUrl) {
            $baseUrl = in_array($this->provider(), ['grok', 'xai'], true)
                ? 'https://api.x.ai/v1'
                : 'https://api.openai.com/v1';
        }
        $apiKey  = (string) config('ai_agent.api_key', '');
        $timeout = (int) config('ai_agent.timeout', 90);

        $wireMessages = [
            ['role' => 'system', 'content' => $systemPrompt],
        ];

        foreach ($messages as $msg) {
            $role = (string) ($msg['role'] ?? 'user');
            if ('assistant' === $role && !empty($msg['tool_calls'])) {
                $wireToolCalls = [];
                foreach ($msg['tool_calls'] as $tc) {
                    $wireToolCalls[] = [
                        'id'       => (string) $tc['id'],
                        'type'     => 'function',
                        'function' => [
                            'name'      => (string) $tc['name'],
                            'arguments' => (string) json_encode($tc['arguments'] ?? new \stdClass()),
                        ],
                    ];
                }
                $wireMessages[] = [
                    'role'       => 'assistant',
                    'content'    => '' === (string) ($msg['content'] ?? '') ? null : (string) $msg['content'],
                    'tool_calls' => $wireToolCalls,
                ];
            } elseif ('tool' === $role) {
                $wireMessages[] = [
                    'role'         => 'tool',
                    'tool_call_id' => (string) ($msg['tool_call_id'] ?? ''),
                    'content'      => (string) ($msg['content'] ?? ''),
                ];
            } else {
                $wireMessages[] = [
                    'role'    => $role,
                    'content' => (string) ($msg['content'] ?? ''),
                ];
            }
        }

        $wireTools = array_map(
            static fn (array $t): array => [
                'type'     => 'function',
                'function' => [
                    'name'        => $t['name'],
                    'description' => $t['description'],
                    'parameters'  => $t['parameters'],
                ],
            ],
            $tools
        );

        $request = Http::timeout($timeout)->acceptJson();
        if ('' !== $apiKey) {
            $request = $request->withToken($apiKey);
        }

        $response = $request->post($baseUrl . '/chat/completions', [
            'model'       => $this->model(),
            'messages'    => $wireMessages,
            'tools'       => $wireTools,
            'tool_choice' => 'auto',
        ]);

        if (!$response->successful()) {
            throw new RuntimeException(sprintf('LLM API error (%d): %s', $response->status(), mb_substr($response->body(), 0, 500)));
        }

        $data    = $response->json();
        $message = $data['choices'][0]['message'] ?? [];
        $content = is_string($message['content'] ?? null) ? $message['content'] : '';

        $toolCalls = [];
        foreach (($message['tool_calls'] ?? []) as $tc) {
            $rawArgs   = $tc['function']['arguments'] ?? '{}';
            $decoded   = is_string($rawArgs) ? json_decode($rawArgs, true) : $rawArgs;
            $toolCalls[] = [
                'id'        => (string) ($tc['id'] ?? uniqid('call_', true)),
                'name'      => (string) ($tc['function']['name'] ?? ''),
                'arguments' => is_array($decoded) ? $decoded : [],
            ];
        }

        return [
            'content'    => $content,
            'tool_calls' => $toolCalls,
        ];
    }

    /**
     * @param array<int, array<string, mixed>> $messages
     * @param array<int, array<string, mixed>> $tools
     *
     * @return array{content: string, tool_calls: array<int, array{id: string, name: string, arguments: array<string, mixed>}>}
     */
    private function callAnthropic(string $systemPrompt, array $messages, array $tools): array
    {
        $baseUrl = rtrim((string) config('ai_agent.base_url', ''), '/');
        if ('' === $baseUrl) {
            $baseUrl = 'https://api.anthropic.com/v1';
        }
        $apiKey  = (string) config('ai_agent.api_key', '');
        $timeout = (int) config('ai_agent.timeout', 90);

        $wireMessages = [];
        foreach ($messages as $msg) {
            $role = (string) ($msg['role'] ?? 'user');
            if ('assistant' === $role && !empty($msg['tool_calls'])) {
                $blocks = [];
                if ('' !== trim((string) ($msg['content'] ?? ''))) {
                    $blocks[] = ['type' => 'text', 'text' => (string) $msg['content']];
                }
                foreach ($msg['tool_calls'] as $tc) {
                    $blocks[] = [
                        'type'  => 'tool_use',
                        'id'    => (string) $tc['id'],
                        'name'  => (string) $tc['name'],
                        'input' => [] === ($tc['arguments'] ?? []) ? new \stdClass() : $tc['arguments'],
                    ];
                }
                $wireMessages[] = ['role' => 'assistant', 'content' => $blocks];
            } elseif ('tool' === $role) {
                $block = [
                    'type'        => 'tool_result',
                    'tool_use_id' => (string) ($msg['tool_call_id'] ?? ''),
                    'content'     => (string) ($msg['content'] ?? ''),
                ];
                $lastIdx = count($wireMessages) - 1;
                if ($lastIdx >= 0 && 'user' === $wireMessages[$lastIdx]['role'] && is_array($wireMessages[$lastIdx]['content'])) {
                    $wireMessages[$lastIdx]['content'][] = $block;
                } else {
                    $wireMessages[] = ['role' => 'user', 'content' => [$block]];
                }
            } else {
                $wireMessages[] = [
                    'role'    => 'assistant' === $role ? 'assistant' : 'user',
                    'content' => (string) ($msg['content'] ?? ''),
                ];
            }
        }

        $wireTools = array_map(
            static fn (array $t): array => [
                'name'         => $t['name'],
                'description'  => $t['description'],
                'input_schema' => $t['parameters'],
            ],
            $tools
        );

        $response = Http::timeout($timeout)
            ->withHeaders([
                'x-api-key'         => $apiKey,
                'anthropic-version' => '2023-06-01',
            ])
            ->acceptJson()
            ->post($baseUrl . '/messages', [
                'model'      => $this->model(),
                'max_tokens' => 4096,
                'system'     => $systemPrompt,
                'messages'   => $wireMessages,
                'tools'      => $wireTools,
            ]);

        if (!$response->successful()) {
            throw new RuntimeException(sprintf('Anthropic API error (%d): %s', $response->status(), mb_substr($response->body(), 0, 500)));
        }

        $data      = $response->json();
        $textParts = [];
        $toolCalls = [];

        foreach (($data['content'] ?? []) as $block) {
            if ('text' === ($block['type'] ?? '')) {
                $textParts[] = (string) ($block['text'] ?? '');
            } elseif ('tool_use' === ($block['type'] ?? '')) {
                $toolCalls[] = [
                    'id'        => (string) ($block['id'] ?? uniqid('toolu_', true)),
                    'name'      => (string) ($block['name'] ?? ''),
                    'arguments' => is_array($block['input'] ?? null) ? $block['input'] : [],
                ];
            }
        }

        return [
            'content'    => trim(implode("\n", $textParts)),
            'tool_calls' => $toolCalls,
        ];
    }

    /**
     * @param array<int, array<string, mixed>> $messages
     * @param array<int, array<string, mixed>> $tools
     *
     * @return array{content: string, tool_calls: array<int, array{id: string, name: string, arguments: array<string, mixed>}>}
     */
    private function callGemini(string $systemPrompt, array $messages, array $tools): array
    {
        $baseUrl = rtrim((string) config('ai_agent.base_url', ''), '/');
        if ('' === $baseUrl) {
            $baseUrl = 'https://generativelanguage.googleapis.com/v1beta';
        }
        $apiKey  = (string) config('ai_agent.api_key', '');
        $timeout = (int) config('ai_agent.timeout', 90);
        $model   = $this->model();

        $contents = [];
        foreach ($messages as $msg) {
            $role = (string) ($msg['role'] ?? 'user');
            if ('assistant' === $role) {
                $parts = [];
                if ('' !== trim((string) ($msg['content'] ?? ''))) {
                    $parts[] = ['text' => (string) $msg['content']];
                }
                foreach (($msg['tool_calls'] ?? []) as $tc) {
                    $parts[] = [
                        'functionCall' => [
                            'name' => (string) $tc['name'],
                            'args' => [] === ($tc['arguments'] ?? []) ? new \stdClass() : $tc['arguments'],
                        ],
                    ];
                }
                $contents[] = ['role' => 'model', 'parts' => $parts];
            } elseif ('tool' === $role) {
                $decoded = json_decode((string) ($msg['content'] ?? '{}'), true);
                $contents[] = [
                    'role'  => 'user',
                    'parts' => [[
                        'functionResponse' => [
                            'name'     => (string) ($msg['name'] ?? 'tool'),
                            'response' => ['result' => is_array($decoded) ? $decoded : (string) ($msg['content'] ?? '')],
                        ],
                    ]],
                ];
            } else {
                $contents[] = [
                    'role'  => 'user',
                    'parts' => [['text' => (string) ($msg['content'] ?? '')]],
                ];
            }
        }

        $declarations = array_map(
            static fn (array $t): array => [
                'name'        => $t['name'],
                'description' => $t['description'],
                'parameters'  => $t['parameters'],
            ],
            $tools
        );

        $url = sprintf('%s/models/%s:generateContent?key=%s', $baseUrl, urlencode($model), urlencode($apiKey));
        $response = Http::timeout($timeout)
            ->acceptJson()
            ->post($url, [
                'systemInstruction' => [
                    'parts' => [['text' => $systemPrompt]],
                ],
                'contents' => $contents,
                'tools'    => [['functionDeclarations' => $declarations]],
            ]);

        if (!$response->successful()) {
            throw new RuntimeException(sprintf('Gemini API error (%d): %s', $response->status(), mb_substr($response->body(), 0, 500)));
        }

        $data      = $response->json();
        $parts     = $data['candidates'][0]['content']['parts'] ?? [];
        $textParts = [];
        $toolCalls = [];

        foreach ($parts as $part) {
            if (isset($part['text'])) {
                $textParts[] = (string) $part['text'];
            }
            if (isset($part['functionCall'])) {
                $toolCalls[] = [
                    'id'        => uniqid('gem_', true),
                    'name'      => (string) ($part['functionCall']['name'] ?? ''),
                    'arguments' => is_array($part['functionCall']['args'] ?? null) ? $part['functionCall']['args'] : [],
                ];
            }
        }

        return [
            'content'    => trim(implode("\n", $textParts)),
            'tool_calls' => $toolCalls,
        ];
    }
}
