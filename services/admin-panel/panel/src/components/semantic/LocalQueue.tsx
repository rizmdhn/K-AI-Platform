import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Button } from '@clickhouse/click-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CatalogDrafts, LocalQueueRecent, LocalQueueState } from '@/server/kaiAccounts';
import { cancelLocalQueueFn, localQueueFn } from '@/server/kaiAccounts';
import { Notice, errorText } from '../users/AccountFields';
import { QUEUE, duration } from './DraftJob';
const whole = new Intl.NumberFormat('id-ID');
const KEY = ['kaiLocalQueue'];
const at = (iso: string | null) => (iso ? new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const RECENT: Record<LocalQueueRecent['status'], keyof typeof QUEUE> = { done: 'done', failed: 'failed', cancelled: 'cancelled' };
const LATE_MS = 2 * 3600 * 1000;
const late = (iso: string) => Date.now() - new Date(iso).getTime() > LATE_MS;
function scanning(state: LocalQueueState | undefined): boolean {
  const run = state?.outside?.catalog.running;
  return !!run && !late(run.updated_at);
}
/** The OpenMetadata draft worker (Integrasi → Draf metadata otomatis), as one sentence starting lowercase; its suggestions are reviewed by the DBA in OpenMetadata. */
export function draftText(d: CatalogDrafts): { text: string; warn: boolean } {
  if (!d.enabled) return { text: 'nonaktif. Aktifkan di Integrasi → OpenMetadata.', warn: false };
  const total = d.sent_tables === null ? '' : ` Total ${whole.format(d.sent_tables)} tabel sudah dikirim; DBA menerima atau menolaknya di OpenMetadata.`;
  const run = d.running;
  if (run && !late(run.updated_at)) {
    return { text: `sedang scan sejak ${at(run.started_at)}, ${whole.format(run.tables_done)} dari maksimal ${whole.format(run.limit)} tabel.${total}`, warn: false };
  }
  if (run) return { text: `scan sejak ${at(run.started_at)} berhenti tanpa selesai; periksa container metadata-worker.${total}`, warn: true };
  const last = d.last;
  if (!last) return { text: 'aktif, menunggu scan pertama.', warn: false };
  const summary = last.ok
    ? `scan terakhir ${at(last.at)}: ${whole.format(last.drafted)} tabel diberi draf, ${whole.format(last.suggestions)} suggestion terkirim${last.failed ? `, ${whole.format(last.failed)} gagal` : ''}. Scan berikutnya sekitar ${at(last.next_at)}.`
    : `scan terakhir ${at(last.at)} gagal (${last.error ?? 'tanpa keterangan'}). Dicoba lagi sekitar ${at(last.next_at)}.`;
  const stale = late(last.next_at) ? ' Scan berikutnya terlambat; periksa container metadata-worker.' : '';
  return { text: `${summary}${total}${stale}`, warn: !last.ok || !!stale };
}
function useQueue() {
  return useQuery({ queryKey: KEY, queryFn: () => localQueueFn(), retry: false,
    refetchInterval: query => (query.state.data?.running || query.state.data?.waiting.length || query.state.data?.outside?.labelling.length || scanning(query.state.data) ? 5000 : 30000) });
}
const Pill = ({ status }: { status: keyof typeof QUEUE }) =>
  <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${QUEUE[status].pill}`}>{QUEUE[status].label}</span>;
function Running({ state }: { state: LocalQueueState }) {
  const job = state.running;
  if (!job) return <p className="text-sm text-(--cui-color-text-muted)">Tidak ada job yang sedang berjalan.</p>;
  const share = job.tables_total ? Math.round((job.tables_done / job.tables_total) * 100) : 0;
  return <div className="flex flex-col gap-2 rounded-md border border-(--cui-color-stroke-default) p-3">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="flex items-center gap-2 font-medium"><Pill status="running" />{job.label}</span>
      <span className="text-(--cui-color-text-muted)">Diajukan oleh {job.started_by_name || 'admin lain'}, {at(job.started_at)}</span>
    </div>
    <div className="font-mono text-sm">{job.databases.join(', ')}</div>
    <div className="flex items-center gap-3">
      <progress className="h-2 flex-1 accent-(--cui-color-accent-default)" max={Math.max(job.tables_total, 1)} value={job.tables_done} aria-label="Progres job yang berjalan" />
      <span className="text-sm tabular-nums">{whole.format(job.tables_done)} / {whole.format(job.tables_total)} tabel ({share}%)</span>
    </div>
    {job.eta_seconds != null && <span className="text-xs text-(--cui-color-text-muted)">Estimasi sisa waktu: ±{duration(job.eta_seconds)}</span>}
  </div>;
}
/** Shared local-model queue: the running job, jobs waiting in order (cancellable), and the last finished jobs. */
export function LocalQueue({ canManage }: { canManage: boolean }) {
  const client = useQueryClient();
  const query = useQueue();
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  async function cancel(id: string) {
    setBusy(id); setError('');
    try {
      client.setQueryData(KEY, await cancelLocalQueueFn({ data: { id } }));
    } catch (cause) {
      setError(errorText(cause, 'Job tidak dapat dibatalkan. Silakan coba lagi.'));
    } finally {
      setBusy('');
    }
  }
  const state = query.data;
  return <section aria-label="Antrean draf" className="flex flex-col gap-3 rounded-md border border-(--cui-color-stroke-default) p-3">
    <div className="flex flex-col gap-1">
      <h2 className="font-medium">Antrean draf</h2>
      <p className="text-sm text-(--cui-color-text-muted)">Draf semantic layer dan draf metadata berjalan satu job dalam satu waktu. Job berikutnya menunggu sesuai urutan pengajuan dan dimulai otomatis.</p>
    </div>
    {query.isError && <Notice tone="error">{errorText(query.error, 'Antrean tidak dapat dimuat.')}</Notice>}
    {query.isPending && <p className="text-sm text-(--cui-color-text-muted)">Memuat…</p>}
    {state && <Running state={state} />}
    {state && state.waiting.length > 0 && <table className="w-full text-left text-sm">
      <caption className="pb-1 text-left text-xs text-(--cui-color-text-muted)">Menunggu ({whole.format(state.waiting.length)})</caption>
      <thead className="text-xs text-(--cui-color-text-muted)"><tr>
        <th scope="col" className="py-1 pr-3 font-medium">Urutan</th><th scope="col" className="py-1 pr-3 font-medium">Jenis</th>
        <th scope="col" className="py-1 pr-3 font-medium">Database</th><th scope="col" className="py-1 pr-3 font-medium">Diajukan oleh</th>
        <th scope="col" className="py-1 pr-3 font-medium">Waktu pengajuan</th>{canManage && <th scope="col" className="py-1" />}
      </tr></thead>
      <tbody>{state.waiting.map((job, i) => <tr key={job.id} className="border-t border-(--cui-color-stroke-default)">
        <td className="py-1.5 pr-3 tabular-nums">{i + 1}</td>
        <td className="py-1.5 pr-3">{job.label}</td>
        <td className="max-w-64 truncate py-1.5 pr-3 font-mono" title={job.databases.join(', ')}>{job.databases.join(', ')}</td>
        <td className="py-1.5 pr-3">{job.started_by_name || 'Admin lain'}</td>
        <td className="py-1.5 pr-3">{at(job.queued_at)}</td>
        {canManage && <td className="py-1.5 text-right"><Button type="secondary" label={busy === job.id ? 'Membatalkan…' : 'Batalkan'} disabled={!!busy} onClick={() => void cancel(job.id)} /></td>}
      </tr>)}</tbody>
    </table>}
    {state && state.recent.length > 0 && <details className="text-sm">
      <summary className="cursor-pointer text-(--cui-color-text-muted)">Riwayat terakhir ({whole.format(state.recent.length)})</summary>
      <table className="mt-2 w-full text-left text-sm">
        <thead className="text-xs text-(--cui-color-text-muted)"><tr>
          <th scope="col" className="py-1 pr-3 font-medium">Jenis</th><th scope="col" className="py-1 pr-3 font-medium">Database</th>
          <th scope="col" className="py-1 pr-3 font-medium">Status</th><th scope="col" className="py-1 pr-3 text-right font-medium">Draf</th>
          <th scope="col" className="py-1 font-medium">Selesai</th>
        </tr></thead>
        <tbody>{state.recent.map((job, i) => <tr key={`${job.id}-${i}`} className="border-t border-(--cui-color-stroke-default)">
          <td className="py-1.5 pr-3">{job.label}</td>
          <td className="max-w-64 truncate py-1.5 pr-3 font-mono" title={job.databases.join(', ')}>{job.databases.join(', ')}</td>
          <td className="py-1.5 pr-3"><Pill status={RECENT[job.status]} />{job.message && <span className="ml-2 text-xs text-(--cui-color-text-muted)">{job.message}</span>}</td>
          <td className="py-1.5 pr-3 text-right tabular-nums">{whole.format(job.drafts_saved)}</td>
          <td className="py-1.5">{at(job.finished_at)}</td>
        </tr>)}</tbody>
      </table>
    </details>}
    {error && <Notice tone="error">{error}</Notice>}
  </section>;
}
/** Local-model work outside the queue: it shares the CPU, so a queued job runs slower while these run. */
export function OutsideQueue() {
  const query = useQueue();
  const outside = query.data?.outside;
  const draft = outside?.catalog.configured ? draftText(outside.catalog) : null;
  return <section aria-label="Di luar antrean" className="flex flex-col gap-3 rounded-md border border-(--cui-color-stroke-default) p-3">
    <div className="flex flex-col gap-1">
      <h2 className="font-medium">Di luar antrean</h2>
      <p className="text-sm text-(--cui-color-text-muted)">Pekerjaan berikut memakai model lokal yang sama tetapi tidak menunggu antrean. Saat berjalan bersamaan, semua pekerjaan berbagi CPU sehingga job di antrean menjadi lebih lambat.</p>
    </div>
    {query.isPending && <p className="text-sm text-(--cui-color-text-muted)">Memuat…</p>}
    {query.data && !outside && <p className="text-sm text-(--cui-color-text-muted)">Status pekerjaan di luar antrean belum tersedia di server ini.</p>}
    {outside && <>
      <div className="flex flex-col gap-1 text-sm">
        <h3 className="font-medium">Draf otomatis ke OpenMetadata</h3>
        <p className={draft?.warn ? 'text-(--cui-color-feedback-warning-fg)' : 'text-(--cui-color-text-muted)'}>{draft ? draft.text.charAt(0).toUpperCase() + draft.text.slice(1) : 'OpenMetadata belum terhubung (atur di Integrasi).'}</p>
      </div>
      <div className="flex flex-col gap-1 text-sm">
        <h3 className="font-medium">Pelabelan baris dari chat</h3>
        {!outside.labelling.length && <p className="text-(--cui-color-text-muted)">Tidak ada pelabelan yang sedang berjalan.</p>}
        {outside.labelling.map((job, i) => <div key={`${job.started_at}-${i}`} className="flex flex-wrap items-center gap-3">
          <span className="text-(--cui-color-text-muted)">Mulai {at(job.started_at)}</span>
          <progress className="h-2 min-w-32 flex-1 accent-(--cui-color-accent-default)" max={Math.max(job.total, 1)} value={job.labelled} aria-label={`Progres pelabelan ${i + 1}`} />
          <span className="tabular-nums">{whole.format(job.labelled)} / {whole.format(job.total)} baris</span>
        </div>)}
      </div>
    </>}
  </section>;
}
/** One dashboard line while the local model is busy; hidden when idle. */
export function QueueLine() {
  const state = useQueue().data;
  if (!state) return null;
  const labelling = state.outside?.labelling.length ?? 0;
  if (!state.running && !state.waiting.length && !labelling && !scanning(state)) return null;
  const parts = [
    state.running ? `${state.running.label} sedang berjalan (${state.running.databases.join(', ')})` : '',
    state.waiting.length ? `${whole.format(state.waiting.length)} job menunggu` : '',
    scanning(state) ? 'draf otomatis OpenMetadata sedang scan' : '',
    labelling ? `${whole.format(labelling)} pelabelan dari chat berjalan` : '',
  ].filter(Boolean);
  return <section aria-label="Antrean model lokal" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-l-4 border-(--cui-color-accent-info) px-4 py-3 text-sm">
    <span><b className="font-medium">Model lokal:</b> {parts.join(', ')}.</span>
    <Link to="/queue" className="font-medium text-(--cui-color-text-link) underline">Lihat antrean</Link>
  </section>;
}
