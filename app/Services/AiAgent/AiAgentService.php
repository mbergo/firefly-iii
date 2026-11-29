<?php

declare(strict_types=1);

namespace FireflyIII\Services\AiAgent;

use FireflyIII\Repositories\User\UserRepositoryInterface;
use FireflyIII\User;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Process;
use RuntimeException;
use Throwable;

/**
 * Orchestrates the floating AI agent: tool calling, approval-gated actions,
 * and hot code changes with rollback.
 */
final class AiAgentService
{
    public function __construct(
        private readonly LlmClient $llm,
        private readonly FinanceActionService $finance,
        private readonly HotCodeService $hotCode,
        private readonly ProposalStore $proposals,
        private readonly UserRepositoryInterface $userRepository,
    ) {}

    public function isAdmin(User $user): bool
    {
        return $this->userRepository->hasRole($user, 'owner');
    }

    /**
     * Return capability & configuration metadata for the floating ball UI.
     *
     * @return array<string, mixed>
     */
    public function status(User $user): array
    {
        $isAdmin = $this->isAdmin($user);

        return [
            'enabled'                => (bool) config('ai_agent.enabled', true),
            'configured'             => $this->llm->isConfigured(),
            'provider'               => $this->llm->provider(),
            'model'                  => $this->llm->model(),
            'is_admin'               => $isAdmin,
            'allow_hot_code_changes' => $isAdmin && (bool) config('ai_agent.allow_hot_code_changes', true),
            'allow_artisan_commands' => $isAdmin && (bool) config('ai_agent.allow_artisan_commands', true),
            'allow_shell_commands'   => $isAdmin && (bool) config('ai_agent.allow_shell_commands', false),
            'proposals'              => $this->proposals->listForUser($user->id),
        ];
    }

    /**
     * Process a user message with multi-step tool execution and proposal creation.
     *
     * @param array<int, array<string, mixed>> $history
     * @param array<string, mixed>             $pageContext
     *
     * @return array<string, mixed>
     */
    public function chat(User $user, string $message, array $history = [], array $pageContext = []): array
    {
        $isAdmin      = $this->isAdmin($user);
        $systemPrompt = $this->buildSystemPrompt($user, $isAdmin, $pageContext);
        $tools        = $this->toolDefinitions($isAdmin);
        $messages     = $this->sanitizeHistory($history);
        $messages[]   = ['role' => 'user', 'content' => $message];

        $maxSteps         = max(1, min((int) config('ai_agent.max_tool_steps', 8), 15));
        $toolTrace        = [];
        $createdProposals = [];
        $finalReply       = '';

        for ($step = 0; $step < $maxSteps; $step++) {
            $response  = $this->llm->chat($systemPrompt, $messages, $tools);
            $content   = $response['content'];
            $toolCalls = $response['tool_calls'];

            if ([] === $toolCalls) {
                $finalReply = $content;
                break;
            }

            $messages[] = [
                'role'       => 'assistant',
                'content'    => $content,
                'tool_calls' => $toolCalls,
            ];

            foreach ($toolCalls as $call) {
                $name = (string) $call['name'];
                $args = is_array($call['arguments']) ? $call['arguments'] : [];

                try {
                    $outcome = $this->executeTool($user, $isAdmin, $name, $args);
                    if (isset($outcome['_proposal']) && is_array($outcome['_proposal'])) {
                        $createdProposals[] = $outcome['_proposal'];
                    }
                    $toolResult = $outcome['result'] ?? $outcome;
                    $toolTrace[] = [
                        'tool'   => $name,
                        'status' => 'ok',
                        'label'  => $outcome['label'] ?? $name,
                    ];
                } catch (Throwable $e) {
                    $toolResult = ['error' => $e->getMessage()];
                    $toolTrace[] = [
                        'tool'   => $name,
                        'status' => 'error',
                        'label'  => $name . ': ' . $e->getMessage(),
                    ];
                }

                $messages[] = [
                    'role'         => 'tool',
                    'tool_call_id' => (string) $call['id'],
                    'name'         => $name,
                    'content'      => mb_substr((string) json_encode($toolResult), 0, 24000),
                ];
            }

            if ($step === $maxSteps - 1) {
                $finalReply = '' !== $content
                    ? $content
                    : 'I have prepared the requested information and any pending proposals for your review.';
            }
        }

        return [
            'reply'             => $finalReply,
            'tool_trace'        => $toolTrace,
            'created_proposals' => $createdProposals,
            'proposals'         => $this->proposals->listForUser($user->id),
        ];
    }

