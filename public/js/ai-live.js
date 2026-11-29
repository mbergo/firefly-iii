(function () {
  function float32ToInt16Pcm(float32Array) {
    const out = new Int16Array(float32Array.length);
    for (let i = 0; i < float32Array.length; i++) {
      const s = Math.max(-1, Math.min(1, float32Array[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  function resampleLinear(input, sourceRate, targetRate) {
    if (sourceRate === targetRate) return input;
    const ratio = sourceRate / targetRate;
    const outLength = Math.max(1, Math.round(input.length / ratio));
    const output = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const nextIdx = Math.min(idx + 1, input.length - 1);
      output[i] = input[idx] * (1 - frac) + input[nextIdx] * frac;
    }
    return output;
  }

  function int16ToBase64(int16Array) {
    const bytes = new Uint8Array(int16Array.buffer, int16Array.byteOffset, int16Array.byteLength);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToFloat32Pcm(base64) {
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768.0;
    }
    return float32;
  }

  class FireflyLiveVoiceClient {
    constructor(callbacks) {
      this.callbacks = callbacks || {};
      this.ws = null;
      this.stream = null;
      this.captureCtx = null;
      this.sourceNode = null;
      this.processorNode = null;
      this.silentGain = null;
      this.playbackCtx = null;
      this.nextStartTime = 0;
      this.activeSources = new Set();
      this.isActive = false;
      this.isReady = false;
      this.isMuted = false;
      this.isSpeaking = false;
      this.manualStop = false;
    }

    emit(name, payload) {
      const fn = this.callbacks[name];
      if (typeof fn === 'function') {
        try {
          fn(payload);
        } catch (err) {
          console.error('[Firefly Live] Callback error:', err);
        }
      }
    }

    setSpeaking(next) {
      if (this.isSpeaking !== next) {
        this.isSpeaking = next;
        this.emit('onSpeakingChange', next);
      }
    }

    stopPlayback() {
      this.activeSources.forEach((src) => {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // ignore already stopped
        }
      });
      this.activeSources.clear();
      this.nextStartTime = 0;
      this.setSpeaking(false);
    }

    playPcmChunk(base64Data) {
      if (!this.playbackCtx) return;
      if (this.playbackCtx.state === 'suspended') {
        this.playbackCtx.resume().catch(() => {});
      }

      const float32 = base64ToFloat32Pcm(base64Data);
      if (!float32.length) return;

      const audioBuffer = this.playbackCtx.createBuffer(1, float32.length, 24000);
      audioBuffer.getChannelData(0).set(float32);

      const source = this.playbackCtx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.playbackCtx.destination);

      const now = this.playbackCtx.currentTime;
      if (this.nextStartTime < now) {
        this.nextStartTime = now + 0.02;
      }

      source.start(this.nextStartTime);
      this.nextStartTime += audioBuffer.duration;

      this.activeSources.add(source);
      this.setSpeaking(true);

      source.onended = () => {
        this.activeSources.delete(source);
        if (this.activeSources.size === 0) {
          this.setSpeaking(false);
        }
      };
    }

    setMuted(muted) {
      this.isMuted = Boolean(muted);
      if (this.stream) {
        this.stream.getAudioTracks().forEach((track) => {
          track.enabled = !this.isMuted;
        });
      }
      this.emit('onMuteChange', this.isMuted);
    }

    toggleMute() {
      this.setMuted(!this.isMuted);
      return this.isMuted;
    }

    sendText(text) {
      if (!this.isActive || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
      const trimmed = String(text || '').trim();
      if (!trimmed) return false;
      this.ws.send(JSON.stringify({ type: 'text', text: trimmed }));
      return true;
    }

    async start(options) {
      if (this.isActive) return;

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.emit('onError', 'Microphone access is not supported in this browser.');
        return;
      }

      this.manualStop = false;
      this.isActive = true;
      this.isReady = false;
      this.isMuted = false;
      this.emit('onStateChange', 'connecting');

      const AudioCtx = window.AudioContext || window.webkitAudioContext;

      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (err) {
        this.isActive = false;
        this.emit('onStateChange', 'idle');
        const msg =
          err && err.name === 'NotAllowedError'
            ? 'Microphone permission was denied. Please allow microphone access and try again.'
            : 'Could not access your microphone: ' + (err && err.message ? err.message : 'unknown error');
        this.emit('onError', msg);
        return;
      }

      try {
        this.playbackCtx = new AudioCtx({ sampleRate: 24000 });
        if (this.playbackCtx.state === 'suspended') {
          await this.playbackCtx.resume();
        }
      } catch {
        this.playbackCtx = new AudioCtx();
      }

      try {
        this.captureCtx = new AudioCtx({ sampleRate: 16000 });
      } catch {
        this.captureCtx = new AudioCtx();
      }
      if (this.captureCtx.state === 'suspended') {
        await this.captureCtx.resume();
      }

      const wsProto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
      const wsUrl = wsProto + window.location.host + '/ws/live';

      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (!this.isActive) return;
        ws.send(
          JSON.stringify({
            type: 'start',
            currentPath: options.currentPath || window.location.pathname + window.location.search,
            pageTitle: options.pageTitle || document.title.split('—')[0].trim() || 'Dashboard',
            voiceName: options.voiceName || 'Zephyr',
            interactionMode: options.interactionMode || 'direct',
          })
        );
      };

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          this.isReady = true;
          this.setupMicStreaming();
          this.emit('onStateChange', 'listening');
          this.emit('onReady', msg);
        } else if (msg.type === 'audio' && msg.data) {
          this.playPcmChunk(msg.data);
        } else if (msg.type === 'interrupted') {
          this.stopPlayback();
          this.emit('onInterrupted');
        } else if (msg.type === 'input_transcript' && msg.text) {
          this.emit('onInputTranscript', msg.text);
        } else if (msg.type === 'output_transcript' && msg.text) {
          this.emit('onOutputTranscript', msg.text);
        } else if (msg.type === 'turn_complete') {
          this.emit('onTurnComplete');
        } else if (msg.type === 'action' && msg.action) {
          this.emit('onAction', msg.action);
        } else if (msg.type === 'ui_actions') {
          this.emit('onUiActions', {
            uiActions: Array.isArray(msg.uiActions) ? msg.uiActions : [],
            mutated: Boolean(msg.mutated),
          });
        } else if (msg.type === 'error') {
          this.emit('onError', msg.error || 'Voice connection error.');
          this.stop(true);
        } else if (msg.type === 'closed') {
          if (!this.manualStop) {
            this.stop(true);
          }
        }
      };

      ws.onerror = () => {
        if (!this.manualStop) {
          this.emit('onError', 'Live voice WebSocket connection failed. Please try again.');
        }
      };

      ws.onclose = () => {
        if (this.isActive) {
          this.cleanup(true);
        }
      };
    }

    setupMicStreaming() {
      if (!this.captureCtx || !this.stream || this.processorNode) return;
      const sourceRate = this.captureCtx.sampleRate;
      this.sourceNode = this.captureCtx.createMediaStreamSource(this.stream);
      // 4096 samples at 16kHz = ~256ms chunks (low latency, low overhead)
      this.processorNode = this.captureCtx.createScriptProcessor(4096, 1, 1);
      this.silentGain = this.captureCtx.createGain();
      this.silentGain.gain.value = 0;

      this.processorNode.onaudioprocess = (e) => {
        if (!this.isActive || !this.isReady || this.isMuted) {
          this.emit('onLevel', 0);
          return;
        }
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

        const inputData = e.inputBuffer.getChannelData(0);

        // Compute RMS level for subtle audio feedback
        let sum = 0;
        for (let i = 0; i < inputData.length; i += 4) {
          sum += inputData[i] * inputData[i];
        }
        const rms = Math.sqrt(sum / (inputData.length / 4));
        this.emit('onLevel', Math.min(1, rms * 4.5));

        const resampled = resampleLinear(inputData, sourceRate, 16000);
        const pcm16 = float32ToInt16Pcm(resampled);
        const base64 = int16ToBase64(pcm16);

        this.ws.send(JSON.stringify({ type: 'audio', data: base64 }));
      };

      this.sourceNode.connect(this.processorNode);
      this.processorNode.connect(this.silentGain);
      this.silentGain.connect(this.captureCtx.destination);
    }

    cleanup(silent) {
      this.isActive = false;
      this.isReady = false;
      this.stopPlayback();

      if (this.processorNode) {
        try {
          this.processorNode.onaudioprocess = null;
          this.processorNode.disconnect();
        } catch {
          // ignore
        }
        this.processorNode = null;
      }
      if (this.sourceNode) {
        try {
          this.sourceNode.disconnect();
        } catch {
          // ignore
        }
        this.sourceNode = null;
      }
      if (this.silentGain) {
        try {
          this.silentGain.disconnect();
        } catch {
          // ignore
        }
        this.silentGain = null;
      }
      if (this.stream) {
        this.stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // ignore
          }
        });
        this.stream = null;
      }
      if (this.captureCtx) {
        this.captureCtx.close().catch(() => {});
        this.captureCtx = null;
      }
      if (this.playbackCtx) {
        this.playbackCtx.close().catch(() => {});
        this.playbackCtx = null;
      }
      if (this.ws) {
        const socket = this.ws;
        this.ws = null;
        try {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'stop' }));
          }
          socket.close();
        } catch {
          // ignore
        }
      }

      this.emit('onLevel', 0);
      this.emit('onStateChange', 'idle');
      if (!silent) {
        this.emit('onStopped');
      }
    }

    stop(fromRemote) {
      this.manualStop = !fromRemote;
      this.cleanup(false);
    }
  }

  window.FireflyLiveVoice = FireflyLiveVoiceClient;
})();
