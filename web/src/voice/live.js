// Live transcription: the patient's words appear as they speak. The phone opens its own connection to ElevenLabs' realtime speech to text,
// authorised by a single-use token from our server (the key never leaves the server), and streams the microphone as 16 kHz audio.
// The recorded clip is always kept as well, so if this connection fails the turn still goes through the usual way.
const TARGET_RATE = 16000;

const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

// Take one buffer of microphone samples at the phone's own rate down to 16 kHz, as 16-bit sound.
function toPcm16(input, fromRate) {
  const ratio = fromRate / TARGET_RATE; const n = Math.floor(input.length / ratio); const out = new Int16Array(n);
  for (let i = 0; i < n; i++) { const a = Math.floor(i * ratio); const b = Math.min(input.length, Math.floor((i + 1) * ratio)); let sum = 0; for (let j = a; j < b; j++) sum += input[j]; const v = Math.max(-1, Math.min(1, sum / Math.max(1, b - a))); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
  return out;
}

// Returns { stop(), finish() } or throws if the connection cannot be made. onPartial gets the words so far in this phrase; onCommitted each finished phrase.
export function startLiveTranscript(stream, token, { onPartial, onCommitted, onError, language } = {}) {
  return new Promise((resolve, reject) => {
    const url = `wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=scribe_v2_realtime&audio_format=pcm_16000&commit_strategy=vad&vad_silence_threshold_secs=1.2${language ? `&language_code=${encodeURIComponent(language)}` : ""}&token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(url); let ctx; let proc; let src; let opened = false; let closed = false;
    const timer = setTimeout(() => { if (!opened) { try { ws.close(); } catch { /* closed */ } reject(new Error('live connection took too long')); } }, 8000);

    const cleanup = () => { closed = true; clearTimeout(timer); try { proc?.disconnect(); src?.disconnect(); ctx?.close(); } catch { /* already closed */ } try { ws.close(); } catch { /* already closed */ } };

    ws.onopen = () => {
      opened = true; clearTimeout(timer);
      try {
        ctx = new (window.AudioContext || window.webkitAudioContext)(); src = ctx.createMediaStreamSource(stream);
        proc = ctx.createScriptProcessor(4096, 1, 1); src.connect(proc); proc.connect(ctx.destination);
        proc.onaudioprocess = (e) => {
          if (closed || ws.readyState !== 1) return;
          const pcm = toPcm16(e.inputBuffer.getChannelData(0), ctx.sampleRate);
          ws.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: toBase64(new Uint8Array(pcm.buffer)), commit: false, sample_rate: TARGET_RATE }));
        };
      } catch (e) { cleanup(); reject(e); return; }
      resolve({
        // ask for what has been heard so far to be finished now, then close
        finish() { try { if (ws.readyState === 1) ws.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: '', commit: true, sample_rate: TARGET_RATE })); } catch { /* closed */ } },
        stop: cleanup,
      });
    };
    ws.onmessage = (m) => {
      let d; try { d = JSON.parse(m.data); } catch { return; }
      const kind = String(d.message_type || '');
      if (kind === 'partial_transcript') onPartial?.(String(d.text || ''));
      else if (kind.startsWith('committed_transcript')) { const t = String(d.text || '').trim(); if (t) onCommitted?.(t); }
      else if (/error/i.test(kind)) onError?.(String(d.message || d.error || kind));
    };
    ws.onerror = () => { if (!opened) { clearTimeout(timer); reject(new Error('live connection failed')); } else onError?.('live connection lost'); };
    ws.onclose = () => { closed = true; };
  });
}
