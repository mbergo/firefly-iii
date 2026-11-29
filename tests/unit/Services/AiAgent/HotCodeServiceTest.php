<?php

declare(strict_types=1);

namespace Tests\Unit\Services\AiAgent;

use FireflyIII\Services\AiAgent\HotCodeService;
use RuntimeException;
use Tests\TestCase;

final class HotCodeServiceTest extends TestCase
{
    public function testBlocksPathTraversal(): void
    {
        $service = new HotCodeService();

        $this->expectException(RuntimeException::class);
        $service->resolveSafePath('../etc/passwd', false);
    }

    public function testBlocksSensitiveEnvFile(): void
    {
        $service = new HotCodeService();

        $this->expectException(RuntimeException::class);
        $service->resolveSafePath('.env', false);
    }

    public function testBuildsUnifiedDiff(): void
    {
        $service = new HotCodeService();
        $diff    = $service->buildUnifiedDiff(
            'example.txt',
            "line 1\nold line\nline 3",
            "line 1\nnew line\nline 3"
        );

        $this->assertStringContainsString('--- a/example.txt', $diff);
        $this->assertStringContainsString('+++ b/example.txt', $diff);
        $this->assertStringContainsString('-old line', $diff);
        $this->assertStringContainsString('+new line', $diff);
    }
}
