<?php

declare(strict_types=1);

namespace FireflyIII\Services\AiAgent;

use FireflyIII\Models\Account;
use FireflyIII\Models\Budget;
use FireflyIII\Models\Category;
use FireflyIII\Models\PiggyBank;
use FireflyIII\Models\TransactionJournal;
use FireflyIII\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Route;
use RuntimeException;

/**
 * Provides Firefly III financial read/write capabilities scoped to the authenticated user,
 * including dispatching internal /api/v1 requests so the agent can perform any app action.
 */
final class FinanceActionService
{
    /**
     * Return a concise financial overview for the authenticated user.
     *
     * @return array<string, mixed>
     */
    public function getFinancialSummary(User $user): array
    {
        $accounts = Account::query()
            ->where('user_id', $user->id)
            ->with('accountType')
            ->orderBy('account_type_id')
            ->orderBy('name')
            ->limit(60)
            ->get()
            ->map(static fn (Account $account): array => [
                'id'     => $account->id,
                'name'   => $account->name,
                'type'   => $account->accountType?->type ?? 'unknown',
                'active' => (bool) $account->active,
                'iban'   => $account->iban,
            ])
            ->values()
            ->all();

        $budgets = Budget::query()
            ->where('user_id', $user->id)
            ->where('active', true)
            ->orderBy('name')
            ->limit(40)
            ->get(['id', 'name', 'active'])
            ->toArray();

        $categories = Category::query()
            ->where('user_id', $user->id)
            ->orderBy('name')
            ->limit(40)
            ->get(['id', 'name'])
            ->toArray();

        $piggyBanks = PiggyBank::query()
            ->whereHas('accounts', static fn ($q) => $q->where('user_id', $user->id))
            ->limit(30)
            ->get(['id', 'name', 'targetamount'])
            ->toArray();

        $recentTransactions = TransactionJournal::query()
            ->where('user_id', $user->id)
            ->with(['transactionType', 'transactionCurrency', 'transactions.account'])
            ->orderByDesc('date')
            ->orderByDesc('id')
            ->limit(15)
            ->get()
            ->map(static function (TransactionJournal $journal): array {
                $firstTx = $journal->transactions->first();

                return [
                    'id'          => $journal->id,
                    'date'        => $journal->date?->toDateString(),
                    'type'        => $journal->transactionType?->type ?? 'unknown',
                    'description' => $journal->description,
                    'amount'      => $firstTx ? abs((float) $firstTx->amount) : null,
                    'currency'    => $journal->transactionCurrency?->code,
                ];
            })
            ->values()
            ->all();

        return [
            'user_id'             => $user->id,
            'accounts_count'      => count($accounts),
            'accounts'            => $accounts,
            'budgets'             => $budgets,
            'categories'          => $categories,
            'piggy_banks'         => $piggyBanks,
            'recent_transactions' => $recentTransactions,
        ];
    }

    /**
     * Search the authenticated user's transactions by description.
     *
     * @return array<int, array<string, mixed>>
     */
    public function searchTransactions(User $user, string $query, int $limit = 20): array
    {
        $needle = trim($query);
        $builder = TransactionJournal::query()
            ->where('user_id', $user->id)
            ->with(['transactionType', 'transactionCurrency', 'transactions.account'])
            ->orderByDesc('date')
            ->orderByDesc('id');

        if ('' !== $needle) {
            $builder->where('description', 'like', '%' . $needle . '%');
        }

        return $builder
            ->limit(max(1, min($limit, 50)))
            ->get()
            ->map(static function (TransactionJournal $journal): array {
                $firstTx = $journal->transactions->first();

                return [
                    'id'          => $journal->id,
                    'group_id'    => $journal->transaction_group_id,
                    'date'        => $journal->date?->toDateString(),
                    'type'        => $journal->transactionType?->type ?? 'unknown',
                    'description' => $journal->description,
                    'amount'      => $firstTx ? abs((float) $firstTx->amount) : null,
                    'currency'    => $journal->transactionCurrency?->code,
                ];
            })
            ->values()
            ->all();
    }

    /**
     * List registered application routes (API and web) matching an optional filter.
     *
     * @return array<int, array<string, mixed>>
     */
    public function listAppRoutes(string $filter = '', int $limit = 80): array
    {
        $needle = strtolower(trim($filter));
        $result = [];

        foreach (Route::getRoutes() as $route) {
            $uri     = $route->uri();
            $name    = (string) ($route->getName() ?? '');
            $methods = array_values(array_diff($route->methods(), ['HEAD']));

            if ('' !== $needle && !str_contains(strtolower($uri), $needle) && !str_contains(strtolower($name), $needle)) {
                continue;
            }

            $result[] = [
                'methods' => $methods,
                'uri'     => '/' . ltrim($uri, '/'),
                'name'    => $name,
            ];

            if (count($result) >= max(1, min($limit, 150))) {
                break;
            }
        }

        return $result;
    }

    /**
     * Dispatch an internal Firefly III API request (/api/v1/...) as the authenticated user.
     *
     * @param array<string, mixed> $body
     * @param array<string, mixed> $query
     *
     * @return array<string, mixed>
     */
    public function executeInternalApi(
        User $user,
        string $method,
        string $endpoint,
        array $body = [],
        array $query = [],
    ): array {
        $verb = strtoupper(trim($method));
        if (!in_array($verb, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], true)) {
            throw new RuntimeException(sprintf('Unsupported HTTP method: %s', $verb));
        }

        $cleanEndpoint = '/' . ltrim(trim($endpoint), '/');
        if (!str_starts_with($cleanEndpoint, '/api/')) {
            $cleanEndpoint = '/api/v1' . $cleanEndpoint;
        }

        if ([] !== $query) {
            $cleanEndpoint .= (str_contains($cleanEndpoint, '?') ? '&' : '?') . http_build_query($query);
        }

        $previousApiUser = Auth::guard('api')->user();
        $previousWebUser = Auth::guard('web')->user();

        try {
            Auth::guard('api')->setUser($user);
            Auth::guard('web')->setUser($user);

            $content = [] !== $body && 'GET' !== $verb ? (string) json_encode($body) : null;
            $subRequest = Request::create(
                $cleanEndpoint,
                $verb,
                'GET' === $verb ? $query : [],
                [],
                [],
                [
                    'HTTP_ACCEPT'       => 'application/json',
                    'CONTENT_TYPE'      => 'application/json',
                    'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest',
                ],
                $content
            );
            $subRequest->setUserResolver(static fn (): User => $user);

            $response = app()->handle($subRequest);
            $status   = $response->getStatusCode();
            $raw      = (string) $response->getContent();
            $decoded  = json_decode($raw, true);

            return [
                'status'   => $status,
                'ok'       => $status >= 200 && $status < 300,
                'method'   => $verb,
                'endpoint' => $cleanEndpoint,
                'body'     => is_array($decoded) ? $decoded : mb_substr($raw, 0, 2000),
            ];
        } finally {
            if (null !== $previousApiUser) {
                Auth::guard('api')->setUser($previousApiUser);
            }
            if (null !== $previousWebUser) {
                Auth::guard('web')->setUser($previousWebUser);
            }
        }
    }
}
