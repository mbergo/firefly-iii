<?php

declare(strict_types=1);

namespace FireflyIII\Services\AiAgent;

use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\File;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use RuntimeException;
use SplFileInfo;

/**
 * Inspects project files, generates diffs, applies hot code changes with backups,
 * invalidates caches/OPcache, and supports one-click rollback.
 */
final class HotCodeService
{
    private const string BACKUP_DIR = 'app/ai-agent/backups';

    /**
     * Read a file inside the application repository.
     *
     * @return array<string, mixed>
     */
    public function readFile(string $relativePath, int $startLine = 1, int $maxLines = 250): array
    {
        $fullPath = $this->resolveSafePath($relativePath, true);
        if (!is_file($fullPath)) {
            throw new RuntimeException(sprintf('File not found: %s', $relativePath));
        }

        $maxBytes = (int) config('ai_agent.max_file_bytes', 262144);
        $size     = filesize($fullPath);
        if (false !== $size && $size > $maxBytes) {
            throw new RuntimeException(sprintf('File exceeds max readable size (%d bytes): %s', $maxBytes, $relativePath));
        }

        $lines      = file($fullPath, FILE_IGNORE_NEW_LINES);
        $lines      = false === $lines ? [] : $lines;
        $totalLines = count($lines);
        $start      = max(1, $startLine);
        $slice      = array_slice($lines, $start - 1, max(1, min($maxLines, 400)));

        $numbered = [];
        foreach ($slice as $offset => $line) {
            $numbered[] = sprintf('%d: %s', $start + $offset, $line);
        }

        return [
            'path'        => $this->normalizeRelativePath($relativePath),
            'total_lines' => $totalLines,
            'start_line'  => $start,
            'end_line'    => $start + count($slice) - 1,
            'content'     => implode("\n", $numbered),
        ];
    }

    /**
     * List files in a directory relative to base_path().
     *
     * @return array<int, string>
     */
    public function listFiles(string $relativeDir = '', int $maxResults = 120): array
    {
        $baseDir = '' === trim($relativeDir)
            ? base_path()
            : $this->resolveSafePath($relativeDir, true);

        if (!is_dir($baseDir)) {
            throw new RuntimeException(sprintf('Directory not found: %s', $relativeDir));
        }

        $results = [];
        $baseLen = strlen(rtrim(base_path(), DIRECTORY_SEPARATOR)) + 1;

        $iterator = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($baseDir, RecursiveDirectoryIterator::SKIP_DOTS),
            RecursiveIteratorIterator::SELF_FIRST
        );

        /** @var SplFileInfo $item */
        foreach ($iterator as $item) {
            $path = $item->getPathname();
            $rel  = str_replace('\\', '/', substr($path, $baseLen));
            if ($this->isBlockedPath($rel)) {
                continue;
            }
            if ($item->isFile()) {
                $results[] = $rel;
                if (count($results) >= $maxResults) {
                    break;
                }
            }
        }

        sort($results);