    /**
     * Approve and execute a pending proposal in hot.
     *
     * @return array<string, mixed>
     */
    public function approveProposal(User $user, string $proposalId): array
    {
        $proposal = $this->proposals->getForUser($user->id, $proposalId);
        if (null === $proposal) {
            throw new RuntimeException('Proposal not found or expired.');
        }

        if ('pending' !== ($proposal['status'] ?? '')) {
            throw new RuntimeException(sprintf('Proposal is already %s.', (string) ($proposal['status'] ?? 'resolved')));
        }

        $isAdmin = $this->isAdmin($user);
        if (true === ($proposal['requires_admin'] ?? false) && !$isAdmin) {
            throw new RuntimeException('Owner/admin privileges are required to approve this action.');
        }

        $type    = (string) ($proposal['type'] ?? '');
        $payload = is_array($proposal['payload'] ?? null) ? $proposal['payload'] : [];

        try {
            $result      = [];
            $backupPath  = null;
            $canRollback = false;

            if ('code_change' === $type || 'code_delete' === $type) {
                if (!(bool) config('ai_agent.allow_hot_code_changes', true)) {
                    throw new RuntimeException('Hot code changes are disabled in configuration.');
                }
                $applied     = $this->hotCode->applyHotChange($proposalId, $payload);
                $result      = $applied;
                $backupPath  = $applied['backup_path'] ?? null;
                $canRollback = true;
            } elseif ('internal_api' === $type) {
                $result = $this->finance->executeInternalApi(
                    $user,
                    (string) ($payload['method'] ?? 'POST'),
                    (string) ($payload['endpoint'] ?? ''),
                    is_array($payload['body'] ?? null) ? $payload['body'] : [],
                    is_array($payload['query'] ?? null) ? $payload['query'] : []
                );
                if (!($result['ok'] ?? false)) {
                    throw new RuntimeException(sprintf(
                        'Firefly III API returned HTTP %d: %s',
                        (int) ($result['status'] ?? 500),
                        mb_substr((string) json_encode($result['body'] ?? ''), 0, 500)
                    ));
                }
            } elseif ('artisan' === $type) {
                if (!(bool) config('ai_agent.allow_artisan_commands', true)) {
                    throw new RuntimeException('Artisan commands are disabled in configuration.');
                }
                $command = trim((string) ($payload['command'] ?? ''));
                $params  = is_array($payload['parameters'] ?? null) ? $payload['parameters'] : [];
                $exitCode = Artisan::call($command, $params);
                $result = [
                    'command'   => $command,
                    'exit_code' => $exitCode,
                    'output'    => trim(Artisan::output()),
                ];
            } elseif ('shell' === $type) {
                if (!(bool) config('ai_agent.allow_shell_commands', false)) {
                    throw new RuntimeException('Shell commands are disabled. Set AI_AGENT_ALLOW_SHELL=true in .env to enable.');
                }
                $command = trim((string) ($payload['command'] ?? ''));
                $proc    = Process::path(base_path())->timeout(60)->run($command);
                $result  = [
                    'command'   => $command,
                    'exit_code' => $proc->exitCode(),
                    'stdout'    => mb_substr($proc->output(), 0, 8000),
                    'stderr'    => mb_substr($proc->errorOutput(), 0, 4000),
                ];
                if (!$proc->successful()) {
                    throw new RuntimeException('Shell command failed: ' . ($result['stderr'] ?: 'exit code ' . $result['exit_code']));
                }
            } else {
                throw new RuntimeException(sprintf('Unknown proposal type: %s', $type));
            }

            $updated = $this->proposals->update($user->id, $proposalId, [
                'status'       => 'applied',
                'resolved_at'  => now()->toIso8601String(),
                'result'       => $result,
                'backup_path'  => $backupPath,
                'can_rollback' => $canRollback,
            ]);

            return $updated ?? $proposal;
        } catch (Throwable $e) {
            $this->proposals->update($user->id, $proposalId, [
                'status'      => 'failed',
                'resolved_at' => now()->toIso8601String(),
                'result'      => ['error' => $e->getMessage()],
            ]);
            throw $e;
        }
    }

