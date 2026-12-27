import { useEffect, useState } from 'react';
import { ArrowLeft, FileText, Loader2 } from 'lucide-react';
import type { TermsDocument } from '../shared/types';
import { apiRequest } from '../lib/api';
import { useLanguage } from '../lib/i18n';
import { BrandLogo, MoonWordmark } from './BrandLogo';

interface TermsPageProps {
  onBack: () => void;
  backLabel?: string;
  onOpenDocs?: () => void;
}

export function TermsPage({
  onBack,
  backLabel,
  onOpenDocs,
}: TermsPageProps) {
  const { lang, isEn, toggleLang, tr } = useLanguage();
  const resolvedBackLabel = backLabel || tr('Quay lại', 'Back');
  const dateLocale = isEn ? 'en-US' : 'vi-VN';
  const [terms, setTerms] = useState<TermsDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiRequest<{ terms: TermsDocument }>('/api/terms');
        if (active) setTerms(res.terms);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : tr('Không thể tải điều khoản dịch vụ.', 'Unable to load Terms of Service.'),
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#111827] dark:bg-[#0B0F17] dark:text-slate-100">
      <header className="glass-bar sticky top-0 z-30 border-b border-black/[0.06] dark:border-white/[0.08]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo size={28} />
            <MoonWordmark className="text-[16px]" suffix="Terms" />
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              aria-label={lang === 'en' ? 'Chuyển sang Tiếng Việt' : 'Switch to English'}
              className="rounded-full border border-black/[0.1] px-3 py-1.5 font-mono text-[11px] font-semibold uppercase text-[#374151] transition-colors hover:bg-black/[0.05] dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10"
            >
              {lang === 'en' ? 'EN' : 'VI'}
            </button>
            {onOpenDocs && (
              <button
                type="button"
                onClick={onOpenDocs}
                className="rounded-full px-3.5 py-2 text-xs font-medium text-[#4B5563] transition-colors hover:bg-black/[0.05] hover:text-[#111827] dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
              >
                {tr('Tài liệu', 'Docs')}
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1F2937] dark:bg-[#0A66FF] dark:hover:bg-[#0052D6]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{resolvedBackLabel}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-12">
        {loading && (
          <div className="flex flex-col items-center justify-center py-24 text-[#6B7280] dark:text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin text-[#0A66FF]" aria-hidden="true" />
            <p className="mt-3 text-sm">{tr('Đang tải Điều khoản & Chính sách...', 'Loading Terms & Policies...')}</p>
          </div>
        )}

        {!loading && error && (
          <div
            role="alert"
            className="mx-auto max-w-xl rounded-[24px] bg-[#FEF2F2] p-6 text-sm text-[#B91C1C] dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {!loading && terms && (
          <div className="grid gap-10 lg:grid-cols-12">
            {/* Table of Contents */}
            <aside className="lg:col-span-4">
              <div className="moon-card sticky top-24 rounded-[24px] p-6">
                <div className="flex items-center gap-2 text-[#0A66FF]">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  <span className="text-xs font-semibold">{tr('Mục lục', 'Table of contents')}</span>
                </div>
                <p className="mt-2 font-mono text-xs text-[#6B7280] dark:text-slate-400">
                  {tr(`Phiên bản ${terms.version}`, `Version ${terms.version}`)}
                </p>
                <p className="mt-0.5 text-xs text-[#6B7280] dark:text-slate-400 tabular-nums">
                  {tr('Cập nhật:', 'Updated:')} {new Date(terms.updatedAt).toLocaleDateString(dateLocale)}
                </p>
                <nav aria-label={tr('Mục lục điều khoản', 'Terms table of contents')} className="mt-5 space-y-1">
                  {terms.sections.map((sec) => (
                    <a
                      key={sec.id}
                      href={`#${sec.id}`}
                      className="block rounded-xl px-3 py-2 text-xs font-medium text-[#4B5563] transition-colors hover:bg-[#F5F5F7] hover:text-[#111827] dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
                    >
                      {sec.title}
                    </a>
                  ))}
                </nav>
              </div>
            </aside>

            {/* Full Terms Body */}
            <article className="moon-card rounded-[28px] p-8 md:p-10 lg:col-span-8">
              <p className="text-xs font-medium text-[#0A66FF]">
                {tr(`Chính sách chính thức · Phiên bản ${terms.version}`, `Official Policy · Version ${terms.version}`)}
              </p>
              <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#111827] dark:text-white">
                {terms.title}
              </h1>
              <p className="mt-2 text-xs text-[#6B7280] dark:text-slate-400">
                {tr(
                  'Áp dụng cho toàn bộ người dùng nền tảng Moon Studio CloudPhone. Khi sử dụng dịch vụ hoặc xác nhận tại bước thiết lập ban đầu, bạn đồng ý với phiên bản hiện hành.',
                  'Applies to all users of Moon Studio CloudPhone. By using the service or confirming during onboarding, you agree to the current version.',
                )}
              </p>

              <div className="mt-8 space-y-8 border-t border-black/[0.06] pt-8 dark:border-white/[0.08]">
                {terms.sections.map((sec) => (
                  <section key={sec.id} id={sec.id} className="scroll-mt-24">
                    <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
                      {sec.title}
                    </h2>
                    <p className="mt-2.5 whitespace-pre-line text-[14.5px] leading-relaxed text-[#374151] dark:text-slate-300">
                      {sec.body}
                    </p>
                  </section>
                ))}
              </div>

              <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-black/[0.06] pt-6 dark:border-white/[0.08]">
                <span className="text-xs text-[#6B7280] dark:text-slate-400">
                  {tr(
                    'Mọi thắc mắc vui lòng liên hệ: thienanaccphu12@gmail.com',
                    'Questions? Contact us at: thienanaccphu12@gmail.com',
                  )}
                </span>
                <button
                  type="button"
                  onClick={onBack}
                  className="rounded-full bg-[#0A66FF] px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#0052D6]"
                >
                  {resolvedBackLabel}
                </button>
              </div>
            </article>
          </div>
        )}
      </main>
    </div>
  );
}