        return $results;
    }

    /**
     * Search for a substring across project files.
     *
     * @return array<int, array<string, mixed>>
     */
    public function searchCode(string $query, string $relativeDir = '', int $maxMatches = 40): array
    {
        $needle = trim($query);
        if ('' === $needle) {
            return [];
        }

        $files   = $this->listFiles($relativeDir, 2000);
        $matches = [];

        foreach ($files as $relPath) {
            $fullPath = base_path($relPath);
            $size     = @filesize($fullPath);
            if (false === $size || $size > 262144) {
                continue;
            }
            $content = @file_get_contents($fullPath);
            if (false === $content || false === stripos($content, $needle)) {
                continue;
            }

            $lines = explode("\n", $content);
            foreach ($lines as $idx => $line) {
                if (false !== stripos($line, $needle)) {
                    $matches[] = [
                        'path' => $relPath,
                        'line' => $idx + 1,
                        'text' => mb_substr(trim($line), 0, 200),
                    ];
                    if (count($matches) >= $maxMatches) {
                        return $matches;
                    }
                }
            }
        }

        return $matches;
    }

    /**
     * Prepare a code edit or creation proposal (validates path and builds unified diff).
     *
     * @return array{path: string, operation: string, original_content: ?string, new_content: string, diff: string}
     */
    public function prepareWrite(
        string $relativePath,
        ?string $newContent = null,
        ?string $search = null,
        ?string $replace = null,
    ): array {
        $normalized = $this->normalizeRelativePath($relativePath);
        $fullPath   = $this->resolveSafePath($normalized, false);
        $exists     = is_file($fullPath);
        $original   = $exists ? (string) file_get_contents($fullPath) : null;

        if (null !== $search && '' !== $search) {
            if (!$exists || null === $original) {
                throw new RuntimeException(sprintf('Cannot patch non-existent file: %s', $normalized));
            }
            if (!str_contains($original, $search)) {
                throw new RuntimeException(sprintf('Target snippet not found in %s.', $normalized));
            }
            $updated = str_replace($search, (string) ($replace ?? ''), $original);
        } elseif (null !== $newContent) {
            $updated = $newContent;
        } else {
            throw new RuntimeException('Either new_content or search/replace must be provided.');
        }

        $diff = $this->buildUnifiedDiff($normalized, $original ?? '', $updated);

        return [
            'path'             => $normalized,
            'operation'        => $exists ? 'edit' : 'create',
            'original_content' => $original,
            'new_content'      => $updated,
            'diff'             => $diff,
        ];
    }

    /**
     * Prepare a file deletion proposal.
     *
     * @return array{path: string, operation: string, original_content: string, diff: string}
     */
    public function prepareDelete(string $relativePath): array
    {
        $normalized = $this->normalizeRelativePath($relativePath);
        $fullPath   = $this->resolveSafePath($normalized, true);
        if (!is_file($fullPath)) {
            throw new RuntimeException(sprintf('File not found: %s', $normalized));
        }

        $original = (string) file_get_contents($fullPath);
        $diff     = $this->buildUnifiedDiff($normalized, $original, '');

        return [
            'path'             => $normalized,
            'operation'        => 'delete',
            'original_content' => $original,
            'diff'             => $diff,
        ];
    }

    /**
     * Apply a previously prepared hot code change, save a backup, and invalidate caches/OPcache.
     *
     * @param array<string, mixed> $payload
     *
     * @return array<string, mixed>
     */
    public function applyHotChange(string $proposalId, array $payload): array
    {
        $relativePath = (string) ($payload['path'] ?? '');
        $operation    = (string) ($payload['operation'] ?? 'edit');
        $fullPath     = $this->resolveSafePath($relativePath, 'delete' === $operation);

        $backupDir = storage_path(self::BACKUP_DIR);
        if (!is_dir($backupDir)) {
            File::makeDirectory($backupDir, 0755, true);
        }

        $backupPath = null;
        $existed    = is_file($fullPath);
        if ($existed) {
            $backupPath = $backupDir . DIRECTORY_SEPARATOR . $proposalId . '.bak';
            File::put($backupPath, (string) file_get_contents($fullPath));
        }

        if ('delete' === $operation) {
            if ($existed) {
                File::delete($fullPath);
            }
        } else {
            $dir = dirname($fullPath);
            if (!is_dir($dir)) {
                File::makeDirectory($dir, 0755, true);
            }
            $newContent = (string) ($payload['new_content'] ?? '');
            File::put($fullPath, $newContent);
        }

        $hotActions = $this->invalidateHotCaches($relativePath, $fullPath);

        return [
            'path'         => $relativePath,
            'operation'    => $operation,
            'existed'      => $existed,
            'backup_path'  => $backupPath,
            'hot_actions'  => $hotActions,
            'needs_reload' => $this->isFrontendOrViewFile($relativePath),
        ];
    }

    /**
     * Roll back an applied hot code change using its backup snapshot.
     *
     * @param array<string, mixed> $proposal
     *
     * @return array<string, mixed>
     */
    public function rollbackHotChange(array $proposal): array
    {
        $payload      = is_array($proposal['payload'] ?? null) ? $proposal['payload'] : [];
        $relativePath = (string) ($payload['path'] ?? '');
        $fullPath     = $this->resolveSafePath($relativePath, false);
        $backupPath   = $proposal['backup_path'] ?? null;

        if (is_string($backupPath) && '' !== $backupPath && is_file($backupPath)) {
            $dir = dirname($fullPath);
            if (!is_dir($dir)) {
                File::makeDirectory($dir, 0755, true);
            }
            File::put($fullPath, (string) file_get_contents($backupPath));
            $action = 'restored_from_backup';
        } elseif ('create' === ($payload['operation'] ?? '')) {
            if (is_file($fullPath)) {
                File::delete($fullPath);
            }
            $action = 'deleted_created_file';
        } else {
            throw new RuntimeException('No backup snapshot available for rollback.');
        }

        $hotActions = $this->invalidateHotCaches($relativePath, $fullPath);

        return [
            'path'         => $relativePath,
            'action'       => $action,
            'hot_actions'  => $hotActions,
            'needs_reload' => $this->isFrontendOrViewFile($relativePath),
        ];
    }

    /**
     * Validate and resolve a relative path strictly inside base_path().
     */
    public function resolveSafePath(string $relativePath, bool $mustExist): string
    {
        $normalized = $this->normalizeRelativePath($relativePath);
        if ('' === $normalized || str_starts_with($normalized, '/') || str_contains($normalized, '..')) {
            throw new RuntimeException(sprintf('Invalid or unsafe path: %s', $relativePath));
        }

        if ($this->isBlockedPath($normalized)) {
            throw new RuntimeException(sprintf('Access to protected path is blocked: %s', $normalized));
        }

        $base     = rtrim((string) realpath(base_path()), DIRECTORY_SEPARATOR);
        $fullPath = $base . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $normalized);

        if ($mustExist) {
            $real = realpath($fullPath);
            if (false === $real || (!str_starts_with($real, $base . DIRECTORY_SEPARATOR) && $real !== $base)) {
                throw new RuntimeException(sprintf('Path outside project root or missing: %s', $relativePath));
            }

            return $real;
        }

        // Verify the nearest existing parent directory is inside base_path()
        $parent = dirname($fullPath);
        while (!is_dir($parent) && $parent !== dirname($parent)) {
            $parent = dirname($parent);
        }
        $realParent = realpath($parent);
        if (false === $realParent || (!str_starts_with($realParent, $base . DIRECTORY_SEPARATOR) && $realParent !== $base)) {
            throw new RuntimeException(sprintf('Target path escapes project root: %s', $relativePath));
        }

        return $fullPath;
    }

    /**
     * Build a compact unified diff between old and new text.
     */
    public function buildUnifiedDiff(string $path, string $oldText, string $newText): string
    {
        $oldLines = '' === $oldText ? [] : explode("\n", str_replace("\r\n", "\n", $oldText));
        $newLines = '' === $newText ? [] : explode("\n", str_replace("\r\n", "\n", $newText));

        $oldCount = count($oldLines);
        $newCount = count($newLines);

        // Find common prefix and suffix to keep diffs concise and fast.
        $prefix = 0;
        while ($prefix < $oldCount && $prefix < $newCount && $oldLines[$prefix] === $newLines[$prefix]) {
            $prefix++;
        }

        $suffix = 0;
        while (
            $suffix < ($oldCount - $prefix)
            && $suffix < ($newCount - $prefix)
            && $oldLines[$oldCount - 1 - $suffix] === $newLines[$newCount - 1 - $suffix]
        ) {
            $suffix++;
        }

        $contextStart = max(0, $prefix - 3);
        $oldEnd       = $oldCount - $suffix;
        $newEnd       = $newCount - $suffix;
        $contextAfter = min(3, $suffix);

        $header = [
            sprintf('--- a/%s', $path),
            sprintf('+++ b/%s', $path),
            sprintf(
                '@@ -%d,%d +%d,%d @@',
                $contextStart + 1,
                ($oldEnd - $contextStart) + $contextAfter,
                $contextStart + 1,
                ($newEnd - $contextStart) + $contextAfter
            ),
        ];

        $body = [];
        for ($i = $contextStart; $i < $prefix; $i++) {
            $body[] = ' ' . $oldLines[$i];
        }
        for ($i = $prefix; $i < $oldEnd; $i++) {
            $body[] = '-' . $oldLines[$i];
        }
        for ($i = $prefix; $i < $newEnd; $i++) {
            $body[] = '+' . $newLines[$i];
        }
        for ($i = 0; $i < $contextAfter; $i++) {
            $body[] = ' ' . $oldLines[$oldEnd + $i];
        }

        return implode("\n", array_merge($header, $body));
    }

    /**
     * Invalidate PHP OPcache and relevant Laravel caches so changes take effect immediately.
     *
     * @return array<int, string>
     */
    private function invalidateHotCaches(string $relativePath, string $fullPath): array
    {
        $actions = [];

        if (str_ends_with($relativePath, '.php') && function_exists('opcache_invalidate') && is_file($fullPath)) {
            @opcache_invalidate($fullPath, true);
            $actions[] = 'opcache_invalidate';
        }

        if (str_ends_with($relativePath, '.blade.php') || str_starts_with($relativePath, 'resources/views/')) {
            try {
                Artisan::call('view:clear');
                $actions[] = 'artisan view:clear';
            } catch (\Throwable) {
                // Ignore if artisan view:clear cannot run in this context
            }
        }

        if (str_starts_with($relativePath, 'routes/')) {
            try {
                Artisan::call('route:clear');
                $actions[] = 'artisan route:clear';
            } catch (\Throwable) {
            }
        }

        if (str_starts_with($relativePath, 'config/')) {
            try {
                Artisan::call('config:clear');
                $actions[] = 'artisan config:clear';
            } catch (\Throwable) {
            }
        }

        return $actions;
    }

    private function isFrontendOrViewFile(string $relativePath): bool
    {
        return str_starts_with($relativePath, 'resources/views/')
            || str_starts_with($relativePath, 'resources/assets/')
            || str_starts_with($relativePath, 'public/')
            || str_ends_with($relativePath, '.blade.php')
            || str_ends_with($relativePath, '.css')
            || str_ends_with($relativePath, '.scss')
            || str_ends_with($relativePath, '.js');
    }

    private function normalizeRelativePath(string $path): string
    {
        $clean = str_replace('\\', '/', trim($path));
        $clean = ltrim($clean, './');

        return $clean;
    }

    private function isBlockedPath(string $normalizedPath): bool
    {
        $blocked = config('ai_agent.blocked_paths', [
            '.env',
            '.env.local',
            '.env.production',
            '.env.testing',
            '.git',
            'vendor',
            'node_modules',
        ]);

        if (!is_array($blocked)) {
            return false;
        }

        foreach ($blocked as $pattern) {
            $pattern = trim(str_replace('\\', '/', (string) $pattern), '/');
            if ('' === $pattern) {
                continue;
            }
            if ($normalizedPath === $pattern || str_starts_with($normalizedPath, $pattern . '/')) {
                return true;
            }
        }

        return false;
    }
}
