import { apiUrl, ownerFetch } from './apiBase';
import type { NavSection, ObservationType, WorkspaceData } from '../types/trendpilot';
import { buildWorkspaceLearningSummary } from '../utils/learningEngine';

export interface VoiceCommandResult {
  spokenResponse: string;
  actionType: 'answer' | 'navigate' | 'stage_campaign' | 'stage_trend';
  targetSection?: NavSection;
  suggestedProductId?: number;
  suggestedFormat?: string;
  suggestedGoal?: string;
  suggestedDirection?: string;
  trendTitle?: string;
  trendType?: ObservationType;
  trendFit?: string;
}

export interface BrowserSpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function getBrowserSpeechRecognitionCtor():
  | (new () => BrowserSpeechRecognitionLike)
  | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognitionLike;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

export async function transcribeAudioBlob(blob: Blob): Promise<string> {
  const audioBase64 = await blobToBase64(blob);
  const response = await ownerFetch(apiUrl('/api/voice/transcribe'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64,
      mimeType: blob.type || 'audio/webm',
    }),
  });
  const data = (await response.json()) as { transcript?: string; error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Transcription failed (HTTP ${response.status}).`);
  }
  return (data.transcript || '').trim();
}

export async function runVoiceCommand(
  transcript: string,
  workspace: WorkspaceData
): Promise<VoiceCommandResult> {
  const learning = buildWorkspaceLearningSummary(workspace.results);
  const response = await ownerFetch(apiUrl('/api/voice/command'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      transcript,
      workspace: {
        businessName: workspace.business.name,
        market: workspace.business.market,
        pendingApprovals: workspace.campaigns.filter((c) => c.status === 'Pending review').length,
        approvedDrafts: workspace.campaigns.filter(
          (c) => c.status === 'Approved for manual publishing'
        ).length,
        loggedResults: workspace.results.length,
        products: workspace.products.map((p) => ({
          id: p.id,
          name: p.name,
          approvedForMarketing: p.approvedForMarketing,
          facts: p.facts,
          limits: p.limits,
        })),
        trends: workspace.trends.map((t) => ({
          id: t.id,
          name: t.name,
          observationType: t.observationType,
        })),
        learningRecommendations: learning.recommendations,
      },
    }),
  });

  const data = (await response.json()) as Partial<VoiceCommandResult> & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Voice command failed (HTTP ${response.status}).`);
  }

  const validSections = new Set<NavSection>([
    'home',
    'business',
    'importer',
    'trends',
    'studio',
    'approval',
    'results',
  ]);
  const validTrendTypes = new Set<ObservationType>([
    'trend',
    'competitor',
    'customer_question',
    'seasonal',
  ]);

  return {
    spokenResponse: String(data.spokenResponse || ''),
    actionType:
      data.actionType === 'navigate' ||
      data.actionType === 'stage_campaign' ||
      data.actionType === 'stage_trend'
        ? data.actionType
        : 'answer',
    targetSection:
      data.targetSection && validSections.has(data.targetSection)
        ? data.targetSection
        : undefined,
    suggestedProductId: data.suggestedProductId,
    suggestedFormat: data.suggestedFormat,
    suggestedGoal: data.suggestedGoal,
    suggestedDirection: data.suggestedDirection,
    trendTitle: data.trendTitle,
    trendType:
      data.trendType && validTrendTypes.has(data.trendType) ? data.trendType : undefined,
    trendFit: data.trendFit,
  };
}

let activeAudioElement: HTMLAudioElement | null = null;

export function stopAllVoicePlayback(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  if (activeAudioElement) {
    activeAudioElement.pause();
    activeAudioElement.currentTime = 0;
    activeAudioElement = null;
  }
}

export function speakWithDeviceVoice(
  text: string,
  onEnd?: () => void,
  onError?: (msg: string) => void
): boolean {
  stopAllVoicePlayback();
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onError?.('Device speech synthesis is not supported in this browser.');
    return false;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 1.02;
  utterance.onend = () => onEnd?.();
  utterance.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utterance);
  return true;
}

export async function speakWithGeminiVoice(
  text: string,
  onEnd?: () => void
): Promise<void> {
  stopAllVoicePlayback();
  const response = await ownerFetch(apiUrl('/api/voice/speak'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voiceName: 'Kore' }),
  });
  const data = (await response.json()) as {
    audioBase64?: string;
    mimeType?: string;
    error?: string;
  };
  if (!response.ok || !data.audioBase64) {
    throw new Error(data.error || `Voice synthesis failed (HTTP ${response.status}).`);
  }

  const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
  activeAudioElement = audio;
  audio.onended = () => {
    if (activeAudioElement === audio) activeAudioElement = null;
    onEnd?.();
  };
  audio.onerror = () => {
    if (activeAudioElement === audio) activeAudioElement = null;
    onEnd?.();
  };
  await audio.play();
}
