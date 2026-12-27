import { useCallback, useEffect, useState } from 'react';
import { Mail, MessageSquare, Send } from 'lucide-react';
import type { PublicUser, SupportTicket } from '../shared/types';
import { apiRequest } from '../lib/api';
import { useLanguage } from '../lib/i18n';

interface SupportViewProps {
  user: PublicUser;
  supportEmail: string;
  prefillVmDisplayId?: string | null;
  onClearPrefill?: () => void;
}

const STATUS_STYLE: Record<SupportTicket['status'], string> = {
  Waiting: 'text-[#B45309] dark:text-amber-400',
  'Waiting Admin Response': 'text-[#0A66FF]',
  'Waiting User Response': 'text-[#15803D] dark:text-emerald-400',
  Closed: 'text-[#6B7280] dark:text-slate-400',
};

export function SupportView({
  user,
  supportEmail,
  prefillVmDisplayId,
  onClearPrefill,
}: SupportViewProps) {
  const { isEn, tr } = useLanguage();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [vmDisplayId, setVmDisplayId] = useState(prefillVmDisplayId || '');
  const [subject, setSubject] = useState(
    prefillVmDisplayId
      ? isEn
        ? `CloudPhone startup issue ${prefillVmDisplayId}`
        : `Hỗ trợ lỗi khởi động CloudPhone ${prefillVmDisplayId}`
      : '',
  );
  const [body, setBody] = useState(
    prefillVmDisplayId
      ? isEn
        ? `Hello Moon Studio team,\n\nMy CloudPhone "${prefillVmDisplayId}" failed to start (code MS-VM-001). Please help check it.`
        : `Xin chào đội ngũ Moon Studio,\n\nMáy ảo "${prefillVmDisplayId}" của tôi gặp lỗi và không thể khởi động (mã lỗi MS-VM-001). Nhờ hỗ trợ kiểm tra.`
      : '',
  );
  const [replyText, setReplyText] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (prefillVmDisplayId) {
      setVmDisplayId(prefillVmDisplayId);
      setSubject(
        isEn
          ? `CloudPhone startup issue ${prefillVmDisplayId}`
          : `Hỗ trợ lỗi khởi động CloudPhone ${prefillVmDisplayId}`,
      );
      setBody(
        isEn
          ? `Hello Moon Studio team,\n\nMy CloudPhone "${prefillVmDisplayId}" failed to start (code MS-VM-001). Please help check it.`
          : `Xin chào đội ngũ Moon Studio,\n\nMáy ảo "${prefillVmDisplayId}" của tôi gặp lỗi và không thể khởi động (mã lỗi MS-VM-001). Nhờ hỗ trợ kiểm tra.`,
      );
      onClearPrefill?.();
    }
  }, [prefillVmDisplayId, onClearPrefill, isEn]);

  const loadTickets = useCallback(async () => {
    const res = await apiRequest<{ tickets: SupportTicket[] }>('/api/tickets');
    setTickets(res.tickets);
    if (!selectedId && res.tickets.length > 0) {
      setSelectedId(res.tickets[0].id);
    }
  }, [selectedId]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ticket: SupportTicket }>('/api/tickets', {
        method: 'POST',
        body: JSON.stringify({
          subject,
          body,
          vmDisplayId: vmDisplayId.trim() || undefined,
        }),
      });
      setSubject('');
      setBody('');
      setVmDisplayId('');
      setSelectedId(res.ticket.id);
      setFeedback({
        kind: 'ok',
        text: isEn
          ? `Created ticket ${res.ticket.code}. Admin has been notified.`
          : `Đã tạo ticket ${res.ticket.code}. Admin sẽ nhận được thông báo ngay.`,
      });
      await loadTickets();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Không thể gửi ticket.', 'Unable to submit ticket.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    try {
      await apiRequest(`/api/tickets/${selectedId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ body: replyText.trim() }),
      });
      setReplyText('');
      await loadTickets();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Không thể gửi phản hồi.', 'Unable to send reply.'),
      });
    }
  };

  const selected = tickets.find((t) => t.id === selectedId) || null;

  return (
    <div className="space-y-8 animate-moon-fade">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-[#111827] dark:text-white">
          {tr('Hỗ trợ Moon Studio', 'Moon Studio Support')}
        </h1>
        <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
          {tr(
            'Gửi yêu cầu trực tiếp qua Support Ticket hoặc liên hệ email hỗ trợ.',
            'Submit a Support Ticket directly or reach us via email.',
          )}
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <form onSubmit={handleCreate} className="moon-card space-y-4 rounded-[24px] p-6">
            <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
              {tr('Tạo Support Ticket mới', 'New Support Ticket')}
            </h2>

            {feedback && (
              <div
                role="status"
                className={`rounded-xl px-3.5 py-2.5 text-xs ${
                  feedback.kind === 'ok'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#0A66FF]/15 dark:text-blue-300'
                    : 'bg-[#FEF2F2] text-[#B91C1C] dark:bg-red-950/40 dark:text-red-300'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <div>
              <label htmlFor="ticket-vm-id" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                {tr('Mã CloudPhone (tùy chọn)', 'CloudPhone ID (optional)')}
              </label>
              <input
                id="ticket-vm-id"
                type="text"
                value={vmDisplayId}
                onChange={(e) => setVmDisplayId(e.target.value)}
                placeholder="#MS-XXXXXX"
                maxLength={10}
                className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2 font-mono text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:focus:bg-[#0F172A]"
              />
            </div>

            <div>
              <label htmlFor="ticket-subject" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                {tr('Tiêu đề', 'Subject')}
              </label>
              <input
                id="ticket-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={tr('Ví dụ: Cần hỗ trợ cấu hình Android 15', 'e.g., Need help with Android 15 setup')}
                className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:focus:bg-[#0F172A]"
              />
            </div>

            <div>
              <label htmlFor="ticket-body" className="block text-xs font-medium text-[#374151] dark:text-slate-300">
                {tr('Nội dung chi tiết', 'Details')}
              </label>
              <textarea
                id="ticket-body"
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={tr('Mô tả vấn đề bạn đang gặp phải...', 'Describe the issue you are experiencing...')}
                className="mt-1.5 w-full rounded-xl border border-black/[0.12] bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#0A66FF] focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:focus:bg-[#0F172A]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0A66FF] py-2.5 text-sm font-medium text-white hover:bg-[#0052D6] disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              <span>{tr('Gửi Support Ticket', 'Submit Support Ticket')}</span>
            </button>
          </form>

          <div className="moon-card rounded-[24px] p-6">
            <div className="flex items-start gap-3">
              <Mail className="mt-0.5 h-5 w-5 shrink-0 text-[#0A66FF]" aria-hidden="true" />
              <div>
                <h2 className="font-display text-base font-semibold text-[#111827] dark:text-white">
                  {tr('Hỗ trợ qua Email', 'Email Support')}
                </h2>
                <p className="mt-1 font-mono text-sm text-[#111827] dark:text-slate-200">{supportEmail}</p>
                <p className="mt-2.5 text-xs leading-relaxed text-[#6B7280] dark:text-slate-400">
                  {isEn ? (
                    <>
                      Estimated reply time: typically <strong>7–30 days</strong> depending on request volume. In some cases it may take up to <strong>3 months</strong>. This is an estimate, not a guaranteed SLA.
                    </>
                  ) : (
                    <>
                      Thời gian phản hồi dự kiến: thông thường khoảng <strong>7–30 ngày</strong> tùy thời điểm và khối lượng yêu cầu. Trong một số trường hợp, thời gian phản hồi có thể kéo dài đến <strong>3 tháng</strong>. Đây là thời gian dự kiến, không phải cam kết phản hồi cố định.
                    </>
                  )}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="moon-card flex flex-col rounded-[24px] p-6 lg:col-span-7">
          <h2 className="font-display text-lg font-semibold text-[#111827] dark:text-white">
            {tr(`Lịch sử ticket (${tickets.length})`, `Ticket History (${tickets.length})`)}
          </h2>

          {tickets.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-14 text-center text-[#6B7280] dark:text-slate-400">
              <MessageSquare className="h-8 w-8 text-[#9CA3AF]" aria-hidden="true" />
              <p className="mt-3 text-sm">{tr('Bạn chưa có yêu cầu hỗ trợ nào.', 'You have no support tickets yet.')}</p>
            </div>
          ) : (
            <div className="mt-4 grid flex-1 gap-5 md:grid-cols-12">
              <div className="space-y-2 md:col-span-5">
                {tickets.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedId(t.id)}
                    className={`w-full rounded-2xl p-3.5 text-left transition-colors ${
                      selectedId === t.id
                        ? 'bg-[#EFF6FF] ring-1 ring-[#0A66FF]/30 dark:bg-[#0A66FF]/15'
                        : 'bg-[#F5F5F7] hover:bg-[#EBEDF0] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-medium text-[#111827] dark:text-white">{t.code}</span>
                      <span className={`font-semibold ${STATUS_STYLE[t.status]}`}>
                        {t.status}
                      </span>
                    </div>
                    {t.vmDisplayId && (
                      <p className="mt-0.5 font-mono text-[11px] text-[#0A66FF]">{t.vmDisplayId}</p>
                    )}
                    <p className="mt-1 truncate text-sm font-medium text-[#111827] dark:text-slate-100">
                      {t.subject}
                    </p>
                  </button>
                ))}
              </div>

              <div className="flex flex-col rounded-2xl bg-[#FAFAFB] p-4 md:col-span-7 dark:bg-white/[0.03]">
                {selected ? (
                  <>
                    <div className="border-b border-black/[0.06] pb-3 dark:border-white/[0.08]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs text-[#6B7280] dark:text-slate-400">
                          {selected.code}
                          {selected.vmDisplayId ? ` · ${selected.vmDisplayId}` : ''}
                        </span>
                        <span className={`text-xs font-semibold ${STATUS_STYLE[selected.status]}`}>
                          {selected.status}
                        </span>
                      </div>
                      <h3 className="mt-1 font-display text-base font-semibold text-[#111827] dark:text-white">
                        {selected.subject}
                      </h3>
                      <p className="mt-2 whitespace-pre-wrap text-sm text-[#374151] dark:text-slate-300">
                        {selected.body}
                      </p>
                    </div>

                    <div className="moon-scrollbar my-3 flex-1 space-y-3 max-h-64 overflow-y-auto">
                      {selected.replies.map((rep) => (
                        <div
                          key={rep.id}
                          className={`rounded-xl p-3 text-sm ${
                            rep.authorRole === 'admin'
                              ? 'bg-[#111827] text-white dark:bg-[#0A66FF]'
                              : 'bg-white text-[#111827] shadow-sm dark:bg-[#1E293B] dark:text-slate-100'
                          }`}
                        >
                          <p className="text-[11px] opacity-70">
                            {rep.authorName} · {rep.authorRole === 'admin' ? 'Admin' : user.username}
                          </p>
                          <p className="mt-1 whitespace-pre-wrap">{rep.body}</p>
                        </div>
                      ))}
                    </div>

                    {selected.status !== 'Closed' && (
                      <form onSubmit={handleReply} className="mt-auto flex gap-2">
                        <input
                          type="text"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder={tr('Nhập phản hồi...', 'Write a reply...')}
                          className="flex-1 rounded-xl border border-black/[0.12] bg-white px-3 py-2 text-sm text-[#111827] dark:border-white/10 dark:bg-[#0F172A] dark:text-white"
                        />
                        <button
                          type="submit"
                          className="rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white dark:bg-[#0A66FF]"
                        >
                          {tr('Gửi', 'Send')}
                        </button>
                      </form>
                    )}
                  </>
                ) : (
                  <p className="m-auto text-sm text-[#6B7280] dark:text-slate-400">
                    {tr('Chọn một ticket để xem chi tiết.', 'Select a ticket to view details.')}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
