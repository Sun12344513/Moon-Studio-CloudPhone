import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Globe,
  Loader2,
  Monitor,
  Moon,
  Sun,
} from 'lucide-react';
import type { AppLanguage, PublicUser, ThemePreference } from '../shared/types';
import { apiRequest } from '../lib/api';
import { useLanguage } from '../lib/i18n';
import {
  applyThemePreference,
  clearOnboardingDraft,
  readOnboardingDraft,
  saveLanguagePreference,
  saveOnboardingDraft,
} from '../lib/preferences';
import { BrandLogo, MoonWordmark } from './BrandLogo';

interface OnboardingWizardProps {
  user: PublicUser;
  termsVersion: string;
  onCompleted: (updatedUser: PublicUser) => void;
  onOpenTerms: () => void;
}

export function OnboardingWizard({
  user,
  termsVersion,
  onCompleted,
  onOpenTerms,
}: OnboardingWizardProps) {
  const { lang: globalLang, setLang: setGlobalLang } = useLanguage();
  const draft = readOnboardingDraft();

  const [step, setStep] = useState<1 | 2 | 3>(() => {
    if (draft) return draft.step;
    if (!user.onboarding.languageSelected) return 1;
    if (!user.onboarding.themeSelected) return 2;
    return 3;
  });

  const [language, setLanguage] = useState<AppLanguage | ''>(() => {
    if (draft?.language) return draft.language;
    if (user.onboarding.languageSelected) return user.preferences.language;
    return globalLang;
  });

  const [theme, setTheme] = useState<ThemePreference>(() => {
    if (draft?.themeTouched) return draft.theme;
    return user.preferences.theme || 'system';
  });

  const [themeTouched, setThemeTouched] = useState<boolean>(() => {
    return draft?.themeTouched ?? user.onboarding.themeSelected;
  });

  const [termsAccepted, setTermsAccepted] = useState<boolean>(() => {
    return draft?.termsAccepted ?? user.onboarding.termsAccepted;
  });

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Continuously persist progress in sessionStorage so opening /terms and returning never loses state
  useEffect(() => {
    saveOnboardingDraft({ step, language, theme, themeTouched, termsAccepted });
  }, [step, language, theme, themeTouched, termsAccepted]);

  // Apply theme preview live
  useEffect(() => {
    applyThemePreference(theme);
  }, [theme]);

  const persistProgress = async (payload: {
    language?: AppLanguage;
    theme?: ThemePreference;
    termsAccepted?: boolean;
    completed?: boolean;
  }) => {
    const res = await apiRequest<{ user: PublicUser }>('/api/account/onboarding', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res.user;
  };

  const handleStep1Next = async () => {
    setError(null);
    if (!language) {
      setError('Vui lòng chọn ngôn ngữ để tiếp tục. / Please choose a language.');
      return;
    }
    setSaving(true);
    try {
      saveLanguagePreference(language);
      setGlobalLang(language);
      await persistProgress({ language });
      setStep(2);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : language === 'en'
            ? 'Unable to save language preference.'
            : 'Không thể lưu ngôn ngữ.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleStep2Next = async (skipToSystem: boolean) => {
    setError(null);
    const chosen: ThemePreference = skipToSystem ? 'system' : theme;
    setTheme(chosen);
    setThemeTouched(true);
    applyThemePreference(chosen);
    setSaving(true);
    try {
      await persistProgress({ theme: chosen });
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu giao diện.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenTermsPreserving = () => {
    saveOnboardingDraft({ step: 3, language, theme, themeTouched, termsAccepted });
    void persistProgress({
      ...(language ? { language } : {}),
      theme,
      termsAccepted,
    }).catch(() => {});
    onOpenTerms();
  };

  const handleComplete = async () => {
    setError(null);
    if (!language) {
      setStep(1);
      setError('Vui lòng chọn ngôn ngữ trước khi hoàn tất / Please select a language first.');
      return;
    }
    if (!termsAccepted) {
      setError(
        language === 'en'
          ? 'Please accept the Moon Studio Terms to continue.'
          : 'Vui lòng đánh dấu đồng ý với Điều khoản Moon Studio để tiếp tục.',
      );
      return;
    }
    setSaving(true);
    try {
      setGlobalLang(language);
      const updated = await persistProgress({
        language,
        theme,
        termsAccepted: true,
        completed: true,
      });
      clearOnboardingDraft();
      onCompleted(updated);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : language === 'en'
            ? 'Unable to complete setup.'
            : 'Không thể hoàn tất thiết lập.',
      );
    } finally {
      setSaving(false);
    }
  };

  const isEn = language === 'en';

  return (
    <div className="min-h-screen bg-[#F5F5F7] px-6 py-10 text-[#111827] dark:bg-[#0B0F17] dark:text-slate-100 flex flex-col">
      <div className="mx-auto flex w-full max-w-lg items-center justify-between">
        <div className="flex items-center gap-2.5">
          <BrandLogo size={28} />
          <MoonWordmark className="text-[15px]" suffix="CloudPhone" />
        </div>
        <span className="font-mono text-xs text-[#6B7280] dark:text-slate-400 tabular-nums">
          {step} / 3
        </span>
      </div>

      <div className="mx-auto mt-10 w-full max-w-lg flex-1">
        <div className="moon-card rounded-[28px] p-8 md:p-9 animate-moon-scale">
          {/* Progress Bar */}
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.1]">
            <div
              className="h-full rounded-full bg-[#0A66FF] transition-all duration-300"
              style={{ width: `${(step / 3) * 100}%` }}
            />
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-2xl bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C] dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {/* Step 1: Mandatory Language */}
          {step === 1 && (
            <div className="mt-6 space-y-5 animate-moon-fade">
              <div>
                <p className="text-xs font-medium text-[#0A66FF]">
                  {isEn ? 'Step 1 · Required' : 'Bước 1 · Bắt buộc'}
                </p>
                <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  {isEn ? 'Choose display language' : 'Chọn ngôn ngữ hiển thị'}
                </h1>
                <p className="mt-1.5 text-sm text-[#6B7280] dark:text-slate-400">
                  {isEn
                    ? `Welcome ${user.displayName}. Please pick your preferred language before using Moon Studio.`
                    : `Xin chào ${user.displayName}. Vui lòng chọn ngôn ngữ trước khi sử dụng Moon Studio.`}
                </p>
              </div>

              <div className="grid gap-3">
                {(
                  [
                    { id: 'vi', label: 'Tiếng Việt', sub: isEn ? 'Vietnamese interface' : 'Mặc định cho cộng đồng Việt Nam' },
                    { id: 'en', label: 'English', sub: 'International English interface' },
                  ] as const
                ).map((opt) => {
                  const active = language === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setLanguage(opt.id);
                        setGlobalLang(opt.id);
                        setError(null);
                      }}
                      className={`flex items-center justify-between rounded-2xl border px-5 py-4 text-left transition-all ${
                        active
                          ? 'border-[#0A66FF] bg-[#EFF6FF] dark:bg-[#0A66FF]/15'
                          : 'border-black/[0.08] bg-[#FAFAFB] hover:border-black/[0.2] dark:border-white/[0.1] dark:bg-white/[0.03] dark:hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <Globe
                          className={`h-5 w-5 ${active ? 'text-[#0A66FF]' : 'text-[#6B7280] dark:text-slate-400'}`}
                          aria-hidden="true"
                        />
                        <div>
                          <p className="text-sm font-semibold text-[#111827] dark:text-white">
                            {opt.label}
                          </p>
                          <p className="text-xs text-[#6B7280] dark:text-slate-400">{opt.sub}</p>
                        </div>
                      </div>
                      {active && <Check className="h-5 w-5 text-[#0A66FF]" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleStep1Next()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#0A66FF] px-6 py-2.5 text-sm font-medium text-white hover:bg-[#0052D6] disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{isEn ? 'Continue' : 'Tiếp tục'}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Step 2: Optional Theme */}
          {step === 2 && (
            <div className="mt-6 space-y-5 animate-moon-fade">
              <div>
                <p className="text-xs font-medium text-[#0A66FF]">
                  {isEn ? 'Step 2 · Optional' : 'Bước 2 · Tùy chọn'}
                </p>
                <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  {isEn ? 'Choose appearance' : 'Chọn giao diện sáng / tối'}
                </h1>
                <p className="mt-1.5 text-sm text-[#6B7280] dark:text-slate-400">
                  {isEn
                    ? 'You can skip this step to follow your device theme automatically.'
                    : 'Bạn có thể bỏ qua bước này để dùng mặc định theo hệ thống (System).'}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3">
                {(
                  [
                    { id: 'light', label: isEn ? 'Light' : 'Sáng', icon: Sun },
                    { id: 'dark', label: isEn ? 'Dark' : 'Tối', icon: Moon },
                    { id: 'system', label: isEn ? 'System' : 'Hệ thống', icon: Monitor },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setTheme(opt.id);
                        setThemeTouched(true);
                      }}
                      className={`flex flex-col items-center gap-2 rounded-2xl border px-3 py-5 text-xs font-medium transition-all ${
                        active
                          ? 'border-[#0A66FF] bg-[#EFF6FF] text-[#0A66FF] dark:bg-[#0A66FF]/15'
                          : 'border-black/[0.08] bg-[#FAFAFB] text-[#374151] hover:border-black/[0.2] dark:border-white/[0.1] dark:bg-white/[0.03] dark:text-slate-300'
                      }`}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-4 py-2.5 text-xs font-medium text-[#111827] dark:bg-white/10 dark:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{isEn ? 'Back' : 'Quay lại'}</span>
                </button>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleStep2Next(true)}
                    className="rounded-full px-4 py-2.5 text-xs font-medium text-[#6B7280] hover:bg-black/[0.04] dark:text-slate-400 dark:hover:bg-white/5"
                  >
                    {isEn ? 'Skip' : 'Bỏ qua'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleStep2Next(false)}
                    className="inline-flex items-center gap-2 rounded-full bg-[#0A66FF] px-6 py-2.5 text-sm font-medium text-white hover:bg-[#0052D6] disabled:opacity-60"
                  >
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>{isEn ? 'Continue' : 'Tiếp tục'}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Step 3: Mandatory Terms Acceptance */}
          {step === 3 && (
            <div className="mt-6 space-y-5 animate-moon-fade">
              <div>
                <p className="text-xs font-medium text-[#0A66FF]">
                  {isEn ? 'Step 3 · Required' : 'Bước 3 · Bắt buộc'}
                </p>
                <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-white">
                  {isEn ? 'Terms & Policies' : 'Điều khoản Moon Studio'}
                </h1>
                <p className="mt-1.5 text-sm text-[#6B7280] dark:text-slate-400">
                  {isEn
                    ? `Please review and accept Moon Studio Terms (v${termsVersion}) before entering your dashboard.`
                    : `Vui lòng đọc và xác nhận đồng ý với Điều khoản Moon Studio (phiên bản ${termsVersion}) trước khi vào bảng điều khiển.`}
                </p>
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-black/[0.08] bg-[#FAFAFB] p-4 text-sm dark:border-white/[0.1] dark:bg-white/[0.04]">
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={(e) => {
                    setTermsAccepted(e.target.checked);
                    setError(null);
                  }}
                  className="mt-0.5 h-4 w-4 accent-[#0A66FF]"
                />
                <span className="leading-relaxed text-[#374151] dark:text-slate-200">
                  {isEn ? 'I have read and agree to the ' : 'Tôi đã đọc và đồng ý với '}
                  <button
                    type="button"
                    onClick={handleOpenTermsPreserving}
                    className="font-semibold text-[#0A66FF] underline underline-offset-2 hover:text-[#0052D6]"
                  >
                    {isEn ? 'Moon Studio Terms' : 'Điều khoản Moon Studio'}
                  </button>
                  .
                </span>
              </label>

              <p className="text-xs text-[#6B7280] dark:text-slate-400">
                {isEn
                  ? 'Opening the Terms page preserves your selected language, theme, and checkbox progress.'
                  : 'Khi mở trang Điều khoản rồi quay lại, toàn bộ lựa chọn ngôn ngữ, giao diện và trạng thái tích chọn vẫn được giữ nguyên.'}
              </p>

              <div className="flex items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-4 py-2.5 text-xs font-medium text-[#111827] dark:bg-white/10 dark:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{isEn ? 'Back' : 'Quay lại'}</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleComplete()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#0A66FF] px-6 py-2.5 text-sm font-medium text-white hover:bg-[#0052D6] disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{isEn ? 'Enter CloudPhone' : 'Hoàn tất & Vào Dashboard'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
