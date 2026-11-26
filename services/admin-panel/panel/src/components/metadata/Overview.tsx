import { useEffect, useState } from 'react';
import { Button } from '@clickhouse/click-ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { MetadataDatabase, MetadataStatus, MetadataTableQuery, MetadataTableRow, PageSize } from '@/server/kaiAccounts';
import type * as t from '@/types';
import { Notice, Select, errorText } from '../users/AccountFields';
import { DataTable, SearchInput } from '@/components/shared';
import { metadataTablesFn } from '@/server/kaiAccounts';
import { ORDER, STATUS, StatusTag } from './Status';
import { Review } from './Review';
const whole = new Intl.NumberFormat('id-ID');
type View = Required<Pick<MetadataTableQuery, 'page' | 'size' | 'sort' | 'dir'>>;
function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="flex flex-col gap-1 rounded-md border border-(--cui-color-stroke-default) p-3">
    <span className="text-xs text-(--cui-color-text-muted)">{label}</span>
    <span className="text-2xl font-medium tabular-nums">{value}</span>
    {hint && <span className="text-xs text-(--cui-color-text-muted)">{hint}</span>}
  </div>;
}
const pct = (part: number, whole_: number) => (whole_ ? Math.round((part / whole_) * 100) : 0);
const COLUMNS: t.DataTableColumn<MetadataTableRow>[] = [
  { key: 'name', label: 'Tabel', sortKey: 'name', render: r => <div className="min-w-40 max-w-md">
    <div className="font-mono text-sm">{r.name}</div>
    {r.comment && <div className="truncate text-xs text-(--cui-color-text-muted)" title={r.comment}>{r.comment}</div>}
  </div> },
  { key: 'columns', label: 'Kolom', sortKey: 'columns', align: 'right', render: r => whole.format(r.columns) },
  { key: 'filled', label: 'Isian wajib', sortKey: 'filled', render: r => <span className="flex min-w-32 items-center gap-2">
    <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-(--cui-color-stroke-default)" aria-hidden="true">
      <span className={`absolute inset-y-0 left-0 ${STATUS.complete.bar}`} style={{ width: `${pct(r.filled, r.required)}%` }} /></span>
    <span className="w-20 text-right text-xs tabular-nums text-(--cui-color-text-muted)">{whole.format(r.filled)} / {whole.format(r.required)}</span></span> },
  { key: 'status', label: 'Status', sortKey: 'status', render: r => <StatusTag status={r.status} /> },
];
function Databases({ databases, active, onPick }: { databases: MetadataDatabase[]; active: string; onPick: (name: string) => void }) {
  const [sort, setSort] = useState<'pct' | 'name'>('pct');
  const share = (d: MetadataDatabase) => d.described / Math.max(d.tables, 1);
  const rows = [...databases].sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : share(a) - share(b) || b.tables - a.tables));
  return <section className="flex flex-col gap-2" aria-label="Deskripsi per database">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <h2 className="text-sm font-medium">Tabel berdeskripsi per database <span className="font-normal text-(--cui-color-text-muted)">({whole.format(databases.length)})</span></h2>
      <label className="flex items-center gap-2 text-sm text-(--cui-color-text-muted)">Urutkan
        <Select value={sort} onChange={e => setSort(e.target.value as 'pct' | 'name')}><option value="pct">Cakupan terendah</option><option value="name">Nama</option></Select>
      </label>
    </div>
    <div className="max-h-72 overflow-auto rounded-md border border-(--cui-color-stroke-default)">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Tabel berdeskripsi per database</caption>
        <thead className="sticky top-0 z-10 bg-(--cui-color-background-muted) text-xs text-(--cui-color-text-muted)"><tr>
          <th scope="col" className="px-3 py-2 font-medium">Database</th>
          <th scope="col" className="w-1/3 px-3 py-2 font-medium">Deskripsi tabel</th>
          <th scope="col" className="px-3 py-2 text-right font-medium">Berdeskripsi</th>
          <th scope="col" className="px-3 py-2 text-right font-medium">Menunggu tinjauan</th>
        </tr></thead>
        <tbody>{rows.map(d => <tr key={d.name} onClick={() => onPick(d.name)}
          className={`cursor-pointer border-t border-(--cui-color-stroke-default) hover:bg-(--cui-color-background-muted) ${active === d.name ? 'bg-(--cui-color-background-muted) font-medium' : ''}`}>
          <td className="max-w-56 truncate px-3 py-1.5 font-mono" title={d.name}>{d.name}</td>
          <td className="px-3 py-1.5"><span className="flex items-center gap-2">
            <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-(--cui-color-stroke-default)" aria-hidden="true">
              <span className={`absolute inset-y-0 left-0 ${STATUS.complete.bar}`} style={{ width: `${share(d) * 100}%` }} /></span>
            <span className="w-10 text-right tabular-nums text-(--cui-color-text-muted)">{Math.round(share(d) * 100)}%</span></span></td>
          <td className="px-3 py-1.5 text-right tabular-nums">{whole.format(d.described)} / {whole.format(d.tables)}</td>
          <td className="px-3 py-1.5 text-right tabular-nums">{d.covered ? whole.format(d.covered) : <span className="text-(--cui-color-text-muted)">0</span>}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="text-xs text-(--cui-color-text-muted)">Tabel dianggap berdeskripsi apabila memiliki deskripsi di katalog (sumber kebenaran) atau komentar ClickHouse. Pilih database untuk melihat daftar tabelnya.</p>
  </section>;
}
/** Tables of one database with their field coverage; a row opens the review panel. Keyed by database. */
function Tables({ databases, current, setDatabase, canManage, initialStatus, locked }: { databases: MetadataDatabase[]; current: string; setDatabase: (name: string) => void; canManage: boolean; initialStatus?: MetadataStatus; locked?: boolean }) {
  const [text, setText] = useState(''), [q, setQ] = useState('');
  const [status, setStatus] = useState<MetadataStatus | undefined>(initialStatus);
  const [view, setView] = useState<View>({ page: 1, size: 25, sort: 'name', dir: 'asc' });
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => { setQ(text.trim()); setView(v => ({ ...v, page: 1 })); }, 300);
    return () => clearTimeout(timer);
  }, [text]);
  const query = useQuery({ queryKey: ['kaiMetadata', 'tables', current, status, q, view], enabled: !!current, retry: false, placeholderData: keepPreviousData,
    queryFn: () => metadataTablesFn({ data: { database: current, ...(status ? { status } : {}), ...(q ? { q } : {}), ...view } }) });
  const data = query.data?.database === current ? query.data : undefined;
  const all = data ? ORDER.reduce((n, s) => n + data.counts[s], 0) : 0;
  const pick = (next: MetadataStatus | undefined) => { setStatus(next); setView(v => ({ ...v, page: 1 })); };
  return <section className="flex flex-col gap-3" aria-label="Metadata per tabel">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <h2 className="text-sm font-medium">{locked ? 'Draf menunggu tinjauan' : 'Metadata per tabel'}</h2>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">Database
          <Select value={current} onChange={e => setDatabase(e.target.value)}>
            {databases.map(d => <option key={d.name} value={d.name}>{d.name} ({locked ? `${whole.format(d.covered)} draf` : `${whole.format(d.tables)} tabel`})</option>)}</Select>
        </label>
        <SearchInput value={text} onChange={setText} placeholder="Cari nama atau komentar tabel" ariaLabel="Cari tabel" className="min-w-56" />
      </div>
    </div>
    {!locked && data && all > 0 && <div className="flex h-3 overflow-hidden rounded-full bg-(--cui-color-stroke-default)" role="img"
      aria-label={ORDER.map(s => `${STATUS[s].label} ${data.counts[s]}`).join(', ')}>
      {ORDER.map(s => data.counts[s] > 0 && <span key={s} className={STATUS[s].bar} style={{ width: `${(data.counts[s] / all) * 100}%` }} title={`${STATUS[s].label}: ${whole.format(data.counts[s])}`} />)}
    </div>}
    {!locked && <div role="group" aria-label="Saring status tabel" className="flex flex-wrap gap-1">
      <Button type={status ? 'secondary' : 'primary'} label={`Semua (${whole.format(all)})`} onClick={() => pick(undefined)} />
      {ORDER.map(s => <Button key={s} type={status === s ? 'primary' : 'secondary'} label={`${STATUS[s].label} (${whole.format(data?.counts[s] ?? 0)})`} onClick={() => pick(s)} />)}
    </div>}
    {query.isError && <Notice tone="error">{errorText(query.error, 'Daftar tabel tidak dapat dimuat.')}</Notice>}
    <div className={open ? 'grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : ''}>
      <DataTable caption={`Tabel di ${current}`} columns={COLUMNS} rows={data?.tables ?? []} rowKey={r => r.ref} total={data?.total ?? 0}
        page={view.page} size={view.size} loading={query.isFetching} onPage={page => setView(v => ({ ...v, page }))}
        onSize={size => setView(v => ({ ...v, size: size as PageSize, page: 1 }))} sort={view.sort} dir={view.dir}
        onSort={(sort, dir) => setView(v => ({ ...v, sort: sort as View['sort'], dir, page: 1 }))}
        onRowClick={r => setOpen(r.ref)} activeKey={open} empty={locked ? 'Tidak ada draf yang menunggu tinjauan di database ini.' : 'Tidak ada tabel yang cocok.'} />
      {open && <Review key={open} refName={open} canManage={canManage} onClose={() => setOpen(null)} />}
    </div>
  </section>;
}
export function Overview({ databases, canManage, initialStatus }: { databases: MetadataDatabase[]; canManage: boolean; initialStatus?: MetadataStatus }) {
  const [database, setDatabase] = useState('');
  const tables = databases.reduce((n, d) => n + d.tables, 0);
  const described = databases.reduce((n, d) => n + d.described, 0);
  const drafts = databases.reduce((n, d) => n + d.covered, 0);
  const ready = databases.reduce((n, d) => n + d.ready, 0);
  const current = databases.some(d => d.name === database) ? database : databases[0]?.name ?? '';
  if (!databases.length) return <p className="text-sm text-(--cui-color-text-muted)">Akun ClickHouse Anda belum memiliki akses baca ke database mana pun.</p>;
  return <div className="flex flex-col gap-6">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Tile label="Tabel" value={whole.format(tables)} hint={`di ${whole.format(databases.length)} database`} />
      <Tile label="Tabel berdeskripsi" value={tables ? `${pct(described, tables)}%` : '—'} hint={`${whole.format(described)} dari ${whole.format(tables)}`} />
      <Tile label="Menunggu tinjauan" value={whole.format(drafts)} hint="Draf AI per tabel" />
      <Tile label="Siap dikirim" value={whole.format(ready)} hint="Disetujui, belum diterima katalog" />
    </div>
    <Databases databases={databases} active={current} onPick={setDatabase} />
    <Tables key={`${current}-${initialStatus ?? ''}`} databases={databases} current={current} setDatabase={setDatabase} canManage={canManage} initialStatus={initialStatus} />
  </div>;
}
/** Review tab: only tables with an AI draft waiting, grouped by database; the coverage overview lives in Ringkasan. */
export function DraftReview({ databases, canManage, onCreate }: { databases: MetadataDatabase[]; canManage: boolean; onCreate: () => void }) {
  const [database, setDatabase] = useState('');
  const pending = databases.filter(d => d.covered > 0).sort((a, b) => b.covered - a.covered);
  const drafts = pending.reduce((n, d) => n + d.covered, 0);
  const ready = databases.reduce((n, d) => n + d.ready, 0);
  if (!pending.length) return <div className="flex flex-col items-start gap-2 rounded-md border border-(--cui-color-stroke-default) p-4 text-sm">
    <span className="font-medium">Tidak ada draf yang menunggu tinjauan.</span>
    <span className="text-(--cui-color-text-muted)">{ready ? `${whole.format(ready)} tabel sudah disetujui dan siap dikirim melalui tab Ekspor. ` : ''}Draf baru dibuat melalui tab Buat draf AI.</span>
    {canManage && <Button type="secondary" label="Buat draf AI" onClick={onCreate} />}
  </div>;
  const current = pending.some(d => d.name === database) ? database : pending[0].name;
  return <div className="flex flex-col gap-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
      <Tile label="Menunggu tinjauan" value={whole.format(drafts)} hint={`di ${whole.format(pending.length)} database`} />
      <Tile label="Siap dikirim" value={whole.format(ready)} hint="Disetujui, belum diterima katalog" />
    </div>
    <div className="max-h-56 overflow-auto rounded-md border border-(--cui-color-stroke-default)">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Draf menunggu tinjauan per database</caption>
        <thead className="sticky top-0 z-10 bg-(--cui-color-background-muted) text-xs text-(--cui-color-text-muted)"><tr>
          <th scope="col" className="px-3 py-2 font-medium">Database</th>
          <th scope="col" className="px-3 py-2 text-right font-medium">Menunggu tinjauan</th>
          <th scope="col" className="px-3 py-2 text-right font-medium">Siap dikirim</th>
        </tr></thead>
        <tbody>{pending.map(d => <tr key={d.name} onClick={() => setDatabase(d.name)}
          className={`cursor-pointer border-t border-(--cui-color-stroke-default) hover:bg-(--cui-color-background-muted) ${current === d.name ? 'bg-(--cui-color-background-muted) font-medium' : ''}`}>
          <td className="max-w-56 truncate px-3 py-1.5 font-mono" title={d.name}>{d.name}</td>
          <td className="px-3 py-1.5 text-right tabular-nums">{whole.format(d.covered)}</td>
          <td className="px-3 py-1.5 text-right tabular-nums">{whole.format(d.ready)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <Tables key={`${current}-review`} databases={pending} current={current} setDatabase={setDatabase} canManage={canManage} initialStatus="draft" locked />
  </div>;
}
