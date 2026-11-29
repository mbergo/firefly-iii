<?php

declare(strict_types=1);

namespace FireflyIII\Services\AiAgent;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

/**
 * Stores pending and resolved AI agent action proposals per user.
 */
final class ProposalStore
{
    private const string PROPOSAL_KEY_PREFIX = 'ai_agent:proposal:';
    private const string USER_INDEX_PREFIX   = 'ai_agent:user_proposals:';

    /**
     * Create and persist a new pending proposal.
     *
     * @param array<string, mixed> $payload
     *
     * @return array<string, mixed>
     */
    public function create(
        int $userId,
        string $type,
        string $title,
        string $summary,
        array $payload,
        string $risk = 'medium',
        ?string $diff = null,
        bool $requiresAdmin = false,
    ): array {
        $id  = (string) Str::uuid();
        $now = now()->toIso8601String();
        $ttl = (int) config('ai_agent.proposal_ttl', 3600);

        $proposal = [
            'id'             => $id,
            'user_id'        => $userId,
            'type'           => $type,
            'title'          => $title,
            'summary'        => $summary,
            'payload'        => $payload,
            'risk'           => $risk,
            'diff'           => $diff,
            'requires_admin' => $requiresAdmin,
            'status'         => 'pending',
            'created_at'     => $now,
            'resolved_at'    => null,
            'result'         => null,
            'backup_path'    => null,
            'can_rollback'   => false,
        ];

        Cache::put($this->proposalKey($id), $proposal, $ttl);

        $ids = $this->getUserProposalIds($userId);
        array_unshift($ids, $id);
        $ids = array_slice(array_values(array_unique($ids)), 0, 50);
        Cache::put($this->userIndexKey($userId), $ids, $ttl);

        return $proposal;
    }

    /**
     * Fetch a proposal owned by the given user.
     *
     * @return null|array<string, mixed>
     */
    public function getForUser(int $userId, string $id): ?array
    {
        $proposal = Cache::get($this->proposalKey($id));
        if (!is_array($proposal) || (int) ($proposal['user_id'] ?? 0) !== $userId) {
            return null;
        }

        return $proposal;
    }

    /**
     * List recent proposals for a user.
     *
     * @return array<int, array<string, mixed>>
     */
    public function listForUser(int $userId): array
    {
        $ids       = $this->getUserProposalIds($userId);
        $proposals = [];

        foreach ($ids as $id) {
            $proposal = $this->getForUser($userId, $id);
            if (null !== $proposal) {
                $proposals[] = $proposal;
            }
        }

        return $proposals;
    }

    /**
     * Update a proposal's fields in cache.
     *
     * @param array<string, mixed> $updates
     *
     * @return null|array<string, mixed>
     */
    public function update(int $userId, string $id, array $updates): ?array
    {
        $proposal = $this->getForUser($userId, $id);
        if (null === $proposal) {
            return null;
        }

        $merged = array_merge($proposal, $updates);
        $ttl    = (int) config('ai_agent.proposal_ttl', 3600);
        Cache::put($this->proposalKey($id), $merged, $ttl);

        return $merged;
    }

    /**
     * @return array<int, string>
     */
    private function getUserProposalIds(int $userId): array
    {
        $ids = Cache::get($this->userIndexKey($userId), []);

        return is_array($ids) ? array_values(array_filter($ids, 'is_string')) : [];
    }

    private function proposalKey(string $id): string
    {
        return self::PROPOSAL_KEY_PREFIX . $id;
    }

    private function userIndexKey(int $userId): string
    {
        return self::USER_INDEX_PREFIX . $userId;
    }
}
