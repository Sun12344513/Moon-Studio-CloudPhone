import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  File as FileIcon,
  Folder,
  FolderPlus,
  PackageCheck,
  Pencil,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ApkInstallJob, FileEntry, VmInstance } from '../shared/types';
import { formatBytes, toBreadcrumbLabel } from '../shared/validation';
import { apiRequest } from '../lib/api';
import { useLanguage } from '../lib/i18n';

interface VmFilesPaneProps {
  vm: VmInstance;
  onVmUpdated: (vm: VmInstance) => void;
}

export function VmFilesPane({ vm, onVmUpdated }: VmFilesPaneProps) {
  const { tr } = useLanguage();
  const [relativePath, setRelativePath] = useState('Download');
  const [androidPath, setAndroidPath] = useState('/storage/emulated/0/Download');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [apkJobs, setApkJobs] = useState<ApkInstallJob[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'date'>('name');
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [renaming, setRenaming] = useState<{ path: string; name: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadFiles = useCallback(async (targetPath: string) => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        relativePath: string;
        androidPath: string;
        entries: FileEntry[];
        apkJobs: ApkInstallJob[];
      }>(`/api/vms/${vm.id}/files?path=${encodeURIComponent(targetPath)}`);
      setRelativePath(res.relativePath);
      setAndroidPath(res.androidPath);
      setEntries(res.entries);
      setApkJobs(res.apkJobs);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Không thể đọc thư mục.', 'Unable to read folder.'),
      });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vm.id]);

  useEffect(() => {
    void loadFiles(relativePath);
  }, [loadFiles, relativePath]);

  const sortedEntries = useMemo(() => {
    return [...entries].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      if (sortBy === 'size') return b.sizeBytes - a.sizeBytes;
      if (sortBy === 'date') return b.modifiedAt.localeCompare(a.modifiedAt);
      return a.name.localeCompare(b.name);
    });
  }, [entries, sortBy]);

  const segments = relativePath ? relativePath.split('/').filter(Boolean) : [];

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    const form = new FormData();
    form.append('path', relativePath);
    form.append('file', file);
    try {
      const res = await apiRequest<{
        file: { name: string; path: string };
        apkInspection?: { isValidApk: boolean; isDisguisedExe: boolean; reason: string } | null;
      }>(`/api/vms/${vm.id}/files/upload`, {
        method: 'POST',
        body: form,
      });
      if (res.apkInspection) {
        setFeedback({
          kind: res.apkInspection.isValidApk ? 'ok' : 'err',
          text: `${res.file.name}: ${res.apkInspection.reason}`,
        });
      } else {
        setFeedback({
          kind: 'ok',
          text: tr(
            `Đã upload "${res.file.name}" vào ${res.file.path}.`,
            `Uploaded "${res.file.name}" to ${res.file.path}.`,
          ),
        });
      }
      await loadFiles(relativePath);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Upload thất bại.', 'Upload failed.'),
      });
    }
  };

  const handleInstallApk = async (entry: FileEntry) => {
    setFeedback(null);
    try {
      const res = await apiRequest<{ job: ApkInstallJob }>(`/api/vms/${vm.id}/apk/install`, {
        method: 'POST',
        body: JSON.stringify({ androidPath: entry.path }),
      });
      setFeedback({
        kind: res.job.inspection.isValidApk ? 'ok' : 'err',
        text: res.job.message,
      });
      await loadFiles(relativePath);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Không thể cài APK.', 'Unable to install APK.'),
      });
    }
  };

  const handleToggleAutoInstall = async () => {
    try {
      const res = await apiRequest<{ vm: VmInstance }>(`/api/vms/${vm.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ autoInstallApk: !vm.autoInstallApk }),
      });
      onVmUpdated(res.vm);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text:
          err instanceof Error
            ? err.message
            : tr('Không thể cập nhật tùy chọn.', 'Unable to update setting.'),
      });
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await apiRequest(`/api/vms/${vm.id}/files/mkdir`, {
        method: 'POST',
        body: JSON.stringify({ parentPath: relativePath, folderName: newFolderName.trim() }),
      });
      setNewFolderName('');
      setShowNewFolder(false);
      await loadFiles(relativePath);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text:
          err instanceof Error
            ? err.message
            : tr('Không thể tạo thư mục.', 'Unable to create folder.'),
      });
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renaming || !renaming.name.trim()) return;
    try {
      await apiRequest(`/api/vms/${vm.id}/files/rename`, {
        method: 'PATCH',
        body: JSON.stringify({ androidPath: renaming.path, newName: renaming.name.trim() }),
      });
      setRenaming(null);
      await loadFiles(relativePath);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Không thể đổi tên.', 'Unable to rename.'),
      });
    }
  };

  const handleDelete = async (entry: FileEntry) => {
    try {
      await apiRequest(
        `/api/vms/${vm.id}/files?path=${encodeURIComponent(entry.path)}`,
        { method: 'DELETE' },
      );
      await loadFiles(relativePath);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : tr('Không thể xóa tệp.', 'Unable to delete file.'),
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="moon-card rounded-[24px] p-6">
        {/* Toolbar */}
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <nav aria-label={tr('Đường dẫn thư mục', 'Folder path')} className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
              <button
                type="button"
                onClick={() => setRelativePath('')}
                className="rounded-md px-1.5 py-0.5 text-[#0A66FF] hover:bg-[#EFF6FF]"
              >
                0
              </button>
              {segments.map((seg, idx) => {
                const target = segments.slice(0, idx + 1).join('/');
                return (
                  <span key={target} className="inline-flex items-center gap-1.5">
                    <span className="text-[#9CA3AF]">/</span>
                    <button
                      type="button"
                      onClick={() => setRelativePath(target)}
                      className="rounded-md px-1.5 py-0.5 text-[#111827] hover:bg-[#F3F4F6] dark:text-white dark:hover:bg-white/10"
                    >
                      {seg}
                    </button>
                  </span>
                );
              })}
            </nav>
            <p className="mt-1 font-mono text-[12px] text-[#6B7280] dark:text-slate-400">
              {toBreadcrumbLabel(relativePath)} · {androidPath}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label={tr('Sắp xếp tệp', 'Sort files')}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'name' | 'size' | 'date')}
              className="rounded-full border border-black/[0.1] bg-[#FAFAFB] px-3 py-2 text-xs font-medium text-[#111827] dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
            >
              <option value="name">{tr('Sắp xếp: Tên', 'Sort: Name')}</option>
              <option value="size">{tr('Sắp xếp: Dung lượng', 'Sort: Size')}</option>
              <option value="date">{tr('Sắp xếp: Ngày sửa', 'Sort: Modified')}</option>
            </select>
            <button
              type="button"
              onClick={() => setShowNewFolder((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#F3F4F6] px-4 py-2 text-xs font-medium text-[#111827] hover:bg-[#E5E7EB] dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span>{tr('Thư mục mới', 'New folder')}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0A66FF] px-4 py-2 text-xs font-medium text-white hover:bg-[#0052D6]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload file / APK</span>
            </button>
          </div>
        </div>

        {/* Auto-install APK toggle */}
        <label className="mt-4 flex w-fit cursor-pointer items-center gap-2 text-xs text-[#4B5563] dark:text-slate-300">
          <input
            type="checkbox"
            checked={vm.autoInstallApk}
            onChange={handleToggleAutoInstall}
            className="h-3.5 w-3.5 accent-[#0A66FF]"
          />
          <span>
            {tr(
              'Tự động kiểm tra và cài đặt khi upload tệp .apk',
              'Automatically verify and install uploaded .apk files',
            )}
          </span>
        </label>

        {feedback && (
          <div
            role="status"
            className={`mt-4 rounded-xl px-4 py-3 text-sm ${
              feedback.kind === 'ok'
                ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                : 'bg-[#FEF2F2] text-[#B91C1C]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {showNewFolder && (
          <form onSubmit={handleCreateFolder} className="mt-4 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder={tr('Tên thư mục mới', 'New folder name')}
              className="rounded-xl border border-black/[0.12] px-3 py-2 text-sm dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
            />
            <button
              type="submit"
              className="rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white dark:bg-[#0A66FF]"
            >
              {tr('Tạo', 'Create')}
            </button>
            <button
              type="button"
              onClick={() => setShowNewFolder(false)}
              className="text-xs text-[#6B7280]"
            >
              {tr('Hủy', 'Cancel')}
            </button>
          </form>
        )}

        {renaming && (
          <form onSubmit={handleRenameSubmit} className="mt-4 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={renaming.name}
              onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
              className="rounded-xl border border-black/[0.12] px-3 py-2 text-sm dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
            />
            <button
              type="submit"
              className="rounded-full bg-[#111827] px-4 py-2 text-xs font-medium text-white dark:bg-[#0A66FF]"
            >
              {tr('Lưu tên mới', 'Save name')}
            </button>
            <button
              type="button"
              onClick={() => setRenaming(null)}
              className="text-xs text-[#6B7280]"
            >
              {tr('Hủy', 'Cancel')}
            </button>
          </form>
        )}

        {/* File Table */}
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead>
              <tr className="border-b border-black/[0.06] text-xs font-medium text-[#6B7280] dark:border-white/10">
                <th className="py-2.5 pr-4">{tr('Tên', 'Name')}</th>
                <th className="py-2.5 pr-4">{tr('Loại', 'Type')}</th>
                <th className="py-2.5 pr-4 text-right">{tr('Dung lượng', 'Size')}</th>
                <th className="py-2.5 text-right">{tr('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.04] dark:divide-white/[0.06]">
              {loading && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-sm text-[#6B7280]">
                    {tr('Đang tải danh sách tệp...', 'Loading files...')}
                  </td>
                </tr>
              )}
              {!loading && sortedEntries.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-sm text-[#6B7280]">
                    {tr(
                      'Thư mục trống. Tải tệp hoặc APK lên để bắt đầu.',
                      'This folder is empty. Upload a file or APK to get started.',
                    )}
                  </td>
                </tr>
              )}
              {!loading &&
                sortedEntries.map((entry) => (
                  <tr key={entry.path} className="transition-colors hover:bg-[#FAFAFB] dark:hover:bg-white/[0.03]">
                    <td className="py-3 pr-4">
                      {entry.isDirectory ? (
                        <button
                          type="button"
                          onClick={() =>
                            setRelativePath(
                              relativePath ? `${relativePath}/${entry.name}` : entry.name,
                            )
                          }
                          className="inline-flex items-center gap-2 font-medium text-[#111827] hover:text-[#0A66FF] dark:text-white"
                        >
                          <Folder className="h-4 w-4 text-[#0A66FF]" aria-hidden="true" />
                          <span>{entry.name}</span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-2 text-[#111827] dark:text-slate-100">
                          <FileIcon className="h-4 w-4 text-[#6B7280] dark:text-slate-400" aria-hidden="true" />
                          <span className="break-all">{entry.name}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-xs uppercase text-[#6B7280] dark:text-slate-400">
                      {entry.kind === 'apk'
                        ? 'APK'
                        : entry.kind === 'exe'
                          ? 'EXE (Windows)'
                          : entry.isDirectory
                            ? tr('Thư mục', 'Folder')
                            : entry.extension.replace('.', '') || tr('Tệp', 'File')}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-xs tabular-nums text-[#4B5563] dark:text-slate-300">
                      {entry.isDirectory ? '—' : formatBytes(entry.sizeBytes)}
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {entry.kind === 'apk' && (
                          <button
                            type="button"
                            onClick={() => handleInstallApk(entry)}
                            className="inline-flex items-center gap-1 rounded-full bg-[#EFF6FF] px-3 py-1 text-xs font-medium text-[#0A66FF] hover:bg-[#DBEAFE]"
                          >
                            <PackageCheck className="h-3.5 w-3.5" />
                            <span>{tr('Cài đặt', 'Install')}</span>
                          </button>
                        )}
                        {!entry.isDirectory && (
                          <a
                            href={`/api/vms/${vm.id}/files/download?path=${encodeURIComponent(entry.path)}`}
                            aria-label={tr(`Tải về ${entry.name}`, `Download ${entry.name}`)}
                            className="rounded-full p-1.5 text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]"
                          >
                            <Download className="h-4 w-4" />
                          </a>
                        )}
                        <button
                          type="button"
                          aria-label={tr(`Đổi tên ${entry.name}`, `Rename ${entry.name}`)}
                          onClick={() => setRenaming({ path: entry.path, name: entry.name })}
                          className="rounded-full p-1.5 text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={tr(`Xóa ${entry.name}`, `Delete ${entry.name}`)}
                          onClick={() => handleDelete(entry)}
                          className="rounded-full p-1.5 text-[#6B7280] hover:bg-[#FEE2E2] hover:text-[#B91C1C]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* APK Installation History */}
      {apkJobs.length > 0 && (
        <div className="moon-card rounded-[24px] p-6">
          <h3 className="font-display text-base font-semibold text-[#111827] dark:text-white">
            {tr('Lịch sử kiểm tra & cài đặt APK', 'APK verification & install history')}
          </h3>
          <div className="mt-4 divide-y divide-black/[0.05] dark:divide-white/[0.08]">
            {apkJobs.map((job) => (
              <div key={job.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-[#111827] dark:text-white">{job.fileName}</p>
                  <p className="text-xs text-[#6B7280] dark:text-slate-400">{job.message}</p>
                </div>
                <span
                  className={`whitespace-nowrap shrink-0 text-xs font-semibold ${
                    job.status === 'rejected'
                      ? 'text-[#B91C1C]'
                      : job.status === 'installed'
                        ? 'text-[#15803D]'
                        : 'text-[#0A66FF]'
                  }`}
                >
                  {job.status === 'rejected'
                    ? tr('Từ chối', 'Rejected')
                    : job.status === 'installed'
                      ? tr('Đã cài đặt', 'Installed')
                      : job.status === 'queued'
                        ? tr('Đang chờ ADB', 'Waiting for ADB')
                        : tr('Đã lưu & xác thực', 'Saved & verified')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
