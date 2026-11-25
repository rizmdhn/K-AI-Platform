import type { MetadataStatus } from '@/server/kaiAccounts';
export const STATUS: Record<MetadataStatus, { label: string; pill: string; bar: string }> = {
  none: { label: 'Belum ada', pill: 'border-zinc-400/40 text-zinc-600 dark:text-zinc-400', bar: 'bg-zinc-400' },
  draft: { label: 'Menunggu tinjauan', pill: 'border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300', bar: 'bg-violet-500' },
  partial: { label: 'Sebagian', pill: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300', bar: 'bg-amber-500' },
  ready: { label: 'Siap dikirim', pill: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300', bar: 'bg-sky-500' },
  complete: { label: 'Lengkap', pill: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', bar: 'bg-emerald-500' },
};
export const ORDER: MetadataStatus[] = ['none', 'draft', 'partial', 'ready', 'complete'];
export function StatusTag({ status }: { status: MetadataStatus }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS[status].pill}`}>{STATUS[status].label}</span>;
}
