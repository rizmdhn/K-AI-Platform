import { useState } from 'react';
import { Button } from '@clickhouse/click-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { CatalogStatus, DraftApi } from '@/server/kaiAccounts';
import { catalogStatusFn, metadataDatabasesFn, metadataDraftsFn, startMetadataDraftsFn, stopMetadataDraftsFn, syncCatalogFn } from '@/server/kaiAccounts';
import { SystemCapabilities } from '@/constants';
import { useCapabilities } from '@/hooks';
import { Notice, errorText } from '../users/AccountFields';
import { draftText } from '../semantic/LocalQueue';
import { DraftJob } from '../semantic/DraftJob';
import { DraftReview, Overview } from './Overview';
import { Fields } from './Fields';
import { Export } from './Export';
import { Findings } from './Findings';
export type MetadataTab = 'overview' | 'review' | 'findings' | 'ai' | 'fields' | 'export';
export const METADATA_TABS: MetadataTab[] = ['overview', 'review', 'findings', 'ai', 'fields', 'export'];
const DRAFTS: DraftApi = {
  key: 'kaiMetadataDrafts', databasesKey: 'kaiMetadataDatabases', invalidate: 'kaiMetadata', covered: 'Menunggu tinjauan', reviewLabel: 'tabel',
  intro: 'Model AI lokal mengisi field bertanda "AI lalu ditinjau" berdasarkan nama, tipe, dan komentar kolom menggunakan akses ClickHouse akun Anda. Isi data tidak dibaca dan tidak ada data yang dikirim keluar server. Hanya field kosong yang diisi; nilai yang sudah disetujui tidak ditimpa. Tabel dengan draf yang belum ditinjau dilewati, sehingga job dapat dihentikan dan dilanjutkan kembali.',
  skipNote: 'tabel yang sudah lengkap atau masih menunggu tinjauan dilewati.',
  state: () => metadataDraftsFn(), start: databases => startMetadataDraftsFn({ data: { databases } }), stop: () => stopMetadataDraftsFn(),
  databases: () => metadataDatabasesFn(),
};
const LABELS: Record<MetadataTab, string> = { overview: 'Ringkasan', review: 'Tinjau draf', findings: 'Temuan', ai: 'Buat draf AI', fields: 'Field', export: 'Ekspor' };
const when = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
const SYNC_STATE = { true: 'tersinkron', false: 'sinkronisasi terakhir gagal', null: 'terhubung, belum disinkronkan' } as const;
function catalogText(s: CatalogStatus | undefined): string {
  if (!s) return 'Memuat status katalog…';
  if (!s.configured) return 'Katalog belum terhubung (atur di Integrasi). Deskripsi saat ini hanya berasal dari komentar ClickHouse.';
  const at = s.synced_at ? ` pada ${when(s.synced_at)}` : '';
  return `Katalog: ${SYNC_STATE[String(s.ok) as keyof typeof SYNC_STATE]}${at}, ${s.tables.toLocaleString('id-ID')} tabel. Sinkronisasi otomatis setiap ${s.every_hours} jam.`;
}
/** The catalog (source of truth) is read on a schedule, never per search; admins can sync it now. */
function CatalogSync({ canManage }: { canManage: boolean }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['kaiCatalogStatus'], queryFn: () => catalogStatusFn(), retry: false });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function sync() {
    setBusy(true); setError('');
    try {
      client.setQueryData(['kaiCatalogStatus'], await syncCatalogFn());
      void client.invalidateQueries({ queryKey: ['kaiMetadata'] });
      void client.invalidateQueries({ queryKey: ['kaiMetadataDatabases'] });
    } catch (cause) {
      setError(errorText(cause, 'Sinkronisasi gagal. Silakan coba lagi.'));
    } finally {
      setBusy(false);
    }
  }
  const s = query.data;
  const text = catalogText(s);
  const draft = s?.configured && s.drafts ? draftText(s.drafts) : null;
  const tone = (warn: boolean) => (warn ? 'text-(--cui-color-feedback-warning-fg)' : 'text-(--cui-color-text-muted)');
  return <div className="flex flex-col gap-2 rounded-md border border-(--cui-color-stroke-default) px-3 py-2 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className={tone(s?.ok === false)}>{text}</span>
      {canManage && s?.configured && <Button type="secondary" label={busy ? 'Menyinkronkan…' : 'Sinkronkan sekarang'} disabled={busy} onClick={() => void sync()} />}
    </div>
    {draft && <p className={`border-t border-(--cui-color-stroke-default) pt-2 ${tone(draft.warn)}`}>Draf otomatis ke OpenMetadata: {draft.text}</p>}
    {error && <Notice tone="error">{error}</Notice>}
  </div>;
}
/** Metadata as its own feature beside the semantic layer: coverage, review, AI drafts, field template, export. */
export function MetadataPage({ tab, onTab }: { tab: MetadataTab; onTab: (tab: MetadataTab) => void }) {
  const { hasCapability } = useCapabilities();
  const canManage = hasCapability(SystemCapabilities.MANAGE_CONFIGS);
  const databases = useQuery({ queryKey: ['kaiMetadataDatabases'], queryFn: () => metadataDatabasesFn(), retry: false });
  const rows = databases.data?.databases ?? [];
  const drafts = rows.reduce((n, d) => n + d.covered, 0);
  const label = (t: MetadataTab) => (t === 'review' && drafts ? `${LABELS[t]} (${drafts.toLocaleString('id-ID')})` : LABELS[t]);
  return <div className="flex flex-col gap-4 p-4 md:p-6">
    <header className="flex flex-col gap-1">
      <h1 className="text-xl font-medium">Metadata</h1>
      <p className="max-w-3xl text-sm text-(--cui-color-text-muted)">Katalog data perusahaan merupakan sumber kebenaran metadata. AI menyusun rekomendasi deskripsi dan atribut (misalnya PII dan business glossary) untuk ditinjau admin sebelum dikirim ke katalog, serta melaporkan temuan seperti kolom yang belum tercatat. Agent hanya menggunakan metadata yang sudah ada di katalog.</p>
    </header>
    <CatalogSync canManage={canManage} />
    <div role="tablist" aria-label="Bagian metadata" className="flex flex-wrap gap-1 border-b border-(--cui-color-stroke-default)">
      {METADATA_TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => onTab(t)}
        className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t ? 'border-(--cui-color-accent-default) font-medium' : 'border-transparent text-(--cui-color-text-muted) hover:text-(--cui-color-text-default)'}`}>{label(t)}</button>)}
    </div>
    {databases.isError && <Notice tone="warning">{errorText(databases.error, 'Daftar database tidak dapat dimuat.')}</Notice>}
    {databases.isPending && tab !== 'fields' && <p role="status" className="text-sm text-(--cui-color-text-muted)">Memuat…</p>}
    <div role="tabpanel" aria-label={LABELS[tab]}>
      {tab === 'overview' && databases.data && <Overview databases={rows} canManage={canManage} />}
      {tab === 'review' && databases.data && <DraftReview databases={rows} canManage={canManage} onCreate={() => onTab('ai')} />}
      {tab === 'findings' && databases.data && <Findings databases={rows} />}
      {tab === 'ai' && <DraftJob canManage={canManage} onReview={() => onTab('review')} api={DRAFTS} />}
      {tab === 'fields' && <Fields canManage={canManage} />}
      {tab === 'export' && databases.data && <Export databases={rows} />}
    </div>
  </div>;
}