    /**
     * Reject a pending proposal.
     *
     * @return array<string, mixed>
     */
    public function rejectProposal(User $user, string $proposalId): array
    {
        $proposal = $this->proposals->getForUser($user->id, $proposalId);
        if (null === $proposal) {
            throw new RuntimeException('Proposal not found or expired.');
        }

        $updated = $this->proposals->update($user->id, $proposalId, [
            'status'      => 'rejected',
            'resolved_at' => now()->toIso8601String(),
        ]);

        return $updated ?? $proposal;
    }

    /**
     * Roll back an applied hot code change from its backup snapshot.
     *
     * @return array<string, mixed>
     */
    public function rollbackProposal(User $user, string $proposalId): array
    {
        if (!$this->isAdmin($user)) {
            throw new RuntimeException('Owner/admin privileges are required to roll back code changes.');
        }

        $proposal = $this->proposals->getForUser($user->id, $proposalId);
        if (null === $proposal) {
            throw new RuntimeException('Proposal not found or expired.');
        }

        if ('applied' !== ($proposal['status'] ?? '') || true !== ($proposal['can_rollback'] ?? false)) {
            throw new RuntimeException('This proposal cannot be rolled back.');
        }

        $rollbackResult = $this->hotCode->rollbackHotChange($proposal);

        $updated = $this->proposals->update($user->id, $proposalId, [
            'status'       => 'rolled_back',
            'can_rollback' => false,
            'resolved_at'  => now()->toIso8601String(),
            'result'       => array_merge(
                is_array($proposal['result'] ?? null) ? $proposal['result'] : [],
                ['rollback' => $rollbackResult]
            ),
        ]);

        return $updated ?? $proposal;
    }

    /**
     * Execute a single tool call. Read-only tools execute immediately;
     * mutating tools create a pending approval proposal.
     *
     * @param array<string, mixed> $args
     *
     * @return array<string, mixed>
     */
    private function executeTool(User $user, bool $isAdmin, string $name, array $args): array
    {
        return match ($name) {
            'get_financial_summary' => [
                'label'  => 'Read financial summary',
                'result' => $this->finance->getFinancialSummary($user),
            ],
            'search_transactions' => [
                'label'  => sprintf('Search transactions "%s"', (string) ($args['query'] ?? '')),
                'result' => $this->finance->searchTransactions(
                    $user,
                    (string) ($args['query'] ?? ''),
                    (int) ($args['limit'] ?? 20)
                ),
            ],
            'read_internal_api' => [
                'label'  => sprintf('GET %s', (string) ($args['endpoint'] ?? '')),
                'result' => $this->finance->executeInternalApi(
                    $user,
                    'GET',
                    (string) ($args['endpoint'] ?? '/api/v1/about'),
                    [],
                    is_array($args['query'] ?? null) ? $args['query'] : []
                ),
            ],
            'list_app_routes' => [
                'label'  => sprintf('List routes (%s)', (string) ($args['filter'] ?? 'all')),
                'result' => $this->finance->listAppRoutes(
                    (string) ($args['filter'] ?? ''),
                    (int) ($args['limit'] ?? 60)
                ),
            ],
            'read_code_file' => [
                'label'  => sprintf('Read %s', (string) ($args['path'] ?? '')),
                'result' => $this->hotCode->readFile(
                    (string) ($args['path'] ?? ''),
                    (int) ($args['start_line'] ?? 1),
                    (int) ($args['max_lines'] ?? 250)
                ),
            ],
            'list_code_files' => [
                'label'  => sprintf('List files in %s', (string) ($args['directory'] ?? '/')),
                'result' => $this->hotCode->listFiles(
                    (string) ($args['directory'] ?? ''),
                    (int) ($args['max_results'] ?? 100)
                ),
            ],
            'search_code' => [
                'label'  => sprintf('Search code "%s"', (string) ($args['query'] ?? '')),
                'result' => $this->hotCode->searchCode(
                    (string) ($args['query'] ?? ''),
                    (string) ($args['directory'] ?? ''),
                    (int) ($args['max_matches'] ?? 40)
                ),
            ],
            'propose_internal_api_action' => $this->createApiProposal($user, $args),
            'propose_code_change'         => $this->createCodeChangeProposal($user, $isAdmin, $args),
            'propose_code_delete'         => $this->createCodeDeleteProposal($user, $isAdmin, $args),
            'propose_artisan_command'     => $this->createArtisanProposal($user, $isAdmin, $args),
            'propose_shell_command'       => $this->createShellProposal($user, $isAdmin, $args),
            default => throw new RuntimeException(sprintf('Unknown tool: %s', $name)),
        };
    }

