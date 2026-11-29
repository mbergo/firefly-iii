(function () {
  const STORAGE_SESSION = 'ff_ai_session_id';
  const STORAGE_HISTORY = 'ff_ai_messages';
  const STORAGE_OPEN = 'ff_ai_panel_open';
  const STORAGE_POS = 'ff_ai_orb_pos';
  const STORAGE_PENDING = 'ff_ai_pending_ui_action';
  const STORAGE_SETTINGS = 'ff_ai_settings_v3';

  const MODEL_LABELS = {
    auto: 'Smart Routing',
    'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
    'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
    'openai:gpt-4.1': 'GPT-4.1',
    'openai:gpt-4.1-mini': 'GPT-4.1 Mini',
    'claude:claude-sonnet-4-5': 'Claude Sonnet 4.5',
    'claude:claude-haiku-4-5': 'Claude Haiku 4.5',
    'grok:grok-3': 'Grok 3',
    'grok:grok-3-mini': 'Grok 3 Mini',
  };

  const MODEL_PROVIDERS = {
    auto: 'gemini',
    'gemini-3.1-flash-lite': 'gemini',
    'gemini-4-hydrogen': 'gemini',
    'openai:gpt-4.1': 'openai',
    'openai:gpt-4.1-mini': 'openai',
    'claude:claude-sonnet-4-5': 'claude',
    'claude:claude-haiku-4-5': 'claude',
    'grok:grok-3': 'grok',
    'grok:grok-3-mini': 'grok',
  };

  const PROVIDER_DEFAULTS = {
    gemini: 'auto',
    openai: 'openai:gpt-4.1',
    claude: 'claude:claude-sonnet-4-5',
    grok: 'grok:grok-3',
  };

  const PROVIDER_ENV_HINTS = {
    gemini: { label: 'Gemini', envVar: 'GEMINI_API_KEY' },
    openai: { label: 'OpenAI', envVar: 'OPENAI_API_KEY' },
    claude: { label: 'Anthropic Claude', envVar: 'ANTHROPIC_API_KEY' },
    grok: { label: 'xAI Grok', envVar: 'XAI_API_KEY' },
  };

  const ROLE_LABELS = {
    bookkeeper: 'Bookkeeper',
    coach: 'Budget Coach',
    planner: 'Cashflow Planner',
    quick: 'Quick Entry',
  };

  const ALLOWED_VOICES = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir'];

  const orb = document.getElementById('ffAiOrb');
  const orbPill = document.getElementById('ffAiOrbPill');
  const panel = document.getElementById('ffAiPanel');
  const messagesEl = document.getElementById('ffAiMessages');
  const inputEl = document.getElementById('ffAiInput');
  const sendBtn = document.getElementById('ffAiSend');
  const closeBtn = document.getElementById('ffAiClose');
  const resetBtn = document.getElementById('ffAiReset');
  const subtitleEl = document.getElementById('ffAiSubtitle');
  const settingsModal = document.getElementById('ffAiSettingsModal');
  const settingsForm = document.getElementById('ffAiSettingsForm');
  const modelSelect = document.getElementById('ffAiModelSelect');
  const topbarModelLabel = document.getElementById('ffTopbarModelLabel');
  const roleSelect = document.getElementById('ffAiRoleSelect');
  const voiceSelect = document.getElementById('ffAiVoiceSelect');
  const thinkingSelect = document.getElementById('ffAiThinkingSelect');
  const modeSelect = document.getElementById('ffAiModeSelect');
  const rolesBar = document.getElementById('ffAiRolesBar');

  const voiceBtn = document.getElementById('ffAiVoiceBtn');
  const voiceBar = document.getElementById('ffAiVoiceBar');
  const voiceStatusEl = document.getElementById('ffAiVoiceStatus');
  const voiceWaveEl = document.getElementById('ffAiVoiceWave');
  const muteBtn = document.getElementById('ffAiMuteBtn');
  const endVoiceBtn = document.getElementById('ffAiEndVoiceBtn');
  const refreshNowBtn = document.getElementById('ffAiRefreshNowBtn');

  const dictateBtn = document.getElementById('ffAiDictateBtn');
  const audioUploadBtn = document.getElementById('ffAiAudioUploadBtn');
  const audioFileInput = document.getElementById('ffAiAudioFileInput');
  const dictateBar = document.getElementById('ffAiDictateBar');
  const dictateLabelEl = document.getElementById('ffAiDictateLabel');
  const dictatePrimaryBtn = document.getElementById('ffAiDictatePrimaryBtn');
  const dictateSecondaryBtn = document.getElementById('ffAiDictateSecondaryBtn');

  if (!orb || !panel || !messagesEl || !inputEl || !sendBtn) return;

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          model: MODEL_LABELS[parsed.model] ? parsed.model : 'auto',
          assistantRole: ROLE_LABELS[parsed.assistantRole] ? parsed.assistantRole : 'bookkeeper',
          voiceName: ALLOWED_VOICES.indexOf(parsed.voiceName) !== -1 ? parsed.voiceName : 'Zephyr',
          thinkingLevel:
            parsed.thinkingLevel === 'MEDIUM' ||
            parsed.thinkingLevel === 'HIGH' ||
            parsed.thinkingLevel === 'XHIGH'
              ? parsed.thinkingLevel
              : 'LOW',
          interactionMode: parsed.interactionMode === 'review' ? 'review' : 'direct',
        };
      }
    } catch {
      // ignore
    }
    return {
      model: 'auto',
      assistantRole: 'bookkeeper',
      voiceName: 'Zephyr',
      thinkingLevel: 'LOW',
      interactionMode: 'direct',
    };
  }

  function saveSettings(next) {
    try {
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  let aiSettings = loadSettings();
  let voiceState = 'idle'; // 'idle' | 'connecting' | 'listening'
  let voiceIsSpeaking = false;
  let voiceIsMuted = false;
  let pendingRefreshAfterVoice = false;

  // Live streaming transcript buffers for current voice turn
  let liveInputDraft = '';
  let liveOutputDraft = '';
  let liveTurnActions = [];

  // Audio dictation / Gemini 3.5 Transcribe state
  let dictateState = 'idle'; // 'idle' | 'recording' | 'transcribing' | 'ready'
  let mediaRecorder = null;
  let dictateStream = null;
  let dictateChunks = [];
  let dictateSeconds = 0;
  let dictateTimer = null;
  let dictateCancelled = false;

  function syncRoleTabs() {
    if (!rolesBar) return;
    rolesBar.querySelectorAll('[data-ai-role]').forEach(function (btn) {
      const role = btn.getAttribute('data-ai-role');
      const isActive = role === aiSettings.assistantRole;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
  }

  function updateSubtitle() {
    const modelLabel = MODEL_LABELS[aiSettings.model] || aiSettings.model;
    if (topbarModelLabel) {
      topbarModelLabel.textContent = modelLabel;
    }
    if (!subtitleEl) return;
    const h1 = document.querySelector('.page-header h1');
    const pageLabel = h1 ? h1.childNodes[0].textContent.trim() : document.title.split('—')[0].trim();
    const roleLabel = ROLE_LABELS[aiSettings.assistantRole] || 'Bookkeeper';
    if (voiceState !== 'idle') {
      subtitleEl.textContent = 'Live Voice (' + aiSettings.voiceName + ') · ' + roleLabel;
      return;
    }
    subtitleEl.textContent = roleLabel + ' · ' + modelLabel + ' · ' + (pageLabel || 'Firefly III');
  }

  if (rolesBar) {
    rolesBar.querySelectorAll('[data-ai-role]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nextRole = btn.getAttribute('data-ai-role');
        if (!nextRole || !ROLE_LABELS[nextRole]) return;
        aiSettings = Object.assign({}, aiSettings, { assistantRole: nextRole });
        saveSettings(aiSettings);
        syncRoleTabs();
        updateSubtitle();
        if (!messages.length) {
          renderMessages();
        }
      });
    });
  }

  syncRoleTabs();

  const FORM_MODAL_MAP = {
    transaction: { modalId: 'createTxModal', path: '/transactions' },
    account: { modalId: 'createAccountModal', path: '/accounts' },
    budget: { modalId: 'createBudgetModal', path: '/budgets' },
    category: { modalId: 'createCategoryModal', path: '/categories' },
    piggy_bank: { modalId: 'createPiggyModal', path: '/piggy-banks' },
    bill: { modalId: 'createBillModal', path: '/bills' },
  };

  function getSessionId() {
    let id = sessionStorage.getItem(STORAGE_SESSION);
    if (!id) {
      id = 'ff-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      sessionStorage.setItem(STORAGE_SESSION, id);
    }
    return id;
  }

  function loadMessages() {
    try {
      const raw = sessionStorage.getItem(STORAGE_HISTORY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveMessages(msgs) {
    try {
      sessionStorage.setItem(STORAGE_HISTORY, JSON.stringify(msgs.slice(-40)));
    } catch {
      // ignore storage quota issues
    }
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatReplyText(text) {
    const safe = escapeHtml(text);
    return safe
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br />');
  }

  function getPageSuggestions() {
    if (aiSettings.assistantRole === 'coach') {
      return [
        'Analyze my spending this month and flag any budgets at risk',
        'How much more can I safely move into my piggy banks this month?',
        'Suggest realistic budget limits based on my current cash flow',
      ];
    }
    if (aiSettings.assistantRole === 'planner') {
      return [
        'Which bills are still unpaid and how much is left to spend after them?',
        'Give me a net worth and cashflow forecast for this period',
        'Create a monthly $15.99 streaming bill for Spotify with auto-match keywords',
      ];
    }
    if (aiSettings.assistantRole === 'quick') {
      return [
        'Log $48.50 groceries at Trader Joe\'s and $16.20 coffee at Roast & Crumb',
        'Add $150 to my Japan Autumn Trip piggy bank',
        'Pre-fill a new transaction form for $125 electric bill',
      ];
    }
    const p = window.location.pathname;
    if (p.startsWith('/transactions')) {
      return [
        'Pre-fill the new transaction form for a $64.50 grocery run at FreshMarket',
        'Log $14.75 coffee at Blue Bottle and $82.40 fuel at Shell today',
        'Show my unreconciled transactions and reconcile them',
      ];
    }
    if (p.startsWith('/accounts')) {
      return [
        'Create a new Asset account "Travel Checking" with $1,200 opening balance',
        'Pre-fill the account form for a new Rewards Credit Card',
        'Summarize all my asset and liability balances',
      ];
    }
    if (p.startsWith('/budgets')) {
      return [
        'Create a "Healthcare" budget with a $300 limit and raise Dining to $320',
        'Pre-fill a new budget form for Weekend Leisure ($200)',
        'Which budgets am I closest to exceeding this month?',
      ];
    }
    if (p.startsWith('/piggy-banks')) {
      return [
        'Create a piggy bank "New Laptop" targeting $2,200 with $400 saved',
        'Add $250 to my Japan Autumn Trip piggy bank',
        'Pre-fill a piggy bank form for Home Office Upgrade ($1,000)',
      ];
    }
    if (p.startsWith('/bills')) {
      return [
        'Create a monthly $15.99 streaming bill for Spotify with auto-match keywords',
        'Pre-fill a new subscription form for Gym Membership ($45–$55 monthly)',
        'Which bills are still unpaid this period?',
      ];
    }
    return [
      'Log $48.50 groceries at Trader Joe\'s and $16.20 coffee at Roast & Crumb',
      'Pre-fill a new transaction form for $125 electric bill so I can review it',
      'Create a $250 "Fitness" budget and a "Summer Trip" $2,500 piggy bank',
      'Give me a quick summary of my cash flow, net worth, and unpaid bills',
    ];
  }

  let messages = loadMessages();
  let isBusy = false;
  let liveStatusText = 'Thinking...';

  function renderActionChipsHtml(actions) {
    if (!actions || !actions.length) return '';
    let html = '<div class="ff-ai-actions-list">';
    actions.forEach(function (act) {
      html +=
        '<span class="ff-ai-action-chip' +
        (act.ok ? '' : ' fail') +
        '">' +
        (act.ok ? '&#10003; ' : '&#10007; ') +
        escapeHtml(act.summary) +
        '</span>';
    });
    html += '</div>';
    return html;
  }

  function renderMessages() {
    const hasLiveDrafts = Boolean(liveInputDraft.trim() || liveOutputDraft.trim() || liveTurnActions.length);
    if (!messages.length && !hasLiveDrafts) {
      const suggestions = getPageSuggestions();
      let html =
        '<div class="ff-ai-empty">' +
        '<p class="ff-ai-empty-lead">Chat by text, dictate an audio note to transcribe, or start a live voice call — I always confirm back what you said before and after logging.</p>' +
        '<div class="ff-ai-empty-actions">' +
        '<button type="button" class="ff-ai-voice-cta ff-ai-dictate-cta" id="ffAiEmptyDictateStart">' +
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="9" y="2" width="6" height="12" rx="3" />' +
        '<path d="M5 10a7 7 0 0 0 14 0" />' +
        '<line x1="12" y1="17" x2="12" y2="21" />' +
        '<line x1="8" y1="21" x2="16" y2="21" />' +
        '</svg>' +
        '<span>Dictate Audio</span>' +
        '</button>' +
        '<button type="button" class="ff-ai-voice-cta" id="ffAiEmptyVoiceStart">' +
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<line x1="4" y1="10" x2="4" y2="14" />' +
        '<line x1="8" y1="6" x2="8" y2="18" />' +
        '<line x1="12" y1="3" x2="12" y2="21" />' +
        '<line x1="16" y1="7" x2="16" y2="17" />' +
        '<line x1="20" y1="10" x2="20" y2="14" />' +
        '</svg>' +
        '<span>Live Voice</span>' +
        '</button>' +
        '</div>' +
        '<div class="ff-ai-suggestions">';
      suggestions.forEach(function (s) {
        html += '<button type="button" class="ff-ai-suggestion" data-prompt="' + escapeHtml(s) + '">' + escapeHtml(s) + '</button>';
      });
      html += '</div></div>';
      messagesEl.innerHTML = html;

      const emptyDictateStart = document.getElementById('ffAiEmptyDictateStart');
      if (emptyDictateStart) {
        emptyDictateStart.addEventListener('click', function () {
          toggleDictation();
        });
      }

      const emptyVoiceStart = document.getElementById('ffAiEmptyVoiceStart');
      if (emptyVoiceStart) {
        emptyVoiceStart.addEventListener('click', function () {
          startVoiceConversation();
        });
      }

      messagesEl.querySelectorAll('.ff-ai-suggestion').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const prompt = btn.getAttribute('data-prompt');
          if (prompt) sendMessage(prompt);
        });
      });
      return;
    }

    let html = '';
    messages.forEach(function (m) {
      const cls = m.role === 'user' ? 'user' : (m.role === 'error' ? 'error' : 'assistant');
      html += '<div class="ff-ai-msg ' + cls + '">';
      if (m.viaVoice) {
        html += '<div class="ff-ai-msg-meta">' + (m.role === 'user' ? 'Voice · You said' : 'Voice · Firefly AI') + '</div>';
      } else if (m.role === 'assistant' && m.modelLabel) {
        html += '<div class="ff-ai-msg-meta">' + escapeHtml(m.modelLabel) + '</div>';
      }
      html += '<div>' + formatReplyText(m.text) + '</div>';
      html += renderActionChipsHtml(m.actions);
      html += '</div>';
    });

    if (liveInputDraft.trim()) {
      html +=
        '<div class="ff-ai-msg user streaming">' +
        '<div class="ff-ai-msg-meta">Voice · Hearing you...</div>' +
        '<div>' + formatReplyText(liveInputDraft.trim()) + '</div>' +
        '</div>';
    }

    if (liveOutputDraft.trim() || liveTurnActions.length) {
      html +=
        '<div class="ff-ai-msg assistant streaming">' +
        '<div class="ff-ai-msg-meta">Voice · Firefly AI</div>' +
        '<div>' + formatReplyText(liveOutputDraft.trim() || 'Working on your request...') + '</div>' +
        renderActionChipsHtml(liveTurnActions) +
        '</div>';
    }

    if (isBusy) {
      html +=
        '<div class="ff-ai-typing"><span class="ff-ai-spinner"></span><span class="ff-ai-typing-label">' +
        escapeHtml(liveStatusText) +
        '</span></div>';
    }

    messagesEl.innerHTML = html;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function flushLiveTranscriptTurn() {
    let changed = false;
    if (liveInputDraft.trim()) {
      messages.push({
        role: 'user',
        text: liveInputDraft.trim(),
        viaVoice: true,
      });
      liveInputDraft = '';
      changed = true;
    }
    if (liveOutputDraft.trim() || liveTurnActions.length) {
      messages.push({
        role: 'assistant',
        text: liveOutputDraft.trim() || 'Done.',
        actions: liveTurnActions.slice(),
        viaVoice: true,
      });
      liveOutputDraft = '';
      liveTurnActions = [];
      changed = true;
    }
    if (changed) {
      saveMessages(messages);
      renderMessages();
    }
  }

  // --- Audio Recording & Gemini 3.5 Transcribe ---
  function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function updateDictateUi() {
    if (!dictateBar) return;
    const active = dictateState !== 'idle';
    dictateBar.classList.toggle('active', active);
    dictateBar.classList.toggle('recording', dictateState === 'recording');
    dictateBar.classList.toggle('transcribing', dictateState === 'transcribing');
    dictateBar.classList.toggle('ready', dictateState === 'ready');

    if (dictateBtn) {
      dictateBtn.classList.toggle('recording', dictateState === 'recording');
      dictateBtn.disabled = dictateState === 'transcribing';
    }
    if (audioUploadBtn) {
      audioUploadBtn.disabled = dictateState === 'recording' || dictateState === 'transcribing';
    }

    if (dictateState === 'recording') {
      if (dictateLabelEl) dictateLabelEl.textContent = 'Recording ' + formatDuration(dictateSeconds) + ' — speak clearly';
      if (dictateSecondaryBtn) {
        dictateSecondaryBtn.style.display = 'inline-block';
        dictateSecondaryBtn.textContent = 'Cancel';
      }
      if (dictatePrimaryBtn) {
        dictatePrimaryBtn.style.display = 'inline-block';
        dictatePrimaryBtn.textContent = 'Stop & Transcribe';
      }
    } else if (dictateState === 'transcribing') {
      if (dictateLabelEl) dictateLabelEl.textContent = 'Transcribing with Gemini 3.5 Transcribe...';
      if (dictateSecondaryBtn) dictateSecondaryBtn.style.display = 'none';
      if (dictatePrimaryBtn) dictatePrimaryBtn.style.display = 'none';
    } else if (dictateState === 'ready') {
      if (dictateLabelEl) dictateLabelEl.textContent = 'Transcribed — confirm below or tap Send';
      if (dictateSecondaryBtn) {
        dictateSecondaryBtn.style.display = 'inline-block';
        dictateSecondaryBtn.textContent = 'Dismiss';
      }
      if (dictatePrimaryBtn) {
        dictatePrimaryBtn.style.display = 'inline-block';
        dictatePrimaryBtn.textContent = 'Send Now';
      }
    }
  }

  function cleanupDictateRecorder() {
    if (dictateTimer) {
      clearInterval(dictateTimer);
      dictateTimer = null;
    }
    if (dictateStream) {
      dictateStream.getTracks().forEach(function (t) {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      dictateStream = null;
    }
    mediaRecorder = null;
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onloadend = function () {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = function () {
        reject(new Error('Failed to read audio recording.'));
      };
      reader.readAsDataURL(blob);
    });
  }

  async function transcribeAudioBlob(blob, mimeType) {
    dictateState = 'transcribing';
    updateDictateUi();

    try {
      const audioBase64 = await blobToBase64(blob);
      const resp = await fetch('/api/v1/ai/transcribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: audioBase64,
          mimeType: mimeType || blob.type || 'audio/webm',
        }),
      });
      const data = await resp.json().catch(function () {
        return null;
      });
      if (!resp.ok || !data) {
        throw new Error((data && data.error) || 'Audio transcription failed (' + resp.status + ')');
      }

      const transcript = String(data.transcript || '').trim();
      if (!transcript) {
        dictateState = 'idle';
        updateDictateUi();
        messages.push({
          role: 'error',
          text: 'No speech was detected in that audio clip. Please try speaking closer to the microphone.',
        });
        saveMessages(messages);
        renderMessages();
        return;
      }

      const existing = inputEl.value.trim();
      inputEl.value = existing ? existing + ' ' + transcript : transcript;
      inputEl.style.height = '38px';
      inputEl.style.height = Math.min(110, inputEl.scrollHeight) + 'px';
      inputEl.focus();

      dictateState = 'ready';
      updateDictateUi();
    } catch (err) {
      dictateState = 'idle';
      updateDictateUi();
      messages.push({
        role: 'error',
        text: err && err.message ? err.message : 'Unable to transcribe audio.',
      });
      saveMessages(messages);
      renderMessages();
    }
  }

  async function startDictation() {
    if (liveClient && liveClient.isActive) {
      liveClient.stop(false);
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      messages.push({
        role: 'error',
        text: 'Audio recording is not supported in this browser. You can still upload an audio file to transcribe.',
      });
      renderMessages();
      return;
    }

    try {
      dictateStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const msg =
        err && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Please allow microphone access to dictate audio.'
          : 'Could not access microphone: ' + (err && err.message ? err.message : 'unknown error');
      messages.push({ role: 'error', text: msg });
      renderMessages();
      return;
    }

    const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
    let chosenMime = '';
    for (let i = 0; i < mimeCandidates.length; i++) {
      if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(mimeCandidates[i])) {
        chosenMime = mimeCandidates[i];
        break;
      }
    }

    dictateChunks = [];
    dictateCancelled = false;
    dictateSeconds = 0;

    try {
      mediaRecorder = chosenMime
        ? new MediaRecorder(dictateStream, { mimeType: chosenMime })
        : new MediaRecorder(dictateStream);
    } catch {
      mediaRecorder = new MediaRecorder(dictateStream);
    }

    mediaRecorder.ondataavailable = function (e) {
      if (e.data && e.data.size > 0) {
        dictateChunks.push(e.data);
      }
    };

    mediaRecorder.onstop = function () {
      const wasCancelled = dictateCancelled;
      const mime = (mediaRecorder && mediaRecorder.mimeType) || chosenMime || 'audio/webm';
      const chunks = dictateChunks.slice();
      cleanupDictateRecorder();

      if (wasCancelled || !chunks.length) {
        dictateState = 'idle';
        updateDictateUi();
        return;
      }

      const blob = new Blob(chunks, { type: mime });
      transcribeAudioBlob(blob, mime);
    };

    mediaRecorder.start(250);
    dictateState = 'recording';
    updateDictateUi();

    dictateTimer = setInterval(function () {
      dictateSeconds += 1;
      updateDictateUi();
      if (dictateSeconds >= 120 && mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
      }
    }, 1000);
  }

  function stopDictation(cancel) {
    dictateCancelled = Boolean(cancel);
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
    } else {
      cleanupDictateRecorder();
      dictateState = 'idle';
      updateDictateUi();
    }
  }

  function toggleDictation() {
    if (!panel.classList.contains('open')) {
      setPanelOpen(true);
    }
    if (dictateState === 'recording') {
      stopDictation(false);
    } else if (dictateState === 'idle' || dictateState === 'ready') {
      startDictation();
    }
  }

  if (dictateBtn) {
    dictateBtn.addEventListener('click', function () {
      toggleDictation();
    });
  }

  if (dictatePrimaryBtn) {
    dictatePrimaryBtn.addEventListener('click', function () {
      if (dictateState === 'recording') {
        stopDictation(false);
      } else if (dictateState === 'ready') {
        dictateState = 'idle';
        updateDictateUi();
        sendMessage(inputEl.value);
      }
    });
  }

  if (dictateSecondaryBtn) {
    dictateSecondaryBtn.addEventListener('click', function () {
      if (dictateState === 'recording') {
        stopDictation(true);
      } else if (dictateState === 'ready') {
        dictateState = 'idle';
        updateDictateUi();
      }
    });
  }

  if (audioUploadBtn && audioFileInput) {
    audioUploadBtn.addEventListener('click', function () {
      audioFileInput.value = '';
      audioFileInput.click();
    });

    audioFileInput.addEventListener('change', function () {
      const file = audioFileInput.files && audioFileInput.files[0];
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) {
        messages.push({
          role: 'error',
          text: 'Audio file is too large (max 10 MB). Please upload a shorter clip.',
        });
        renderMessages();
        return;
      }
      transcribeAudioBlob(file, file.type || 'audio/mp3');
    });
  }

  // --- Live Voice Integration (Gemini 3.8 Live) ---
  function updateVoiceUi() {
    const active = voiceState !== 'idle';
    if (voiceBar) {
      voiceBar.classList.toggle('active', active);
      voiceBar.classList.toggle('speaking', active && voiceIsSpeaking);
      voiceBar.classList.toggle('muted', active && voiceIsMuted);
    }
    if (voiceBtn) {
      voiceBtn.classList.toggle('active', active);
      voiceBtn.setAttribute(
        'title',
        active ? 'End live voice conversation' : 'Live two-way voice conversation (Gemini 3.8 Live)'
      );
    }
    orb.classList.toggle('voice-active', active);
    orb.classList.toggle('voice-speaking', active && voiceIsSpeaking);

    if (voiceStatusEl) {
      if (voiceState === 'connecting') {
        voiceStatusEl.textContent = 'Connecting live voice...';
      } else if (voiceIsMuted) {
        voiceStatusEl.textContent = 'Microphone muted';
      } else if (voiceIsSpeaking) {
        voiceStatusEl.textContent = 'Firefly AI speaking...';
      } else {
        voiceStatusEl.textContent = 'Listening — speak anytime';
      }
    }

    if (muteBtn) {
      muteBtn.textContent = voiceIsMuted ? 'Unmute' : 'Mute';
      muteBtn.classList.toggle('is-muted', voiceIsMuted);
    }

    if (refreshNowBtn) {
      refreshNowBtn.style.display = active && pendingRefreshAfterVoice ? 'inline-block' : 'none';
    }

    updateSubtitle();
  }

  function updateMicWaveBars(level) {
    if (!voiceWaveEl || voiceIsSpeaking || voiceIsMuted || voiceState !== 'listening') return;
    const bars = voiceWaveEl.querySelectorAll('span');
    const multipliers = [0.65, 1.0, 0.85, 0.55];
    bars.forEach(function (bar, idx) {
      const scale = Math.max(0.28, Math.min(1, 0.28 + level * multipliers[idx % multipliers.length]));
      bar.style.transform = 'scaleY(' + scale.toFixed(2) + ')';
    });
  }

  const liveClient = window.FireflyLiveVoice
    ? new window.FireflyLiveVoice({
        onStateChange: function (nextState) {
          voiceState = nextState;
          if (nextState === 'idle') {
            voiceIsSpeaking = false;
            voiceIsMuted = false;
          }
          updateVoiceUi();
        },
        onSpeakingChange: function (speaking) {
          voiceIsSpeaking = speaking;
          updateVoiceUi();
        },
        onMuteChange: function (muted) {
          voiceIsMuted = muted;
          updateVoiceUi();
        },
        onLevel: function (level) {
          updateMicWaveBars(level);
        },
        onInputTranscript: function (chunk) {
          if (liveOutputDraft.trim() || liveTurnActions.length) {
            flushLiveTranscriptTurn();
          }
          liveInputDraft += chunk;
          renderMessages();
        },
        onOutputTranscript: function (chunk) {
          if (liveInputDraft.trim()) {
            messages.push({
              role: 'user',
              text: liveInputDraft.trim(),
              viaVoice: true,
            });
            liveInputDraft = '';
            saveMessages(messages);
          }
          liveOutputDraft += chunk;
          renderMessages();
        },
        onAction: function (action) {
          liveTurnActions.push(action);
          renderMessages();
        },
        onUiActions: function (payload) {
          if (payload && payload.mutated) {
            pendingRefreshAfterVoice = true;
            updateVoiceUi();
          }
          const acts = (payload && payload.uiActions) || [];
          for (let i = 0; i < acts.length; i++) {
            const act = acts[i];
            if (act.type === 'fill_form') {
              const spec = FORM_MODAL_MAP[act.form];
              if (spec && document.getElementById(spec.modalId)) {
                executeFillFormOnCurrentPage(act);
              }
            }
          }
        },
        onInterrupted: function () {
          flushLiveTranscriptTurn();
        },
        onTurnComplete: function () {
          if (!liveOutputDraft.trim() && liveTurnActions.length && !liveInputDraft.trim()) {
            return;
          }
          flushLiveTranscriptTurn();
        },
        onError: function (errMsg) {
          flushLiveTranscriptTurn();
          messages.push({
            role: 'error',
            text: errMsg || 'Live voice session encountered an error.',
          });
          saveMessages(messages);
          renderMessages();
        },
        onStopped: function () {
          flushLiveTranscriptTurn();
          if (pendingRefreshAfterVoice) {
            pendingRefreshAfterVoice = false;
            setTimeout(function () {
              window.location.reload();
            }, 350);
          }
        },
      })
    : null;

  function startVoiceConversation() {
    if (dictateState === 'recording') {
      stopDictation(true);
    }
    if (!liveClient) {
      messages.push({
        role: 'error',
        text: 'Live voice module is unavailable. Please refresh the page.',
      });
      renderMessages();
      return;
    }
    if (!panel.classList.contains('open')) {
      setPanelOpen(true);
    }
    if (liveClient.isActive) {
      liveClient.stop(false);
      return;
    }
    pendingRefreshAfterVoice = false;
    liveClient.start({
      currentPath: window.location.pathname + window.location.search,
      pageTitle: document.title.split('—')[0].trim() || 'Dashboard',
      voiceName: aiSettings.voiceName || 'Zephyr',
      interactionMode: aiSettings.interactionMode || 'direct',
      assistantRole: aiSettings.assistantRole || 'bookkeeper',
    });
  }

  if (voiceBtn) {
    voiceBtn.addEventListener('click', function () {
      startVoiceConversation();
    });
  }

  if (muteBtn) {
    muteBtn.addEventListener('click', function () {
      if (liveClient && liveClient.isActive) {
        liveClient.toggleMute();
      }
    });
  }

  if (endVoiceBtn) {
    endVoiceBtn.addEventListener('click', function () {
      if (liveClient && liveClient.isActive) {
        liveClient.stop(false);
      }
    });
  }

  if (refreshNowBtn) {
    refreshNowBtn.addEventListener('click', function () {
      if (liveClient && liveClient.isActive) {
        liveClient.stop(false);
      } else {
        window.location.reload();
      }
    });
  }

  // --- Positioning & Dragging ---
  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function positionPanelRelativeToOrb() {
    const rect = orb.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pw = Math.min(390, vw - 28);
    const ph = Math.min(560, vh - 110);

    let left = rect.right - pw;
    if (left < 14) left = 14;
    if (left + pw > vw - 14) left = vw - pw - 14;

    let top = rect.top - ph - 12;
    if (top < 62) {
      top = rect.bottom + 12;
    }
    if (top + ph > vh - 14) {
      top = Math.max(62, vh - ph - 14);
    }

    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
  }

  function applyOrbPos(left, top) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const clampedLeft = clamp(left, 12, vw - 72);
    const clampedTop = clamp(top, 60, vh - 72);
    orb.style.left = clampedLeft + 'px';
    orb.style.top = clampedTop + 'px';
    orb.style.right = 'auto';
    orb.style.bottom = 'auto';
    if (orbPill) orbPill.classList.add('hidden');
    positionPanelRelativeToOrb();
    try {
      sessionStorage.setItem(STORAGE_POS, JSON.stringify({ left: clampedLeft, top: clampedTop }));
    } catch {
      // ignore
    }
  }

  (function restoreOrbPos() {
    try {
      const raw = sessionStorage.getItem(STORAGE_POS);
      if (raw) {
        const pos = JSON.parse(raw);
        if (typeof pos.left === 'number' && typeof pos.top === 'number') {
          applyOrbPos(pos.left, pos.top);
        }
      }
    } catch {
      // ignore
    }
  })();

  let dragState = null;

  orb.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    const rect = orb.getBoundingClientRect();
    dragState = {
      startX: e.clientX,
      startY: e.clientY,
      origLeft: rect.left,
      origTop: rect.top,
      moved: false,
    };
    orb.setPointerCapture(e.pointerId);
  });

  orb.addEventListener('pointermove', function (e) {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) > 6) {
      dragState.moved = true;
      orb.classList.add('dragging');
    }
    if (dragState.moved) {
      applyOrbPos(dragState.origLeft + dx, dragState.origTop + dy);
    }
  });

  orb.addEventListener('pointerup', function (e) {
    if (!dragState) return;
    const wasDrag = dragState.moved;
    dragState = null;
    orb.classList.remove('dragging');
    try {
      orb.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (!wasDrag) {
      togglePanel();
    }
  });

  window.addEventListener('resize', function () {
    if (orb.style.left && orb.style.top) {
      applyOrbPos(parseFloat(orb.style.left), parseFloat(orb.style.top));
    } else if (panel.classList.contains('open')) {
      positionPanelRelativeToOrb();
    }
  });

  function syncOrbPillVisibility() {
    if (!orbPill) return;
    const isOpen = panel.classList.contains('open');
    const hasCustomPos = Boolean(orb.style.left && orb.style.top);
    orbPill.classList.toggle('hidden', isOpen || hasCustomPos);
  }

  function setPanelOpen(open) {
    panel.classList.toggle('open', open);
    orb.classList.remove('has-unread');
    sessionStorage.setItem(STORAGE_OPEN, open ? '1' : '0');
    syncOrbPillVisibility();
    if (open) {
      positionPanelRelativeToOrb();
      renderMessages();
      setTimeout(function () {
        inputEl.focus();
      }, 30);
    }
  }

  function togglePanel() {
    setPanelOpen(!panel.classList.contains('open'));
  }

  if (orbPill) {
    orbPill.addEventListener('click', function () {
      togglePanel();
    });
    syncOrbPillVisibility();
  }

  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePanel();
    }
  });

  if (closeBtn) {
    closeBtn.addEventListener('click', function () {
      setPanelOpen(false);
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', async function () {
      if (liveClient && liveClient.isActive) {
        pendingRefreshAfterVoice = false;
        liveClient.stop(false);
      }
      if (dictateState === 'recording') {
        stopDictation(true);
      } else {
        dictateState = 'idle';
        updateDictateUi();
      }
      liveInputDraft = '';
      liveOutputDraft = '';
      liveTurnActions = [];
      messages = [];
      saveMessages(messages);
      renderMessages();
      try {
        await fetch('/api/v1/ai/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: getSessionId() }),
        });
      } catch {
        // ignore
      }
    });
  }

  // --- Live Form Filling Engine ---
  function executeFillFormOnCurrentPage(action) {
    const spec = FORM_MODAL_MAP[action.form];
    if (!spec) return false;
    const modal = document.getElementById(spec.modalId);
    if (!modal) return false;

    modal.classList.add('open');
    const formEl = modal.querySelector('form');
    if (!formEl) return false;

    const fields = action.fields || {};
    Object.keys(fields).forEach(function (fieldName) {
      const value = fields[fieldName];
      if (value === undefined || value === null) return;
      const el = formEl.querySelector('[name="' + CSS.escape(fieldName) + '"]');
      if (!el) return;

      if (el.type === 'checkbox') {
        el.checked = Boolean(value);
      } else if (el.tagName === 'SELECT') {
        const strVal = String(value);
        let matched = false;
        for (let i = 0; i < el.options.length; i++) {
          if (
            el.options[i].value === strVal ||
            el.options[i].text.toLowerCase().includes(strVal.toLowerCase())
          ) {
            el.selectedIndex = i;
            matched = true;
            break;
          }
        }
        if (!matched) el.value = strVal;
      } else {
        el.value = String(value);
      }

      el.classList.remove('ff-ai-filled');
      void el.offsetWidth;
      el.classList.add('ff-ai-filled');
    });

    if (action.submit) {
      setTimeout(function () {
        formEl.submit();
      }, 350);
    }
    return true;
  }

  function runUiActions(uiActions) {
    if (!Array.isArray(uiActions) || !uiActions.length) return;

    for (let i = 0; i < uiActions.length; i++) {
      const act = uiActions[i];
      if (act.type === 'fill_form') {
        const spec = FORM_MODAL_MAP[act.form];
        if (!spec) continue;
        const alreadyHasModal = Boolean(document.getElementById(spec.modalId));
        if (alreadyHasModal) {
          executeFillFormOnCurrentPage(act);
        } else {
          sessionStorage.setItem(STORAGE_PENDING, JSON.stringify(act));
          window.location.href = act.path || spec.path;
        }
        return;
      }
      if (act.type === 'navigate' && act.path) {
        if (window.location.pathname + window.location.search !== act.path) {
          window.location.href = act.path;
        }
        return;
      }
      if (act.type === 'refresh') {
        setTimeout(function () {
          window.location.reload();
        }, 420);
        return;
      }
    }
  }

  // Execute any pending cross-page fill_form action after navigation
  (function runPendingAction() {
    const raw = sessionStorage.getItem(STORAGE_PENDING);
    if (!raw) return;
    sessionStorage.removeItem(STORAGE_PENDING);
    try {
      const act = JSON.parse(raw);
      if (act && act.type === 'fill_form') {
        setTimeout(function () {
          executeFillFormOnCurrentPage(act);
        }, 120);
      }
    } catch {
      // ignore
    }
  })();

  // --- AI Settings Modal ---
  let providerStatusMap = {
    gemini: { configured: true, envVar: 'GEMINI_API_KEY', label: 'Gemini' },
    openai: { configured: false, envVar: 'OPENAI_API_KEY', label: 'OpenAI' },
    claude: { configured: false, envVar: 'ANTHROPIC_API_KEY', label: 'Claude' },
    grok: { configured: false, envVar: 'XAI_API_KEY', label: 'Grok' },
  };
  let activeProviderTab = MODEL_PROVIDERS[aiSettings.model] || 'gemini';
  const providerNoticeEl = document.getElementById('ffAiProviderNotice');

  function renderProviderIndicators() {
    if (!settingsModal) return;
    Object.keys(providerStatusMap).forEach(function (pid) {
      const dot = settingsModal.querySelector('[data-provider-dot="' + pid + '"]');
      if (dot) {
        dot.classList.toggle('ready', Boolean(providerStatusMap[pid] && providerStatusMap[pid].configured));
      }
    });
    updateProviderNotice(activeProviderTab);
  }

  function updateProviderNotice(providerId) {
    if (!providerNoticeEl) return;
    const status = providerStatusMap[providerId];
    const meta = PROVIDER_ENV_HINTS[providerId] || { label: providerId, envVar: '' };
    if (status && status.configured) {
      providerNoticeEl.style.display = 'none';
      providerNoticeEl.textContent = '';
    } else {
      providerNoticeEl.style.display = 'block';
      providerNoticeEl.textContent =
        meta.label +
        ' requires ' +
        meta.envVar +
        ' on the server (Settings > Secrets). You can select it now or switch back to Gemini anytime.';
    }
  }

  async function refreshProviderStatuses() {
    try {
      const resp = await fetch('/api/v1/ai/providers', { credentials: 'same-origin' });
      if (!resp.ok) return;
      const data = await resp.json();
      if (data && Array.isArray(data.providers)) {
        data.providers.forEach(function (p) {
          if (p && p.id) {
            providerStatusMap[p.id] = {
              configured: Boolean(p.configured),
              envVar: String(p.envVar || ''),
              label: String(p.label || p.id),
            };
          }
        });
        renderProviderIndicators();
      }
    } catch {
      // ignore network errors
    }
  }

  function showProviderTab(providerId, autoPickModel) {
    if (!settingsModal) return;
    activeProviderTab = PROVIDER_DEFAULTS[providerId] ? providerId : 'gemini';
    settingsModal.querySelectorAll('[data-provider-tab]').forEach(function (tab) {
      const isTab = tab.getAttribute('data-provider-tab') === activeProviderTab;
      tab.classList.toggle('active', isTab);
      tab.setAttribute('aria-selected', isTab ? 'true' : 'false');
    });
    settingsModal.querySelectorAll('[data-select-model]').forEach(function (card) {
      const matchesProvider = card.getAttribute('data-model-provider') === activeProviderTab;
      card.style.display = matchesProvider ? '' : 'none';
    });
    if (autoPickModel) {
      const currentModel = modelSelect ? modelSelect.value : aiSettings.model;
      if (MODEL_PROVIDERS[currentModel] !== activeProviderTab) {
        syncModelCards(PROVIDER_DEFAULTS[activeProviderTab]);
      }
    }
    updateProviderNotice(activeProviderTab);
  }

  function syncModelCards(selectedModel) {
    if (!settingsModal) return;
    const val = MODEL_LABELS[selectedModel] ? selectedModel : 'auto';
    if (modelSelect) modelSelect.value = val;
    settingsModal.querySelectorAll('[data-select-model]').forEach(function (card) {
      const isSelected = card.getAttribute('data-select-model') === val;
      card.classList.toggle('active', isSelected);
      card.setAttribute('aria-checked', isSelected ? 'true' : 'false');
    });
  }

  if (settingsModal) {
    settingsModal.querySelectorAll('[data-provider-tab]').forEach(function (tab) {
      tab.addEventListener('click', function () {
        const pid = tab.getAttribute('data-provider-tab');
        if (pid) showProviderTab(pid, true);
      });
    });

    settingsModal.querySelectorAll('[data-select-model]').forEach(function (card) {
      card.addEventListener('click', function () {
        const nextModel = card.getAttribute('data-select-model');
        if (nextModel) syncModelCards(nextModel);
      });
    });
  }

  function openSettingsModal() {
    if (!settingsModal) return;
    syncModelCards(aiSettings.model);
    showProviderTab(MODEL_PROVIDERS[aiSettings.model] || 'gemini', false);
    if (roleSelect) roleSelect.value = aiSettings.assistantRole || 'bookkeeper';
    if (voiceSelect) voiceSelect.value = aiSettings.voiceName || 'Zephyr';
    if (thinkingSelect) thinkingSelect.value = aiSettings.thinkingLevel;
    if (modeSelect) modeSelect.value = aiSettings.interactionMode;
    settingsModal.classList.add('open');
    refreshProviderStatuses();
  }

  function closeSettingsModal() {
    if (settingsModal) settingsModal.classList.remove('open');
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && settingsModal && settingsModal.classList.contains('open')) {
      closeSettingsModal();
    }
  });

  document.querySelectorAll('[data-open-ai-settings]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      openSettingsModal();
    });
  });

  document.querySelectorAll('[data-close-ai-settings]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      closeSettingsModal();
    });
  });

  if (settingsModal) {
    settingsModal.addEventListener('click', function (e) {
      if (e.target === settingsModal) closeSettingsModal();
    });
  }

  if (settingsForm) {
    settingsForm.addEventListener('submit', function (e) {
      e.preventDefault();
      aiSettings = {
        model: modelSelect && MODEL_LABELS[modelSelect.value] ? modelSelect.value : 'auto',
        assistantRole:
          roleSelect && ROLE_LABELS[roleSelect.value] ? roleSelect.value : 'bookkeeper',
        voiceName:
          voiceSelect && ALLOWED_VOICES.indexOf(voiceSelect.value) !== -1
            ? voiceSelect.value
            : 'Zephyr',
        thinkingLevel:
          thinkingSelect &&
          (thinkingSelect.value === 'MEDIUM' ||
            thinkingSelect.value === 'HIGH' ||
            thinkingSelect.value === 'XHIGH')
            ? thinkingSelect.value
            : 'LOW',
        interactionMode: modeSelect && modeSelect.value === 'review' ? 'review' : 'direct',
      };
      saveSettings(aiSettings);
      syncRoleTabs();
      updateSubtitle();
      if (!messages.length) renderMessages();
      closeSettingsModal();
    });
  }

  // Restore open state across page navigations
  if (sessionStorage.getItem(STORAGE_OPEN) === '1') {
    setPanelOpen(true);
  }

  updateSubtitle();

  function updateTypingText(nextText) {
    liveStatusText = nextText || 'Working on Firefly III...';
    const label = messagesEl.querySelector('.ff-ai-typing-label');
    if (label) {
      label.textContent = liveStatusText;
    }
  }

  // --- Send Chat Turn (SSE Streaming or Live Voice Text Input) ---
  async function sendMessage(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed || isBusy) return;

    if (dictateState === 'ready') {
      dictateState = 'idle';
      updateDictateUi();
    }

    if (liveClient && liveClient.isActive && liveClient.isReady) {
      inputEl.value = '';
      inputEl.style.height = '38px';
      flushLiveTranscriptTurn();
      messages.push({ role: 'user', text: trimmed });
      saveMessages(messages);
      renderMessages();
      liveClient.sendText(trimmed);
      return;
    }

    isBusy = true;
    liveStatusText = 'Thinking...';
    inputEl.value = '';
    inputEl.style.height = '38px';
    sendBtn.disabled = true;
    orb.classList.add('thinking');

    messages.push({ role: 'user', text: trimmed });
    saveMessages(messages);
    renderMessages();

    try {
      const pageTitle = document.title.split('—')[0].trim() || 'Dashboard';
      const resp = await fetch('/api/v1/ai/chat-stream', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
        },
        body: JSON.stringify({
          sessionId: getSessionId(),
          message: trimmed,
          currentPath: window.location.pathname + window.location.search,
          pageTitle: pageTitle,
          settings: aiSettings,
        }),
      });

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();

      if (!resp.ok) {
        const rawErr = await resp.text();
        let errJson = null;
        try {
          errJson = rawErr ? JSON.parse(rawErr) : null;
        } catch {
          errJson = null;
        }
        throw new Error((errJson && errJson.error) || 'Request failed (' + resp.status + ')');
      }

      if (!contentType.includes('text/event-stream') || !resp.body) {
        const rawText = await resp.text();
        let data = null;
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = null;
        }
        if (!data || !data.reply) {
          throw new Error('The server was restarting. Please retry your message.');
        }
        messages.push({
          role: 'assistant',
          text: data.reply,
          modelLabel:
            (ROLE_LABELS[aiSettings.assistantRole] || 'Bookkeeper') +
            ' · ' +
            (MODEL_LABELS[data.modelUsed] || data.modelUsed || ''),
          actions: Array.isArray(data.actions) ? data.actions : [],
        });
        saveMessages(messages);
        isBusy = false;
        renderMessages();
        runUiActions(data.uiActions || []);
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalPayload = null;
      let streamError = null;

      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (let i = 0; i < frames.length; i++) {
          const frame = frames[i].trim();
          if (!frame || frame.startsWith(':')) continue;

          let eventName = 'message';
          const dataLines = [];
          frame.split('\n').forEach(function (line) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          });
          if (!dataLines.length) continue;

          let payload = null;
          try {
            payload = JSON.parse(dataLines.join('\n'));
          } catch {
            continue;
          }

          if (eventName === 'status' && payload && payload.text) {
            updateTypingText(payload.text);
          } else if (eventName === 'action' && payload && payload.text) {
            updateTypingText(payload.text);
          } else if (eventName === 'error' && payload && payload.error) {
            streamError = payload.error;
          } else if (eventName === 'done' && payload) {
            finalPayload = payload;
          }
        }
      }

      if (streamError) {
        throw new Error(streamError);
      }
      if (!finalPayload) {
        throw new Error('Connection closed before response completed. Please try again.');
      }

      messages.push({
        role: 'assistant',
        text: finalPayload.reply || 'Done.',
        modelLabel:
          (ROLE_LABELS[aiSettings.assistantRole] || 'Bookkeeper') +
          ' · ' +
          (MODEL_LABELS[finalPayload.modelUsed] || finalPayload.modelUsed || ''),
        actions: Array.isArray(finalPayload.actions) ? finalPayload.actions : [],
      });
      saveMessages(messages);
      if (!panel.classList.contains('open')) {
        orb.classList.add('has-unread');
      }
      isBusy = false;
      renderMessages();
      runUiActions(finalPayload.uiActions || []);
    } catch (err) {
      messages.push({
        role: 'error',
        text: err && err.message ? err.message : 'Unable to reach Firefly AI.',
      });
      saveMessages(messages);
      isBusy = false;
      renderMessages();
    } finally {
      isBusy = false;
      sendBtn.disabled = false;
      orb.classList.remove('thinking');
    }
  }

  sendBtn.addEventListener('click', function () {
    sendMessage(inputEl.value);
  });

  inputEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(inputEl.value);
    }
  });

  inputEl.addEventListener('input', function () {
    inputEl.style.height = '38px';
    inputEl.style.height = Math.min(110, inputEl.scrollHeight) + 'px';
  });
})();
