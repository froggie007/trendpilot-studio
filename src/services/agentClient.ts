import { apiUrl, ownerFetch } from './apiBase';

export interface AgentDraftRequest {
  business: {
    name: string;
    market: string;
    category: string;
    audience: string;
  };
  product: {
    name: string;
    type: string;
    price?: string;
    facts: string;
    verifiedPoints?: string[];
    limits?: string;
    requiredDisclaimers?: string;
    audienceNotes?: string;
    approvedForMarketing: boolean;
  };
  trend?: {
    name: string;
    observationType?: string;
    market?: string;
    fit?: string;
  };
  goal: string;
  format: string;
  platform?: string;
  cta: string;
  destinationUrl?: string;
  includeDisclosure: boolean;
  customInstructions?: string;
  approvedOnly?: boolean;
  language?: string;
  learningInsights?: string[];
}

export interface AgentDraftResponse {
  conceptSummary: string;
  hook: string;
  script: string;
  caption: string;
  hashtags: string;
  factsUsed: string[];
  selfCheckNotes: string[];
  model: string;
}

export async function generateAgentDraft(
  payload: AgentDraftRequest
): Promise<AgentDraftResponse> {
  const response = await ownerFetch(apiUrl('/api/agent/draft'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = (await response.json()) as Partial<AgentDraftResponse> & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Marketing agent request failed (HTTP ${response.status}).`);
  }

  return {
    conceptSummary: String(data.conceptSummary || ''),
    hook: String(data.hook || ''),
    script: String(data.script || ''),
    caption: String(data.caption || ''),
    hashtags: String(data.hashtags || ''),
    factsUsed: Array.isArray(data.factsUsed) ? data.factsUsed.map(String).filter(Boolean) : [],
    selfCheckNotes: Array.isArray(data.selfCheckNotes)
      ? data.selfCheckNotes.map(String).filter(Boolean)
      : [],
    model: String(data.model || 'gemini-4-hydrogen'),
  };
}