    /**
     * @param array<string, mixed> $args
     *
     * @return array<string, mixed>
     */
    private function createApiProposal(User $user, array $args): array
    {
        $method   = strtoupper((string) ($args['method'] ?? 'POST'));
        $endpoint = (string) ($args['endpoint'] ?? '');
        $body     = is_array($args['body'] ?? null) ? $args['body'] : [];
        $query    = is_array($args['query'] ?? null) ? $args['query'] : [];
        $summary  = (string) ($args['summary'] ?? sprintf('%s %s', $method, $endpoint));
        $risk     = 'DELETE' === $method ? 'high' : 'medium';

        $proposal = $this->proposals->create(
            userId: $user->id,
            type: 'internal_api',
            title: sprintf('%s %s', $method, $endpoint),
            summary: $summary,
            payload: [
                'method'   => $method,
                'endpoint' => $endpoint,
                'body'     => $body,
                'query'    => $query,
            ],
            risk: $risk,
            diff: null,
            requiresAdmin: false,
        );

        return [
            'label'     => sprintf('Proposed %s %s', $method, $endpoint),
            '_proposal' => $proposal,
            'result'    => [
                'status'      => 'pending_approval',
                'proposal_id' => $proposal['id'],
                'message'     => 'Proposal created and awaiting user approval in the floating UI.',
            ],
        ];
    }

    /**
     * @param array<string, mixed> $args
     *
     * @return array<string, mixed>
     */
    private function createCodeChangeProposal(User $user, bool $isAdmin, array $args): array
    {
        if (!$isAdmin || !(bool) config('ai_agent.allow_hot_code_changes', true)) {
            throw new RuntimeException('Hot code changes require owner/admin privileges and AI_AGENT_ALLOW_HOT_CODE_CHANGES=true.');
        }

        $path       = (string) ($args['path'] ?? '');
        $summary    = (string) ($args['summary'] ?? sprintf('Modify %s', $path));
        $newContent = isset($args['new_content']) ? (string) $args['new_content'] : null;
        $search     = isset($args['search']) ? (string) $args['search'] : null;
        $replace    = isset($args['replace']) ? (string) $args['replace'] : null;

        $prepared = $this->hotCode->prepareWrite($path, $newContent, $search, $replace);

        $proposal = $this->proposals->create(
            userId: $user->id,
            type: 'code_change',
            title: sprintf('%s %s', ucfirst($prepared['operation']), $prepared['path']),
            summary: $summary,
            payload: [
                'path'        => $prepared['path'],
                'operation'   => $prepared['operation'],
                'new_content' => $prepared['new_content'],
            ],
            risk: 'high',
            diff: $prepared['diff'],
            requiresAdmin: true,
        );

        return [
            'label'     => sprintf('Proposed hot %s: %s', $prepared['operation'], $prepared['path']),
            '_proposal' => $proposal,
            'result'    => [
                'status'      => 'pending_approval',
                'proposal_id' => $proposal['id'],
                'path'        => $prepared['path'],
                'operation'   => $prepared['operation'],
                'message'     => 'Hot code change proposal created with unified diff and awaiting user approval.',
            ],
        ];
    }

