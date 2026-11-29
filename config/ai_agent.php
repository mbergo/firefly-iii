<?php

declare(strict_types=1);

return [
    /*
    |--------------------------------------------------------------------------
    | Enable Floating AI Agent
    |--------------------------------------------------------------------------
    |
    | Controls whether the floating AI agent ball and its endpoints are active.
    |
    */
    'enabled' => (bool) env('AI_AGENT_ENABLED', true),

    /*
    |--------------------------------------------------------------------------
    | LLM Provider Configuration
    |--------------------------------------------------------------------------
    |
    | Supported providers: "openai", "grok" (or "xai"), "anthropic", "gemini", "openai_compatible"
    |
    */
    'provider' => (string) env('AI_AGENT_PROVIDER', 'openai'),
    'api_key'  => (string) env('AI_AGENT_API_KEY', ''),
    'base_url' => (string) env('AI_AGENT_BASE_URL', ''),
    'model'    => (string) env('AI_AGENT_MODEL', ''),
    'timeout'  => (int) env('AI_AGENT_TIMEOUT', 90),

    /*
    |--------------------------------------------------------------------------
    | Execution & Hot Code Change Permissions
    |--------------------------------------------------------------------------
    |
    | All mutating actions always require explicit user approval in the UI.
    | Hot code changes, Artisan commands, and shell commands additionally
    | require the authenticated user to hold the "owner" (admin) role.
    |
    */
    'allow_hot_code_changes' => (bool) env('AI_AGENT_ALLOW_HOT_CODE_CHANGES', true),
    'allow_artisan_commands' => (bool) env('AI_AGENT_ALLOW_ARTISAN', true),
    'allow_shell_commands'   => (bool) env('AI_AGENT_ALLOW_SHELL', false),

    /*
    |--------------------------------------------------------------------------
    | Agent Loop & Proposal Settings
    |--------------------------------------------------------------------------
    */
    'max_tool_steps' => (int) env('AI_AGENT_MAX_STEPS', 8),
    'proposal_ttl'   => (int) env('AI_AGENT_PROPOSAL_TTL', 3600),
    'max_file_bytes' => (int) env('AI_AGENT_MAX_FILE_BYTES', 262144),

    /*
    |--------------------------------------------------------------------------
    | Protected Paths (Never Readable or Writable by the Agent)
    |--------------------------------------------------------------------------
    */
    'blocked_paths' => [
        '.env',
        '.env.local',
        '.env.production',
        '.env.testing',
        '.git',
        'vendor',
        'node_modules',
        'storage/oauth-private.key',
        'storage/oauth-public.key',
    ],
];
