import { useEffect, useRef, useState } from 'react';
import {
  pickVoice,
  speechRecognitionSupported,
  speechSynthesisSupported,
  type SpeechLang,
} from '../voice';

function speak(text: string, language: SpeechLang): void {
  if (!speechSynthesisSupported()) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language;
  const voice = pickVoice(language);
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
}

interface VoiceControlsProps {
  draft: string;
  onDraft: (value: string) => void;
  onAutoSend: (value: string) => void;
  spokenText: string | null;
}

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export function VoiceControls({ draft, onDraft, onAutoSend, spokenText }: VoiceControlsProps) {
  const recognitionSupported = speechRecognitionSupported();
  const synthesisSupported = speechSynthesisSupported();
  const [lang, setLang] = useState<SpeechLang>('en-IN');
  const [listening, setListening] = useState(false);
  const [autoSend, setAutoSend] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const lastSpoken = useRef<string | null>(null);
  const transcriptRef = useRef(draft);

  useEffect(() => {
    if (!readAloud || !spokenText || !synthesisSupported) return;
    if (lastSpoken.current === spokenText) return;
    lastSpoken.current = spokenText;
    speak(spokenText, lang);
  }, [readAloud, spokenText, lang, synthesisSupported]);

  function startListening(): void {
    setVoiceError(null);
    const Ctor =
      (window as Window & { SpeechRecognition?: new () => RecognitionLike }).SpeechRecognition ??
      (window as Window & { webkitSpeechRecognition?: new () => RecognitionLike })
        .webkitSpeechRecognition;
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      const last = event.results[event.results.length - 1];
      const transcript = last?.[0]?.transcript ?? '';
      transcriptRef.current = transcript;
      onDraft(transcript);
    };
    recognition.onerror = (event) => {
      setListening(false);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setVoiceError('Microphone permission was denied.');
      } else {
        setVoiceError('Voice input failed. You can still type the question.');
      }
    };
    recognition.onend = () => {
      setListening(false);
      if (autoSend && transcriptRef.current.trim() !== '') onAutoSend(transcriptRef.current);
    };
    recognitionRef.current = recognition;
    recognition.start();
    setListening(true);
  }

  return (
    <div className="voice-bar">
      <label className="voice-label">
        Language
        <select
          aria-label="Speech language"
          value={lang}
          onChange={(event) => setLang(event.target.value as SpeechLang)}
        >
          <option value="en-IN">English (India)</option>
          <option value="ta-IN">Tamil</option>
          <option value="hi-IN">Hindi</option>
        </select>
      </label>
      {recognitionSupported ? (
        <button
          className="ghost-btn voice-btn"
          type="button"
          aria-label={listening ? 'Stop listening' : 'Start voice input'}
          aria-pressed={listening}
          onClick={() => {
            if (listening) recognitionRef.current?.stop();
            else startListening();
          }}
        >
          {listening ? 'Stop mic' : 'Mic'}
        </button>
      ) : (
        <button
          className="ghost-btn voice-btn"
          type="button"
          disabled
          title="Voice input is not supported in this browser"
          aria-label="Voice input is not supported in this browser"
        >
          Mic unavailable
        </button>
      )}
      <label className="voice-toggle">
        <input
          type="checkbox"
          role="switch"
          checked={autoSend}
          onChange={(event) => setAutoSend(event.target.checked)}
        />
        <span>Auto-send</span>
      </label>
      {synthesisSupported ? (
        <>
          <label className="voice-toggle">
            <input
              type="checkbox"
              role="switch"
              checked={readAloud}
              onChange={(event) => setReadAloud(event.target.checked)}
            />
            <span>Read aloud</span>
          </label>
          <button
            className="ghost-btn voice-btn"
            type="button"
            aria-label="Stop reading"
            onClick={() => window.speechSynthesis.cancel()}
          >
            Stop
          </button>
          <button
            className="ghost-btn voice-btn"
            type="button"
            aria-label="Replay answer"
            disabled={!spokenText}
            onClick={() => spokenText && speak(spokenText, lang)}
          >
            Replay
          </button>
        </>
      ) : (
        <span className="hint" title="Read aloud is not supported in this browser">
          Read aloud unavailable
        </span>
      )}
      {voiceError ? (
        <p className="error-banner" role="alert">
          {voiceError}
        </p>
      ) : null}
    </div>
  );
}
