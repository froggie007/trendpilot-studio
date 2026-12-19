import type { NavSection, WorkspaceData } from '../types/trendpilot';

const KEY = 'trendpilot_onboarding_v1';

export interface OnboardingState {
  welcomed: boolean;
  guideHidden: boolean;
  leadStepDone: boolean;
}

const DEFAULT_STATE: OnboardingState = { welcomed: false, guideHidden: false, leadStepDone: false };

export function loadOnboarding(): OnboardingState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<OnboardingState>;
    return {
      welcomed: Boolean(parsed.welcomed),
      guideHidden: Boolean(parsed.guideHidden),
      leadStepDone: Boolean(parsed.leadStepDone),
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function saveOnboarding(state: OnboardingState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
  }
}

export interface GuideStep {
  id: 's1' | 's2' | 's3' | 's4' | 's5';
  done: boolean;
  target: NavSection;
  manual?: boolean;
}

export function computeGuideSteps(workspace: WorkspaceData, leadStepDone: boolean): GuideStep[] {
  const b = workspace.business;
  return [
    { id: 's1', done: Boolean(b.name.trim() && b.category.trim()), target: 'business' },
    { id: 's2', done: workspace.products.length > 0, target: 'business' },
    { id: 's3', done: workspace.campaigns.length > 0, target: 'studio' },
    {
      id: 's4',
      done: workspace.campaigns.some((c) => c.status === 'Approved for manual publishing'),
      target: 'approval',
    },
    { id: 's5', done: leadStepDone, target: 'leads', manual: true },
  ];
}

export function shouldShowWelcome(workspace: WorkspaceData, state: OnboardingState): boolean {
  return !state.welcomed && workspace.business.name.trim() === '';
}
