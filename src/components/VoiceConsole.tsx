import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Check,
  Loader2,
  Mic,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  getBrowserSpeechRecognitionCtor,
  runVoiceCommand,
  speakWithDeviceVoice,
  speakWithGeminiVoice,
  stopAllVoicePlayback,
  transcribeAudioBlob,
} from '../services/voiceClient';
import type {
  BrowserSpeechRecognitionLike,
  VoiceCommandResult,
} from '../services/voiceClient';
import type { NavSection, ObservationType, WorkspaceData } from '../types/trendpilot';

interface VoiceConsoleProps {
  workspace: WorkspaceData;
  isOpen: boolean;
  onToggleOpen: () => void;
  onNavigate: (page: NavSection) => void;
  onStageCampaign: (opts: {
    productId?: number;
    format?: string;
    goal?: string;
    direction?: string;
  }) => void;
  onConfirmTrend: (opts: {
    name: string;
    observationType: ObservationType;
    fit: string;
    productId?: number;
  }) => void;
}

const QUICK_PROMPTS = [
  'How many drafts are waiting for approval?',
  'Which format is performing best in my results?',
  'Draft a Myth vs fact campaign for my approved product',
];

export function VoiceConsole({
  workspace,
  isOpen,
  onToggleOpen,
  onNavigate,
  onStageCampaign,
  onConfirmTrend,
}: VoiceConsoleProps) {
  const browserSpeechSupported = Boolean(getBrowserSpeechRecognitionCtor());
  const [inputEngine, setInputEngine] = useState<'mic' | 'browser'>(() =>
    browserSpeechSupported ? 'browser' : 'mic'
  );
  const [ttsEngine, setTtsEngine] = useState<'device' | 'gemini'>('device');
  const [autoSpeak, setAutoSpeak] = useState(true);

  const [isListening, setIsListening] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const [manualInput, setManualInput] = useState('');
  const [lastTranscript, setLastTranscript] = useState('');
  const [commandResult, setCommandResult] = useState<VoiceCommandResult | null>(null);
  const [pendingActionDismissed, setPendingActionDismissed] = useState(false);
  const [actionFeedback, setActionFeedback] = useState('');
  const [error, setError] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<BrowserSpeechRecognitionLike | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      stopAllVoicePlayback();
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      speechRecRef.current?.stop();
    };
  }, []);

  const speakResponse = async (text: string, engineOverride?: 'device' | 'gemini') => {
    if (!text.trim()) return;
    const engine = engineOverride || ttsEngine;
    setIsSpeaking(true);
    try {
      if (engine === 'gemini') {
        await speakWithGeminiVoice(text, () => setIsSpeaking(false));
      } else {
        const started = speakWithDeviceVoice(
          text,
          () => setIsSpeaking(false),
          (msg) => {
            setIsSpeaking(false);
            setError(msg);
          }
        );
        if (!started) setIsSpeaking(false);
      }
    } catch (err) {
      setIsSpeaking(false);
      setError(err instanceof Error ? err.message : 'Unable to play spoken response.');
    }
  };

  const processTranscript = async (transcriptText: string) => {
    const clean = transcriptText.trim();
    if (!clean) return;
    setLastTranscript(clean);
    setError('');
    setActionFeedback('');
    setPendingActionDismissed(false);
    setIsProcessing(true);

    try {
      const result = await runVoiceCommand(clean, workspace);
      setCommandResult(result);
      if (autoSpeak && result.spokenResponse) {
        await speakResponse(result.spokenResponse);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process voice command.');
    } finally {
      setIsProcessing(false);
    }
  };

  const stopRecordingTimer = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecordingSeconds(0);
  };

  const startPushToTalk = async () => {
    if (isListening || isProcessing) return;
    stopAllVoicePlayback();
    setIsSpeaking(false);
    setError('');

    if (inputEngine === 'browser') {
      const SpeechCtor = getBrowserSpeechRecognitionCtor();
      if (!SpeechCtor) {
        setInputEngine('mic');
      } else {
        try {
          const recognition = new SpeechCtor();
          recognition.lang = 'en-US';
          recognition.interimResults = false;
          recognition.maxAlternatives = 1;
          recognition.continuous = false;
          speechRecRef.current = recognition;

          let captured = '';
          recognition.onresult = (event) => {
            const first = event.results?.[0]?.[0]?.transcript || '';
            captured = first.trim();
          };
          recognition.onerror = (event) => {
            setIsListening(false);
            stopRecordingTimer();
            if (event.error !== 'aborted') {
              setError(
                `Browser speech error (${event.error}). Try switching input to Universal mic.`
              );
            }
          };
          recognition.onend = () => {
            setIsListening(false);
            stopRecordingTimer();
            if (captured) {
              void processTranscript(captured);
            }
          };
          recognition.start();
          setIsListening(true);
          timerRef.current = window.setInterval(() => {
            setRecordingSeconds((s) => s + 1);
          }, 1000);
          return;
        } catch {
          setInputEngine('mic');
        }
      }
    }

    // Universal MediaRecorder -> Gemini transcription path
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Microphone capture is not available in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stopRecordingTimer();
        setIsListening(false);
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;

        const audioBlob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (audioBlob.size < 400) {
          setError('Recording was too short. Hold or tap to speak for a full second.');
          return;
        }

        setIsProcessing(true);
        try {
          const transcript = await transcribeAudioBlob(audioBlob);
          await processTranscript(transcript);
        } catch (err) {
          setIsProcessing(false);
          setError(err instanceof Error ? err.message : 'Unable to transcribe audio.');
        }
      };

      recorder.start();
      setIsListening(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setError('Microphone permission was denied or unavailable.');
    }
  };

  const stopPushToTalk = () => {
    if (!isListening) return;
    if (inputEngine === 'browser' && speechRecRef.current) {
      speechRecRef.current.stop();
      return;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleTextSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim() || isProcessing) return;
    const text = manualInput.trim();
    setManualInput('');
    void processTranscript(text);
  };

  const handleConfirmAction = () => {
    if (!commandResult) return;
    if (commandResult.actionType === 'navigate' && commandResult.targetSection) {
      onNavigate(commandResult.targetSection);
      setActionFeedback(`Opened ${commandResult.targetSection}.`);
      setPendingActionDismissed(true);
      return;
    }
    if (commandResult.actionType === 'stage_campaign') {
      onStageCampaign({
        productId: commandResult.suggestedProductId,
        format: commandResult.suggestedFormat,
        goal: commandResult.suggestedGoal,
        direction: commandResult.suggestedDirection,
      });
      setActionFeedback('Opened Campaign Studio pre-filled with your voice brief.');
      setPendingActionDismissed(true);
      return;
    }
    if (commandResult.actionType === 'stage_trend' && commandResult.trendTitle) {
      onConfirmTrend({
        name: commandResult.trendTitle,
        observationType: commandResult.trendType || 'trend',
        fit: commandResult.trendFit || '',
        productId: commandResult.suggestedProductId,
      });
      setActionFeedback('Saved observation to Trend Radar.');
      setPendingActionDismissed(true);
    }
  };

  const hasConfirmableAction =
    commandResult &&
    !pendingActionDismissed &&
    (commandResult.actionType === 'navigate' ||
      commandResult.actionType === 'stage_campaign' ||
      (commandResult.actionType === 'stage_trend' && Boolean(commandResult.trendTitle)));

  const matchedProductName = commandResult?.suggestedProductId
    ? workspace.products.find((p) => p.id === commandResult.suggestedProductId)?.name
    : undefined;

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          onClick={onToggleOpen}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-xl border border-teal-400/50 bg-[#111927] px-4 py-3 text-xs font-semibold text-teal-300 shadow-lg transition-colors hover:border-teal-400 hover:bg-slate-900"
          aria-label="Open push-to-talk voice operator"
        >
          <Mic className="h-4 w-4 text-teal-400" />
          Push to talk
        </button>
      )}

      {isOpen && (
        <aside
          aria-label="Push-to-talk voice operator"
          className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-md rounded-xl border border-slate-700 bg-[#111927] p-5 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                TrendPilot Voice Operator
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Push-to-talk questions, spoken readouts, and confirmation-first actions.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                stopAllVoicePlayback();
                setIsSpeaking(false);
                onToggleOpen();
              }}
              aria-label="Close voice console"
              className="text-slate-400 hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Voice input</span>
              <select
                value={inputEngine}
                onChange={(e) => setInputEngine(e.target.value as 'mic' | 'browser')}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-2.5 py-1.5 text-xs text-slate-200 focus:border-teal-400 focus:outline-none"
              >
                {browserSpeechSupported && (
                  <option value="browser">Browser speech (Free/local)</option>
                )}
                <option value="mic">Universal mic (Gemini)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-slate-400">Spoken voice</span>
              <select
                value={ttsEngine}
                onChange={(e) => setTtsEngine(e.target.value as 'device' | 'gemini')}
                className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-2.5 py-1.5 text-xs text-slate-200 focus:border-teal-400 focus:outline-none"
              >
                <option value="device">Device voice (Free/local)</option>
                <option value="gemini">Studio voice (Gemini)</option>
              </select>
            </label>
          </div>

          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (isListening) stopPushToTalk();
                else void startPushToTalk();
              }}
              disabled={isProcessing}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold transition-colors disabled:opacity-50 ${
                isListening
                  ? 'bg-red-500 text-white hover:bg-red-400'
                  : 'bg-teal-400 text-slate-950 hover:bg-teal-300'
              }`}
            >
              {isProcessing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Thinking...
                </>
              ) : isListening ? (
                <>
                  <Square className="h-4 w-4" />
                  Tap to stop ({recordingSeconds}s)
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" />
                  Tap to speak
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (isSpeaking) {
                  stopAllVoicePlayback();
                  setIsSpeaking(false);
                } else {
                  setAutoSpeak((v) => !v);
                }
              }}
              title={isSpeaking ? 'Stop speaking' : autoSpeak ? 'Auto-speak on' : 'Auto-speak off'}
              className="rounded-lg border border-slate-700 bg-[#0b111b] p-3 text-slate-300 hover:border-slate-600 hover:text-white"
            >
              {isSpeaking ? (
                <Square className="h-4 w-4 text-teal-400" />
              ) : autoSpeak ? (
                <Volume2 className="h-4 w-4 text-teal-400" />
              ) : (
                <VolumeX className="h-4 w-4 text-slate-500" />
              )}
            </button>
          </div>

          <form onSubmit={handleTextSubmit} className="mt-3 flex items-center gap-2">
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Or type a voice command..."
              className="min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-[#0b111b] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-teal-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={isProcessing || !manualInput.trim()}
              className="rounded-lg border border-slate-700 bg-[#0b111b] p-2 text-slate-300 hover:border-slate-600 hover:text-white disabled:opacity-40"
              aria-label="Send voice command"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>

          {!lastTranscript && (
            <div className="mt-3 space-y-1.5 border-t border-slate-800/80 pt-3">
              <p className="text-[11px] font-medium text-slate-400">Try asking:</p>
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void processTranscript(q)}
                  className="block w-full rounded-md bg-[#0b111b] px-2.5 py-1.5 text-left text-xs text-slate-300 hover:text-teal-300"
                >
                  “{q}”
                </button>
              ))}
            </div>
          )}

          {error && (
            <p className="mt-3 rounded-lg border border-red-900/70 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {error}
            </p>
          )}

          {lastTranscript && (
            <div className="mt-3 space-y-2.5 border-t border-slate-800 pt-3 text-xs">
              <div>
                <span className="text-slate-500">You said:</span>{' '}
                <span className="text-slate-200">“{lastTranscript}”</span>
              </div>

              {commandResult && (
                <div className="rounded-lg bg-[#0b111b] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="leading-relaxed text-slate-200">
                      {commandResult.spokenResponse}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        if (isSpeaking) {
                          stopAllVoicePlayback();
                          setIsSpeaking(false);
                        } else {
                          void speakResponse(commandResult.spokenResponse);
                        }
                      }}
                      className="shrink-0 text-teal-400 hover:text-teal-300"
                      aria-label="Replay spoken response"
                    >
                      {isSpeaking ? (
                        <Square className="h-3.5 w-3.5" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>

                  {hasConfirmableAction && (
                    <div className="mt-3 border-t border-slate-800 pt-2.5">
                      <p className="font-medium text-teal-400">
                        {commandResult.actionType === 'stage_campaign'
                          ? `Confirm: Open Studio${matchedProductName ? ` for ${matchedProductName}` : ''}`
                          : commandResult.actionType === 'stage_trend'
                            ? `Confirm: Save "${commandResult.trendTitle}" to Trend Radar`
                            : `Confirm: Go to ${commandResult.targetSection}`}
                      </p>
                      <div className="mt-2 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleConfirmAction}
                          className="inline-flex items-center gap-1 rounded-md bg-teal-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-teal-300"
                        >
                          <Check className="h-3 w-3" />
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingActionDismissed(true)}
                          className="text-xs text-slate-400 hover:text-slate-200"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {actionFeedback && (
                    <p className="mt-2 font-medium text-emerald-400">{actionFeedback}</p>
                  )}
                </div>
              )}
            </div>
          )}
        </aside>
      )}
    </>
  );
}
