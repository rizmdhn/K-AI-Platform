import { useRef, useState } from 'react';
import { Button } from '@clickhouse/click-ui';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Finding, FindingKind, MetadataDatabase, PageSize } from '@/server/kaiAccounts';
import type * as t from '@/types';
import { Notice, Select, errorText } from '../users/AccountFields';
import { checkMetadataFindingsFn, metadataFindingsFn } from '@/server/kaiAccounts';
import { DataTable } from '@/components/shared';
import { Match } from './Match';
const whole = new Intl.NumberFormat('id-ID');
export const FINDING: Record<FindingKind, { label: string; action: string }> = {
  column_not_in_catalog: { label: 'Kolom belum di katalog', action: 'Minta tim katalog menambahkan kolom ini.' },
  column_gone: { label: 'Kolom hilang dari ClickHouse', action: 'Minta tim katalog menghapus atau menandai kolom ini.' },
  table_not_in_catalog: { label: 'Tabel belum di katalog', action: 'Minta tim katalog mendaftarkan tabel ini.' },
  table_gone: { label: 'Tabel hilang dari ClickHouse', action: 'Pastikan tabel memang dihapus, lalu minta tim katalog menghapus atau menandainya.' },
  comment_not_in_catalog: { label: 'Komentar ClickHouse belum di katalog', action: 'Minta tim katalog menyalin komentar ini sebagai deskripsi.' },
  pii_untagged: { label: 'Kemungkinan PII tanpa tag', action: 'Periksa kolom; bila benar data pribadi, beri tag PII di katalog.' },
  no_description: { label: 'Tabel tanpa deskripsi', action: 'Buat draf AI lalu kirim rekomendasinya ke katalog.' },
};
export const KINDS = Object.keys(FINDING) as FindingKind[];
const COLUMNS: t.DataTableColumn<Finding>[] = [
  { key: 'kind', label: 'Temuan', render: r => <span className="whitespace-nowrap font-medium">{FINDING[r.kind].label}</span> },
  { key: 'table', label: 'Tabel / kolom', render: r => <span className="break-all font-mono text-sm">{r.table}{r.column ? <span className="text-(--cui-color-text-muted)">.{r.column}</span> : null}</span> },
  { key: 'detail', label: 'Keterangan', render: r => <div className="min-w-56 max-w-md text-sm">{r.detail}<div className="text-xs text-(--cui-color-text-muted)">{FINDING[r.kind].action}</div></div> },
];
/** What the AI found per database, for the data team to act on in the catalog; K-AI never applies it itself. */
export function Findings({ databases }: { databases: MetadataDatabase[] }) {
  const client = useQueryClient();
  const [database, setDatabase] = useState(databases[0]?.name ?? '');
  const [kind, setKind] = useState<FindingKind | undefined>(undefined);
  const [view, setView] = useState<{ page: number; size: PageSize }>({ page: 1, size: 25 });
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('');
  const query = useQuery({ queryKey: ['kaiMetadata', 'findings', database, kind, view], enabled: !!database, retry: false, placeholderData: keepPreviousData,
    queryFn: () => metadataFindingsFn({ data: { database, ...(kind ? { kind } : {}), ...view } }) });
  const data = query.data?.database === database ? query.data : undefined;
  const all = data ? KINDS.reduce((n, k) => n + data.counts[k], 0) : 0;
  const list = useRef<HTMLDivElement>(null);
  const pick = (next: FindingKind | undefined) => { setKind(next); setView(v => ({ ...v, page: 1 })); };
  const show = (next: FindingKind) => {
    pick(next);
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.current?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  };
  async function checkAll() {
    setBusy(true); setError(''); setDone('');
    try {
      const summary = await checkMetadataFindingsFn();
      setDone(`${whole.format(summary.total)} temuan di ${whole.format(summary.databases)} database. Ringkasannya tampil di Dashboard.`);
      void client.invalidateQueries({ queryKey: ['kaiMetadataFindingsSummary'] });
    } catch (cause) {
      setError(errorText(cause, 'Pemeriksaan gagal. Silakan coba lagi.'));
    } finally {
      setBusy(false);
    }
  }
  return <section className="flex flex-col gap-3" aria-label="Temuan metadata">
    <p className="max-w-3xl text-sm text-(--cui-color-text-muted)">Hal yang perlu diketahui tim katalog: perbedaan antara ClickHouse dan katalog, kolom yang namanya mirip data pribadi tapi belum bertanda PII, dan tabel tanpa deskripsi. Dihitung dari nama dan tipe kolom saja, tanpa membaca isi data, dan tidak pernah diterapkan otomatis.</p>
    <div className="flex flex-wrap items-end justify-between gap-2">
      <label className="flex flex-col gap-1 text-sm">Database
        <Select value={database} onChange={e => { setDatabase(e.target.value); setView(v => ({ ...v, page: 1 })); }}>
          {databases.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}</Select>
      </label>
      <Button type="secondary" label={busy ? 'Memeriksa…' : 'Periksa semua database'} disabled={busy} onClick={() => void checkAll()} />
    </div>
    {data && !data.catalog.configured && <Notice tone="info">Katalog belum terhubung sehingga perbedaan dengan katalog belum dapat diperiksa. Yang tampil hanya kemungkinan PII dan tabel tanpa deskripsi.</Notice>}
    {data?.catalog.ok === false && <Notice tone="warning">Sinkron katalog terakhir gagal; temuan menggunakan salinan katalog sebelumnya.</Notice>}
    {data?.match && <Match match={data.match} onPick={show} />}
    <div ref={list} role="group" aria-label="Saring jenis temuan" className="flex scroll-mt-4 flex-wrap gap-1">
      <Button type={kind ? 'secondary' : 'primary'} label={`Semua (${whole.format(all)})`} onClick={() => pick(undefined)} />
      {KINDS.map(k => <Button key={k} type={kind === k ? 'primary' : 'secondary'} label={`${FINDING[k].label} (${whole.format(data?.counts[k] ?? 0)})`} onClick={() => pick(k)} />)}
    </div>
    {done && <Notice tone="success">{done}</Notice>}
    {(error || query.isError) && <Notice tone="error">{error || errorText(query.error, 'Temuan tidak dapat dimuat.')}</Notice>}
    <DataTable caption={`Temuan di ${database}`} columns={COLUMNS} rows={data?.findings ?? []} rowKey={r => `${r.kind}-${r.ref}-${r.column ?? ''}`}
      total={data?.total ?? 0} page={view.page} size={view.size} loading={query.isFetching}
      onPage={page => setView(v => ({ ...v, page }))} onSize={size => setView({ page: 1, size: size as PageSize })} empty="Tidak ada temuan." />
    {data && <p className="text-xs text-(--cui-color-text-muted)">Diperiksa {new Date(data.checked_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}.</p>}
  </section>;
}
