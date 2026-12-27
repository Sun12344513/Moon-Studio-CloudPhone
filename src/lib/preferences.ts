import type { AppLanguage, ThemePreference } from '../shared/types';

export const THEME_STORAGE_KEY = 'moon_theme';
export const LANG_STORAGE_KEY = 'moon_lang';
export const ONBOARDING_DRAFT_KEY = 'moon_onboarding_draft';

export function resolveEffectiveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function applyThemePreference(pref: ThemePreference): void {
  if (typeof document === 'undefined') return;
  const resolved = resolveEffectiveTheme(pref);
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  try {
    localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Ignore storage quota errors
  }
}

export function readStoredTheme(): ThemePreference {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') return val;
  } catch {
    // Ignore storage errors
  }
  return 'system';
}

export function saveLanguagePreference(lang: AppLanguage): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage errors
  }
}

export function readStoredLanguage(): AppLanguage {
  try {
    const val = localStorage.getItem(LANG_STORAGE_KEY);
    if (val === 'en' || val === 'vi') return val;
  } catch {
    // Ignore storage errors
  }
  return 'vi';
}

export interface OnboardingDraft {
  step: 1 | 2 | 3;
  language: AppLanguage | '';
  theme: ThemePreference;
  themeTouched: boolean;
  termsAccepted: boolean;
}

export function saveOnboardingDraft(draft: OnboardingDraft): void {
  try {
    sessionStorage.setItem(ONBOARDING_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage errors
  }
}

export function readOnboardingDraft(): OnboardingDraft | null {
  try {
    const raw = sessionStorage.getItem(ONBOARDING_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OnboardingDraft>;
    const step = parsed.step === 2 || parsed.step === 3 ? parsed.step : 1;
    const language = parsed.language === 'vi' || parsed.language === 'en' ? parsed.language : '';
    const theme =
      parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system'
        ? parsed.theme
        : 'system';
    return {
      step,
      language,
      theme,
      themeTouched: Boolean(parsed.themeTouched),
      termsAccepted: Boolean(parsed.termsAccepted),
    };
  } catch {
    return null;
  }
}

export function clearOnboardingDraft(): void {
  try {
    sessionStorage.removeItem(ONBOARDING_DRAFT_KEY);
  } catch {
    // Ignore storage errors
  }
}
