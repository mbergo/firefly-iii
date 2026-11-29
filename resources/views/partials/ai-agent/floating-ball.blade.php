@if(config('ai_agent.enabled', true) && auth()->check())
<style>
    #ff3-ai-ball {
        position: fixed;
        right: 24px;
        bottom: 24px;
        width: 58px;
        height: 58px;
        border-radius: 50%;
        border: 2px solid rgba(255, 255, 255, 0.35);
        background: radial-gradient(circle at 30% 30%, #38bdf8 0%, #1e6581 55%, #0f172a 100%);
        color: #fff;
        box-shadow: 0 10px 28px rgba(30, 101, 129, 0.45), 0 0 0 0 rgba(56, 189, 248, 0.45);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: grab;
        z-index: 1090;
        user-select: none;
        touch-action: none;
        transition: transform 0.18s ease, box-shadow 0.18s ease;
    }
    #ff3-ai-ball:hover {
        transform: scale(1.07);
        box-shadow: 0 14px 34px rgba(30, 101, 129, 0.6), 0 0 18px rgba(56, 189, 248, 0.45);
    }
    #ff3-ai-ball.is-dragging {
        cursor: grabbing;
        transform: scale(1.04);
        transition: none;
    }
    #ff3-ai-ball.is-thinking {
        animation: ff3-ai-pulse 1.5s infinite;
    }
    @keyframes ff3-ai-pulse {
        0% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.65); }
        70% { box-shadow: 0 0 0 16px rgba(56, 189, 248, 0); }
        100% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0); }
    }
    #ff3-ai-ball-badge {
        position: absolute;
        top: -4px;
        right: -4px;
        min-width: 20px;
        height: 20px;
        padding: 0 5px;
        border-radius: 999px;
        background: #ef4444;
        color: #fff;
        font-size: 11px;
        font-weight: 700;
        display: none;
        align-items: center;
        justify-content: center;
        border: 2px solid var(--bs-body-bg, #fff);
    }
    #ff3-ai-panel {
        position: fixed;
        right: 24px;
        bottom: 94px;
        width: min(440px, calc(100vw - 32px));
        height: min(620px, calc(100vh - 120px));
        border-radius: 16px;
        background: var(--bs-body-bg, #ffffff);
        color: var(--bs-body-color, #1f2937);
        border: 1px solid var(--bs-border-color, rgba(0, 0, 0, 0.14));
        box-shadow: 0 22px 60px rgba(0, 0, 0, 0.28);
        display: none;
        flex-direction: column;
        overflow: hidden;
        z-index: 1089;
        font-size: 0.88rem;
    }
    #ff3-ai-panel.is-open {
        display: flex;
    }
    .ff3-ai-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 14px;
        background: linear-gradient(135deg, #1e6581 0%, #0f172a 100%);
        color: #f8fafc;
        gap: 8px;
    }
    .ff3-ai-header-title {
        display: flex;
        align-items: center;
        gap: 8px;
        font-weight: 600;
        font-size: 0.94rem;
    }
    .ff3-ai-meta {
        font-size: 0.72rem;
        opacity: 0.85;
        font-weight: 400;
    }
    .ff3-ai-tabs {
        display: flex;
        border-bottom: 1px solid var(--bs-border-color, rgba(0, 0, 0, 0.12));
        background: var(--bs-tertiary-bg, rgba(0, 0, 0, 0.03));
    }
    .ff3-ai-tab {
        flex: 1;
        border: 0;
        background: transparent;
        color: inherit;
        padding: 8px 10px;
        font-size: 0.82rem;
        font-weight: 600;
        cursor: pointer;
        border-bottom: 2px solid transparent;
        opacity: 0.72;
    }
    .ff3-ai-tab.is-active {
        opacity: 1;
        border-bottom-color: #1e6581;
    }
    .ff3-ai-banner {
        padding: 8px 12px;
        font-size: 0.78rem;
        background: rgba(245, 158, 11, 0.15);
        border-bottom: 1px solid rgba(245, 158, 11, 0.35);
        display: none;
    }
    .ff3-ai-body {
        flex: 1;
        overflow-y: auto;
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .ff3-ai-msg {
        max-width: 92%;
        padding: 9px 12px;
        border-radius: 12px;
        line-height: 1.45;
        white-space: pre-wrap;
        word-break: break-word;
    }
    .ff3-ai-msg-user {
        align-self: flex-end;
        background: #1e6581;
        color: #fff;
        border-bottom-right-radius: 4px;
    }
    .ff3-ai-msg-assistant {
        align-self: flex-start;
        background: var(--bs-secondary-bg, #f1f5f9);
        color: var(--bs-body-color, #111827);
        border-bottom-left-radius: 4px;
    }
    .ff3-ai-msg-error {
        align-self: stretch;
        background: rgba(239, 68, 68, 0.14);
        border: 1px solid rgba(239, 68, 68, 0.35);
        color: inherit;
    }
    .ff3-ai-trace {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        margin-bottom: 6px;
    }
    .ff3-ai-trace-pill {
        font-size: 0.7rem;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(30, 101, 129, 0.15);
        border: 1px solid rgba(30, 101, 129, 0.3);
    }
    .ff3-ai-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        padding: 0 12px 8px;
    }
    .ff3-ai-chip {
        border: 1px solid var(--bs-border-color, rgba(0, 0, 0, 0.18));
        background: var(--bs-tertiary-bg, transparent);
        color: inherit;
        border-radius: 999px;
        padding: 4px 10px;
        font-size: 0.75rem;
        cursor: pointer;
    }
    .ff3-ai-chip:hover {
        border-color: #1e6581;
    }
    .ff3-ai-proposal {
        border: 1px solid var(--bs-border-color, rgba(0, 0, 0, 0.16));
        border-radius: 10px;
        padding: 10px;
        background: var(--bs-tertiary-bg, rgba(0, 0, 0, 0.02));
        display: flex;
        flex-direction: column;
        gap: 8px;
    }
    .ff3-ai-proposal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        flex-wrap: wrap;
    }
    .ff3-ai-badge {
        font-size: 0.68rem;
        font-weight: 700;
        text-transform: uppercase;
        padding: 2px 7px;
        border-radius: 6px;
    }
    .ff3-ai-badge-type { background: rgba(30, 101, 129, 0.18); color: #38bdf8; }
    html[data-bs-theme="light"] .ff3-ai-badge-type { color: #1e6581; }
    .ff3-ai-badge-high { background: rgba(239, 68, 68, 0.18); color: #ef4444; }
    .ff3-ai-badge-medium { background: rgba(245, 158, 11, 0.2); color: #d97706; }
    .ff3-ai-badge-applied { background: rgba(34, 197, 94, 0.2); color: #16a34a; }
    .ff3-ai-badge-rejected { background: rgba(107, 114, 128, 0.2); color: #6b7280; }
    .ff3-ai-diff {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 0.74rem;
        line-height: 1.4;
        max-height: 210px;
        overflow: auto;
        border-radius: 8px;
        padding: 8px;
        background: #0f172a;
        color: #e2e8f0;
        margin: 0;
    }
    .ff3-ai-diff-add { color: #4ade80; display: block; }
    .ff3-ai-diff-del { color: #f87171; display: block; }
    .ff3-ai-diff-hunk { color: #38bdf8; display: block; }
    .ff3-ai-diff-ctx { color: #cbd5e1; display: block; }
    .ff3-ai-proposal-actions {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
    }
    .ff3-ai-footer {
        display: flex;
        gap: 8px;
        padding: 10px 12px;
        border-top: 1px solid var(--bs-border-color, rgba(0, 0, 0, 0.12));
        background: var(--bs-body-bg, #fff);
    }
    #ff3-ai-input {
        flex: 1;
        resize: none;
        min-height: 38px;
        max-height: 110px;
        border-radius: 10px;
        padding: 8px 10px;
        font-size: 0.86rem;
    }
</style>

<button
    id="ff3-ai-ball"
    type="button"
    title="AI Agent (Ctrl+Shift+K) — Drag to move"
    aria-label="Open AI Agent"
>
    <i class="bi bi-stars" style="font-size: 1.45rem;"></i>
    <span id="ff3-ai-ball-badge">0</span>
</button>

<section id="ff3-ai-panel" aria-label="Firefly III AI Agent">
    <div class="ff3-ai-header">
        <div>
            <div class="ff3-ai-header-title">
                <i class="bi bi-stars"></i>
                <span>Firefly AI Agent</span>
            </div>
            <div class="ff3-ai-meta" id="ff3-ai-meta">Connecting...</div>
        </div>
        <div class="d-flex align-items-center gap-1">
            <button type="button" class="btn btn-sm btn-outline-light border-0" id="ff3-ai-clear" title="Clear chat">
                <i class="bi bi-trash"></i>
            </button>
            <button type="button" class="btn btn-sm btn-outline-light border-0" id="ff3-ai-close" title="Close">
                <i class="bi bi-x-lg"></i>
            </button>
        </div>
    </div>

    <div class="ff3-ai-tabs">
        <button type="button" class="ff3-ai-tab is-active" id="ff3-ai-tab-chat">Chat</button>
        <button type="button" class="ff3-ai-tab" id="ff3-ai-tab-approvals">
            Approvals (<span id="ff3-ai-pending-count">0</span>)
        </button>
    </div>

    <div class="ff3-ai-banner" id="ff3-ai-banner"></div>

    <div class="ff3-ai-body" id="ff3-ai-chat-body"></div>
    <div class="ff3-ai-body" id="ff3-ai-approvals-body" style="display:none;"></div>

    <div class="ff3-ai-chips" id="ff3-ai-chips">
        <button type="button" class="ff3-ai-chip" data-prompt="Summarize my accounts, budgets, and recent transactions.">Summarize finances</button>
        <button type="button" class="ff3-ai-chip" data-prompt="Inspect the source code for this current page and explain how it works.">Inspect page code</button>
        <button type="button" class="ff3-ai-chip" data-prompt="Propose a new expense transaction for $25 at Coffee Shop today.">New transaction</button>
    </div>

    <form class="ff3-ai-footer" id="ff3-ai-form">
        <textarea
            id="ff3-ai-input"
            class="form-control"
            rows="1"
            placeholder="Ask me to act on finances or edit code in hot..."
        ></textarea>
        <button type="submit" class="btn btn-primary btn-sm px-3" id="ff3-ai-send">
            <i class="bi bi-send-fill"></i>
        </button>
    </form>
</section>

<script nonce="{{ $JS_NONCE }}">
    (() => {
        'use strict';

        const routes = {
            status: @json(route('ai-agent.status')),
            chat: @json(route('ai-agent.chat')),
            approveBase: @json(url('ai-agent/proposals')),
        };

        const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
        const ball = document.getElementById('ff3-ai-ball');
        const badge = document.getElementById('ff3-ai-ball-badge');
        const panel = document.getElementById('ff3-ai-panel');
        const metaEl = document.getElementById('ff3-ai-meta');
        const bannerEl = document.getElementById('ff3-ai-banner');
        const chatBody = document.getElementById('ff3-ai-chat-body');
        const approvalsBody = document.getElementById('ff3-ai-approvals-body');
        const pendingCountEl = document.getElementById('ff3-ai-pending-count');
        const tabChat = document.getElementById('ff3-ai-tab-chat');
        const tabApprovals = document.getElementById('ff3-ai-tab-approvals');
        const chipsWrap = document.getElementById('ff3-ai-chips');
        const form = document.getElementById('ff3-ai-form');
        const input = document.getElementById('ff3-ai-input');
        const sendBtn = document.getElementById('ff3-ai-send');
        const closeBtn = document.getElementById('ff3-ai-close');
        const clearBtn = document.getElementById('ff3-ai-clear');

        if (!ball || !panel) {
            return;
        }

        const STORAGE_POS_KEY = 'ff3_ai_ball_pos_v1';
        const STORAGE_HIST_KEY = 'ff3_ai_chat_history_v1';

        let state = {
            open: false,
            activeTab: 'chat',
            thinking: false,
            status: null,
            proposals: [],
            history: loadHistory(),
        };

        function loadHistory() {
            try {
                const raw = sessionStorage.getItem(STORAGE_HIST_KEY);
                const parsed = raw ? JSON.parse(raw) : [];
                return Array.isArray(parsed) ? parsed : [];
            } catch {
                return [];
            }
        }

        function saveHistory() {
            try {
                sessionStorage.setItem(STORAGE_HIST_KEY, JSON.stringify(state.history.slice(-24)));
            } catch {
                // ignore storage quota errors
            }
        }

        function restoreBallPosition() {
            try {
                const raw = localStorage.getItem(STORAGE_POS_KEY);
                if (!raw) return;
                const pos = JSON.parse(raw);
                if (typeof pos.left === 'number' && typeof pos.top === 'number') {
                    const maxLeft = Math.max(8, window.innerWidth - 66);
                    const maxTop = Math.max(8, window.innerHeight - 66);
                    ball.style.left = Math.min(Math.max(8, pos.left), maxLeft) + 'px';
                    ball.style.top = Math.min(Math.max(8, pos.top), maxTop) + 'px';
                    ball.style.right = 'auto';
                    ball.style.bottom = 'auto';
                }
            } catch {
                // ignore
            }
        }

        // Draggable floating ball with click-vs-drag detection
        let dragActive = false;
        let dragMoved = false;
        let startX = 0;
        let startY = 0;
        let origLeft = 0;
        let origTop = 0;

        ball.addEventListener('pointerdown', (e) => {
            dragActive = true;
            dragMoved = false;
            const rect = ball.getBoundingClientRect();
            startX = e.clientX;
            startY = e.clientY;
            origLeft = rect.left;
            origTop = rect.top;
            ball.setPointerCapture(e.pointerId);
        });

        ball.addEventListener('pointermove', (e) => {
            if (!dragActive) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (!dragMoved && Math.hypot(dx, dy) > 5) {
                dragMoved = true;
                ball.classList.add('is-dragging');
            }
            if (dragMoved) {
                const nextLeft = Math.min(Math.max(8, origLeft + dx), window.innerWidth - 66);
                const nextTop = Math.min(Math.max(8, origTop + dy), window.innerHeight - 66);
                ball.style.left = nextLeft + 'px';
                ball.style.top = nextTop + 'px';
                ball.style.right = 'auto';
                ball.style.bottom = 'auto';
            }
        });

        ball.addEventListener('pointerup', (e) => {
            if (!dragActive) return;
            dragActive = false;
            ball.classList.remove('is-dragging');
            try { ball.releasePointerCapture(e.pointerId); } catch {}
            if (dragMoved) {
                const rect = ball.getBoundingClientRect();
                try {
                    localStorage.setItem(STORAGE_POS_KEY, JSON.stringify({ left: rect.left, top: rect.top }));
                } catch {}
            } else {
                togglePanel();
            }
        });

        function togglePanel(forceState) {
            state.open = typeof forceState === 'boolean' ? forceState : !state.open;
            panel.classList.toggle('is-open', state.open);
            if (state.open) {
                fetchStatus();
                setTimeout(() => input.focus(), 50);
            }
        }

        document.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                togglePanel();
            }
        });

        closeBtn.addEventListener('click', () => togglePanel(false));

        clearBtn.addEventListener('click', () => {
            state.history = [];
            saveHistory();
            renderChat();
        });

        tabChat.addEventListener('click', () => switchTab('chat'));
        tabApprovals.addEventListener('click', () => switchTab('approvals'));

        function switchTab(tab) {
            state.activeTab = tab;
            tabChat.classList.toggle('is-active', tab === 'chat');
            tabApprovals.classList.toggle('is-active', tab === 'approvals');
            chatBody.style.display = tab === 'chat' ? 'flex' : 'none';
            approvalsBody.style.display = tab === 'approvals' ? 'flex' : 'none';
        }

        chipsWrap.querySelectorAll('.ff3-ai-chip').forEach((chip) => {
            chip.addEventListener('click', () => {
                const prompt = chip.getAttribute('data-prompt') || '';
                if (!prompt) return;
                input.value = prompt;
                submitChat();
            });
        });

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            submitChat();
        });

        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitChat();
            }
        });

        async function apiRequest(url, method = 'GET', payload = null) {
            const opts = {
                method,
                credentials: 'same-origin',
                headers: {
                    'Accept': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-CSRF-TOKEN': csrfToken,
                },
            };
            if (payload !== null) {
                opts.headers['Content-Type'] = 'application/json';
                opts.body = JSON.stringify(payload);
            }
            const res = await fetch(url, opts);
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(data.error || data.message || ('Request failed (' + res.status + ')'));
            }
            return data;
        }

        async function fetchStatus() {
            try {
                const data = await apiRequest(routes.status, 'GET');
                state.status = data;
                state.proposals = Array.isArray(data.proposals) ? data.proposals : [];
                const hotLabel = data.allow_hot_code_changes ? 'Hot Code ON' : 'Read-Only Code';
                metaEl.textContent = (data.provider || 'ai') + ' · ' + (data.model || 'default') + ' · ' + hotLabel;

                if (!data.configured) {
                    bannerEl.textContent = 'Set AI_AGENT_API_KEY (and AI_AGENT_PROVIDER / AI_AGENT_MODEL) in .env to activate chat.';
                    bannerEl.style.display = 'block';
                } else {
                    bannerEl.style.display = 'none';
                }
                renderApprovals();
            } catch (err) {
                metaEl.textContent = 'Offline: ' + err.message;
            }
        }

        function setThinking(flag) {
            state.thinking = flag;
            ball.classList.toggle('is-thinking', flag);
            sendBtn.disabled = flag;
            input.disabled = flag;
        }

        async function submitChat() {
            const text = input.value.trim();
            if (!text || state.thinking) return;

            switchTab('chat');
            input.value = '';
            state.history.push({ role: 'user', content: text });
            saveHistory();
            renderChat();
            setThinking(true);

            try {
                const data = await apiRequest(routes.chat, 'POST', {
                    message: text,
                    history: state.history.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
                    page_context: {
                        url: window.location.href,
                        path: window.location.pathname,
                        title: document.title,
                    },
                });

                state.history.push({
                    role: 'assistant',
                    content: data.reply || 'Done.',
                    tool_trace: data.tool_trace || [],
                    proposal_ids: (data.created_proposals || []).map((p) => p.id),
                });
                state.proposals = Array.isArray(data.proposals) ? data.proposals : state.proposals;
                saveHistory();
                renderChat();
                renderApprovals();
            } catch (err) {
                state.history.push({ role: 'error', content: err.message });
                renderChat();
            } finally {
                setThinking(false);
                input.focus();
            }
        }

        async function handleProposalAction(id, action) {
            setThinking(true);
            try {
                const url = routes.approveBase + '/' + encodeURIComponent(id) + '/' + action;
                const data = await apiRequest(url, 'POST', {});
                state.proposals = Array.isArray(data.proposals) ? data.proposals : state.proposals;
                renderApprovals();
                renderChat();
            } catch (err) {
                state.history.push({ role: 'error', content: 'Action failed: ' + err.message });
                renderChat();
                fetchStatus();
            } finally {
                setThinking(false);
            }
        }

        function renderDiffElement(diffText) {
            const pre = document.createElement('pre');
            pre.className = 'ff3-ai-diff';
            diffText.split('\n').forEach((line) => {
                const span = document.createElement('span');
                if (line.startsWith('+') && !line.startsWith('+++')) {
                    span.className = 'ff3-ai-diff-add';
                } else if (line.startsWith('-') && !line.startsWith('---')) {
                    span.className = 'ff3-ai-diff-del';
                } else if (line.startsWith('@@')) {
                    span.className = 'ff3-ai-diff-hunk';
                } else {
                    span.className = 'ff3-ai-diff-ctx';
                }
                span.textContent = line;
                pre.appendChild(span);
            });
            return pre;
        }

        function buildProposalCard(p) {
            const card = document.createElement('div');
            card.className = 'ff3-ai-proposal';

            const head = document.createElement('div');
            head.className = 'ff3-ai-proposal-head';

            const badges = document.createElement('div');
            badges.className = 'd-flex gap-1 align-items-center flex-wrap';

            const typeBadge = document.createElement('span');
            typeBadge.className = 'ff3-ai-badge ff3-ai-badge-type';
            typeBadge.textContent = (p.type || 'action').replace('_', ' ');
            badges.appendChild(typeBadge);

            const statusBadge = document.createElement('span');
            if (p.status === 'applied') {
                statusBadge.className = 'ff3-ai-badge ff3-ai-badge-applied';
                statusBadge.textContent = 'Applied Hot';
            } else if (p.status === 'rejected' || p.status === 'rolled_back') {
                statusBadge.className = 'ff3-ai-badge ff3-ai-badge-rejected';
                statusBadge.textContent = p.status.replace('_', ' ');
            } else if (p.status === 'failed') {
                statusBadge.className = 'ff3-ai-badge ff3-ai-badge-high';
                statusBadge.textContent = 'Failed';
            } else {
                statusBadge.className = 'ff3-ai-badge ' + (p.risk === 'high' ? 'ff3-ai-badge-high' : 'ff3-ai-badge-medium');
                statusBadge.textContent = (p.risk || 'medium') + ' risk · pending';
            }
            badges.appendChild(statusBadge);
            head.appendChild(badges);
            card.appendChild(head);

            const title = document.createElement('div');
            title.className = 'fw-semibold';
            title.textContent = p.title || 'Proposed Action';
            card.appendChild(title);

            if (p.summary) {
                const summary = document.createElement('div');
                summary.className = 'text-body-secondary';
                summary.style.fontSize = '0.8rem';
                summary.textContent = p.summary;
                card.appendChild(summary);
            }

            if (p.diff) {
                card.appendChild(renderDiffElement(p.diff));
            } else if (p.payload) {
                const pre = document.createElement('pre');
                pre.className = 'ff3-ai-diff';
                pre.textContent = JSON.stringify(p.payload, null, 2);
                card.appendChild(pre);
            }

            if (p.result && p.status !== 'pending') {
                const resNote = document.createElement('div');
                resNote.style.fontSize = '0.76rem';
                if (p.result.error) {
                    resNote.className = 'text-danger';
                    resNote.textContent = 'Error: ' + p.result.error;
                } else if (Array.isArray(p.result.hot_actions) && p.result.hot_actions.length > 0) {
                    resNote.className = 'text-success';
                    resNote.textContent = 'Hot reload: ' + p.result.hot_actions.join(', ');
                } else if (p.result.status) {
                    resNote.className = 'text-success';
                    resNote.textContent = 'API HTTP ' + p.result.status;
                }
                if (resNote.textContent) {
                    card.appendChild(resNote);
                }
            }

            const actions = document.createElement('div');
            actions.className = 'ff3-ai-proposal-actions';

            if (p.status === 'pending') {
                const approveBtn = document.createElement('button');
                approveBtn.type = 'button';
                approveBtn.className = 'btn btn-success btn-sm';
                approveBtn.textContent = 'Approve & Apply';
                approveBtn.addEventListener('click', () => handleProposalAction(p.id, 'approve'));
                actions.appendChild(approveBtn);

                const rejectBtn = document.createElement('button');
                rejectBtn.type = 'button';
                rejectBtn.className = 'btn btn-outline-secondary btn-sm';
                rejectBtn.textContent = 'Reject';
                rejectBtn.addEventListener('click', () => handleProposalAction(p.id, 'reject'));
                actions.appendChild(rejectBtn);
            } else if (p.status === 'applied') {
                if (p.can_rollback) {
                    const rbBtn = document.createElement('button');
                    rbBtn.type = 'button';
                    rbBtn.className = 'btn btn-outline-warning btn-sm';
                    rbBtn.textContent = 'Rollback';
                    rbBtn.addEventListener('click', () => handleProposalAction(p.id, 'rollback'));
                    actions.appendChild(rbBtn);
                }
                if (p.result && p.result.needs_reload) {
                    const reloadBtn = document.createElement('button');
                    reloadBtn.type = 'button';
                    reloadBtn.className = 'btn btn-primary btn-sm';
                    reloadBtn.textContent = 'Reload Page';
                    reloadBtn.addEventListener('click', () => window.location.reload());
                    actions.appendChild(reloadBtn);
                }
            }

            if (actions.children.length > 0) {
                card.appendChild(actions);
            }

            return card;
        }

        function renderChat() {
            chatBody.replaceChildren();

            if (state.history.length === 0) {
                const welcome = document.createElement('div');
                welcome.className = 'ff3-ai-msg ff3-ai-msg-assistant';
                welcome.textContent =
                    'Hi! I am your Firefly III AI Agent. I can inspect your finances, perform any Firefly III action, or edit this app\'s code in hot — always asking for your approval before applying changes.';
                chatBody.appendChild(welcome);
            }

            const proposalById = new Map(state.proposals.map((p) => [p.id, p]));

            state.history.forEach((msg) => {
                const wrap = document.createElement('div');
                if (msg.role === 'user') {
                    wrap.className = 'ff3-ai-msg ff3-ai-msg-user';
                    wrap.textContent = msg.content;
                    chatBody.appendChild(wrap);
                    return;
                }
                if (msg.role === 'error') {
                    wrap.className = 'ff3-ai-msg ff3-ai-msg-error';
                    wrap.textContent = msg.content;
                    chatBody.appendChild(wrap);
                    return;
                }

                wrap.className = 'ff3-ai-msg ff3-ai-msg-assistant';
                if (Array.isArray(msg.tool_trace) && msg.tool_trace.length > 0) {
                    const trace = document.createElement('div');
                    trace.className = 'ff3-ai-trace';
                    msg.tool_trace.forEach((t) => {
                        const pill = document.createElement('span');
                        pill.className = 'ff3-ai-trace-pill';
                        pill.textContent = t.label || t.tool;
                        trace.appendChild(pill);
                    });
                    wrap.appendChild(trace);
                }

                const textNode = document.createElement('div');
                textNode.textContent = msg.content || '';
                wrap.appendChild(textNode);
                chatBody.appendChild(wrap);

                if (Array.isArray(msg.proposal_ids)) {
                    msg.proposal_ids.forEach((pid) => {
                        const p = proposalById.get(pid);
                        if (p) {
                            chatBody.appendChild(buildProposalCard(p));
                        }
                    });
                }
            });

            chatBody.scrollTop = chatBody.scrollHeight;
        }

        function renderApprovals() {
            const pending = state.proposals.filter((p) => p.status === 'pending').length;
            pendingCountEl.textContent = String(pending);
            badge.textContent = String(pending);
            badge.style.display = pending > 0 ? 'flex' : 'none';

            approvalsBody.replaceChildren();
            if (state.proposals.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'text-body-secondary text-center py-4';
                empty.textContent = 'No proposed actions or hot code changes yet.';
                approvalsBody.appendChild(empty);
                return;
            }

            state.proposals.forEach((p) => {
                approvalsBody.appendChild(buildProposalCard(p));
            });
        }

        restoreBallPosition();
        renderChat();
        fetchStatus();
    })();
</script>
@endif
