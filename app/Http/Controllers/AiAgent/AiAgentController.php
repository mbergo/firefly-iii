<?php

declare(strict_types=1);

namespace FireflyIII\Http\Controllers\AiAgent;

use FireflyIII\Http\Controllers\Controller;
use FireflyIII\Services\AiAgent\AiAgentService;
use FireflyIII\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Throwable;

/**
 * Handles AJAX requests from the floating AI Agent ball widget.
 */
final class AiAgentController extends Controller
{
    public function __construct(
        private readonly AiAgentService $agent,
    ) {
        parent::__construct();
    }

    public function status(): JsonResponse
    {
        if (!(bool) config('ai_agent.enabled', true)) {
            return response()->json(['enabled' => false], 403);
        }

        /** @var User $user */
        $user = auth()->user();

        return response()->json($this->agent->status($user));
    }

    public function chat(Request $request): JsonResponse
    {
        if (!(bool) config('ai_agent.enabled', true)) {
            return response()->json(['error' => 'AI Agent is disabled.'], 403);
        }

        $validated = $request->validate([
            'message'      => ['required', 'string', 'max:8000'],
            'history'      => ['sometimes', 'array', 'max:30'],
            'page_context' => ['sometimes', 'array'],
        ]);

        /** @var User $user */
        $user = auth()->user();

        try {
            $result = $this->agent->chat(
                $user,
                (string) $validated['message'],
                is_array($validated['history'] ?? null) ? $validated['history'] : [],
                is_array($validated['page_context'] ?? null) ? $validated['page_context'] : []
            );

            return response()->json($result);
        } catch (Throwable $e) {
            return response()->json([
                'error' => $e->getMessage(),
            ], 422);
        }
    }

    public function proposals(): JsonResponse
    {
        if (!(bool) config('ai_agent.enabled', true)) {
            return response()->json(['error' => 'AI Agent is disabled.'], 403);
        }

        /** @var User $user */
        $user = auth()->user();

        return response()->json([
            'proposals' => $this->agent->status($user)['proposals'],
        ]);
    }

    public function approve(string $proposalId): JsonResponse
    {
        if (!(bool) config('ai_agent.enabled', true)) {
            return response()->json(['error' => 'AI Agent is disabled.'], 403);
        }

        /** @var User $user */
        $user = auth()->user();

        try {
            $proposal = $this->agent->approveProposal($user, $proposalId);

            return response()->json([
                'proposal'  => $proposal,
                'proposals' => $this->agent->status($user)['proposals'],
            ]);
        } catch (Throwable $e) {
            return response()->json([
                'error'     => $e->getMessage(),
                'proposals' => $this->agent->status($user)['proposals'],
            ], 422);
        }
    }

    public function reject(string $proposalId): JsonResponse
    {
        if (!(bool) config('ai_agent.enabled', true)) {
            return response()->json(['error' => 'AI Agent is disabled.'], 403);
        }

        /** @var User $user */
        $user = auth()->user();

        try {
            $proposal = $this->agent->rejectProposal($user, $proposalId);

            return response()->json([
                'proposal'  => $proposal,
                'proposals' => $this->agent->status($user)['proposals'],
            ]);
        } catch (Throwable $e) {
            return response()->json(['error' => $e->getMessage()], 422);
        }
    }

    public function rollback(string $proposalId): JsonResponse
    {
        if (!(bool) config('ai_agent.enabled', true)) {
            return response()->json(['error' => 'AI Agent is disabled.'], 403);
        }

        /** @var User $user */
        $user = auth()->user();

        try {
            $proposal = $this->agent->rollbackProposal($user, $proposalId);

            return response()->json([
                'proposal'  => $proposal,
                'proposals' => $this->agent->status($user)['proposals'],
            ]);
        } catch (Throwable $e) {
            return response()->json(['error' => $e->getMessage()], 422);
        }
    }
}