    /**
     * @param array<string, mixed> $args
     *
     * @return array<string, mixed>
     */
    private function createCodeDeleteProposal(User $user, bool $isAdmin, array $args): array
    {
        if (!$isAdmin || !(bool) config('ai_agent.allow_hot_code_changes', true)) {
            throw new RuntimeException('Hot code changes require owner/admin privileges and AI_AGENT_ALLOW_HOT_CODE_CHANGES=true.');
        }

        $path     = (string) ($args['path'] ?? '');
        $summary  = (string) ($args['summary'] ?? sprintf('Delete %s', $path));
        $prepared = $this->hotCode->prepareDelete($path);

        $proposal = $this->proposals->create(
            userId: $user->id,
            type: 'code_delete',
            title: sprintf('Delete %s', $prepared['path']),
            summary: $summary,
            payload: [
                'path'      => $prepared['path'],
                'operation' => 'delete',
            ],
            risk: 'high',
            diff: $prepared['diff'],
            requiresAdmin: true,
        );

        return [
            'label'     => sprintf('Proposed delete: %s', $prepared['path']),
            '_proposal' => $proposal,
            'result'    => [
                'status'      => 'pending_approval',
                'proposal_id' => $proposal['id'],
                'message'     => 'File deletion proposal created and awaiting user approval.',
            ],
        ];
    }

    /**
     * @param array<string, mixed> $args
     *
     * @return array<string, mixed>
     */
    private function createArtisanProposal(User $user, bool $isAdmin, array $args): array
    {
        if (!$isAdmin || !(bool) config('ai_agent.allow_artisan_commands', true)) {
            throw new RuntimeException('Artisan commands require owner/admin privileges and AI_AGENT_ALLOW_ARTISAN=true.');
        }

        $command = trim((string) ($args['command'] ?? ''));
        $params  = is_array($args['parameters'] ?? null) ? $args['parameters'] : [];
        $summary = (string) ($args['summary'] ?? sprintf('Run php artisan %s', $command));

        $proposal = $this->proposals->create(
            userId: $user->id,
            type: 'artisan',
            title: sprintf('Artisan: %s', $command),
            summary: $summary,
            payload: [
                'command'    => $command,
                'parameters' => $params,
            ],
            risk: 'high',
            diff: null,
            requiresAdmin: true,
        );

        return [
            'label'     => sprintf('Proposed artisan %s', $command),
            '_proposal' => $proposal,
            'result'    => [
                'status'      => 'pending_approval',
                'proposal_id' => $proposal['id'],
                'message'     => 'Artisan command proposal created and awaiting user approval.',
            ],
        ];
    }

    /**
     * @param array<string, mixed> $args
     *
     * @return array<string, mixed>
     */
    private function createShellProposal(User $user, bool $isAdmin, array $args): array
    {
        if (!$isAdmin || !(bool) config('ai_agent.allow_shell_commands', false)) {
            throw new RuntimeException('Shell commands require owner/admin privileges and AI_AGENT_ALLOW_SHELL=true.');
        }

        $command = trim((string) ($args['command'] ?? ''));
        $summary = (string) ($args['summary'] ?? sprintf('Run shell command: %s', $command));

        $proposal = $this->proposals->create(
            userId: $user->id,
            type: 'shell',
            title: 'Shell Command',
            summary: $summary,
            payload: ['command' => $command],
            risk: 'high',
            diff: null,
            requiresAdmin: true,
        );

        return [
            'label'     => 'Proposed shell command',
            '_proposal' => $proposal,
            'result'    => [
                'status'      => 'pending_approval',
                'proposal_id' => $proposal['id'],
                'message'     => 'Shell command proposal created and awaiting user approval.',
            ],
        ];
    }

    /**
     * @param array<string, mixed> $pageContext
     */
    private function buildSystemPrompt(User $user, bool $isAdmin, array $pageContext): string
    {
        $url   = (string) ($pageContext['url'] ?? '');
        $title = (string) ($pageContext['title'] ?? '');
        $role  = $isAdmin ? 'owner/admin' : 'standard user';

        return <<<PROMPT
You are the embedded AI Agent inside a self-hosted Firefly III personal finance application.
Authenticated user: #{$user->id} ({$user->email}), role: {$role}.
Current page: {$title} ({$url}).

Capabilities & Rules:
1. You can read financial data (accounts, transactions, budgets, categories, piggy banks) and inspect any Firefly III REST API GET endpoint immediately.
2. You can inspect the application's source code (Laravel 13 PHP backend, Blade views in resources/views/, Vite/SCSS/JS assets in resources/assets/v3/, routes in routes/).
3. NEVER claim you have already mutated data or edited code when you create a proposal. Every write action (Firefly III API POST/PUT/PATCH/DELETE, hot code edits/deletes, Artisan commands, shell commands) MUST go through a `propose_*` tool so the user can review the diff or payload and click "Approve & Apply".
4. Before proposing a code change, ALWAYS read the target file first with `read_code_file` so your `search`/`replace` or `new_content` is exact and minimal.
5. For Firefly III mutations (creating transactions, accounts, budgets, categories, bills, piggy banks, rules, etc.), use `propose_internal_api_action` with the appropriate `/api/v1/...` endpoint (e.g., `POST /api/v1/transactions`, `POST /api/v1/accounts`, `POST /api/v1/budgets`). You can call `list_app_routes` with filter `api/v1` to verify exact endpoints.
6. Be concise, clear, and helpful. When a proposal is created, briefly explain what it will do and invite the user to approve or reject it in the card below.
PROMPT;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function toolDefinitions(bool $isAdmin): array
    {
        $tools = [
            [
                'name'        => 'get_financial_summary',
                'description' => 'Read the current user accounts, budgets, categories, piggy banks, and 15 most recent transactions.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => new \stdClass(),
                ],
            ],
            [
                'name'        => 'search_transactions',
                'description' => 'Search the authenticated user transactions by description substring.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'query' => ['type' => 'string', 'description' => 'Search keyword for transaction description'],
                        'limit' => ['type' => 'integer', 'description' => 'Max results (1-50)'],
                    ],
                    'required' => ['query'],
                ],
            ],
            [
                'name'        => 'read_internal_api',
                'description' => 'Perform a read-only GET request to any internal Firefly III /api/v1/... endpoint as the current user.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'endpoint' => ['type' => 'string', 'description' => 'API path such as /api/v1/accounts or /api/v1/summary/basic'],
                        'query'    => ['type' => 'object', 'description' => 'Optional query string key/value pairs'],
                    ],
                    'required' => ['endpoint'],
                ],
            ],
            [
                'name'        => 'list_app_routes',
                'description' => 'List registered Laravel web and API routes matching an optional substring filter.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'filter' => ['type' => 'string', 'description' => 'Optional substring filter, e.g. api/v1/transactions'],
                        'limit'  => ['type' => 'integer', 'description' => 'Max routes to return'],
                    ],
                ],
            ],
            [
                'name'        => 'propose_internal_api_action',
                'description' => 'Propose any mutating Firefly III REST API action (POST, PUT, PATCH, DELETE to /api/v1/...) for user approval.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'method'   => ['type' => 'string', 'enum' => ['POST', 'PUT', 'PATCH', 'DELETE']],
                        'endpoint' => ['type' => 'string', 'description' => 'Target API endpoint, e.g. /api/v1/transactions'],
                        'body'     => ['type' => 'object', 'description' => 'JSON request payload'],
                        'query'    => ['type' => 'object', 'description' => 'Optional query params'],
                        'summary'  => ['type' => 'string', 'description' => 'Human-readable summary of what this action will do'],
                    ],
                    'required' => ['method', 'endpoint', 'summary'],
                ],
            ],
            [
                'name'        => 'read_code_file',
                'description' => 'Read lines from a source file in the repository.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'path'       => ['type' => 'string', 'description' => 'Relative path from project root, e.g. resources/views/index.blade.php'],
                        'start_line' => ['type' => 'integer', 'description' => '1-based starting line'],
                        'max_lines'  => ['type' => 'integer', 'description' => 'Maximum lines to read (up to 400)'],
                    ],
                    'required' => ['path'],
                ],
            ],
            [
                'name'        => 'list_code_files',
                'description' => 'List source files in a directory relative to the project root.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'directory'   => ['type' => 'string', 'description' => 'Relative directory path, e.g. resources/views or app/Http/Controllers'],
                        'max_results' => ['type' => 'integer', 'description' => 'Max file paths to return'],
                    ],
                ],
            ],
            [
                'name'        => 'search_code',
                'description' => 'Search for a string across repository source files.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'query'       => ['type' => 'string', 'description' => 'Case-insensitive text to search for'],
                        'directory'   => ['type' => 'string', 'description' => 'Optional relative directory to scope the search'],
                        'max_matches' => ['type' => 'integer', 'description' => 'Max matches to return'],
                    ],
                    'required' => ['query'],
                ],
            ],
        ];

        if ($isAdmin && (bool) config('ai_agent.allow_hot_code_changes', true)) {
            $tools[] = [
                'name'        => 'propose_code_change',
                'description' => 'Propose a hot code edit or new file with unified diff preview. Applied immediately with OPcache/view cache invalidation upon user approval.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'path'        => ['type' => 'string', 'description' => 'Relative file path from project root'],
                        'summary'     => ['type' => 'string', 'description' => 'Short description of the code change'],
                        'search'      => ['type' => 'string', 'description' => 'Exact existing snippet to replace (for targeted edits)'],
                        'replace'     => ['type' => 'string', 'description' => 'Replacement snippet (used with search)'],
                        'new_content' => ['type' => 'string', 'description' => 'Full file content (for creating a file or replacing entire content)'],
                    ],
                    'required' => ['path', 'summary'],
                ],
            ];

            $tools[] = [
                'name'        => 'propose_code_delete',
                'description' => 'Propose deleting a file in the repository (backed up for rollback) upon user approval.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'path'    => ['type' => 'string', 'description' => 'Relative file path to delete'],
                        'summary' => ['type' => 'string', 'description' => 'Why this file should be deleted'],
                    ],
                    'required' => ['path', 'summary'],
                ],
            ];
        }

        if ($isAdmin && (bool) config('ai_agent.allow_artisan_commands', true)) {
            $tools[] = [
                'name'        => 'propose_artisan_command',
                'description' => 'Propose running a Laravel Artisan command (e.g. view:clear, cache:clear, route:clear) upon user approval.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'command'    => ['type' => 'string', 'description' => 'Artisan command name'],
                        'parameters' => ['type' => 'object', 'description' => 'Optional command arguments/options'],
                        'summary'    => ['type' => 'string', 'description' => 'What this command does'],
                    ],
                    'required' => ['command', 'summary'],
                ],
            ];
        }

        if ($isAdmin && (bool) config('ai_agent.allow_shell_commands', false)) {
            $tools[] = [
                'name'        => 'propose_shell_command',
                'description' => 'Propose running a shell command in the project root upon user approval.',
                'parameters'  => [
                    'type'       => 'object',
                    'properties' => [
                        'command' => ['type' => 'string', 'description' => 'Shell command to execute'],
                        'summary' => ['type' => 'string', 'description' => 'What this command does'],
                    ],
                    'required' => ['command', 'summary'],
                ],
            ];
        }

        return $tools;
    }

    /**
     * Keep only safe user/assistant turns from client-supplied history.
     *
     * @param array<int, array<string, mixed>> $history
     *
     * @return array<int, array<string, mixed>>
     */
    private function sanitizeHistory(array $history): array
    {
        $clean = [];
        foreach (array_slice($history, -20) as $entry) {
            $role    = (string) ($entry['role'] ?? '');
            $content = trim((string) ($entry['content'] ?? ''));
            if (in_array($role, ['user', 'assistant'], true) && '' !== $content) {
                $clean[] = [
                    'role'    => $role,
                    'content' => mb_substr($content, 0, 8000),
                ];
            }
        }

        return $clean;
    }
}
