import { useState } from 'react';
import { Button } from '@clickhouse/click-ui';
import type { MetadataDatabase, MetadataValue } from '@/server/kaiAccounts';
import { Notice, Select, errorText } from '../users/AccountFields';
import { metadataExportFn } from '@/server/kaiAccounts';
const cell = (v: MetadataValue | string | undefined) => {
  const text = v === undefined ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** One CSV per level: identity columns, then one column per field key. */
function toCsv(head: string[], keys: string[], rows: { id: string[]; fields: Record<string, MetadataValue> }[]) {
  const lines = rows.map(r => [...r.id, ...keys.map(k => r.fields[k])]);
  return '﻿' + [[...head, ...keys], ...lines].map(r => r.map(cell).join(',')).join('\r\n');
}
function download(name: string, type: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  URL.revokeObjectURL(url);
}
/** Approved values only, with the template's keys, tables and columns kept apart, for the client's catalog to ingest. */
export function Export({ databases }: { databases: MetadataDatabase[] }) {
  const [database, setDatabase] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('');
  async function run(format: 'json' | 'csv') {
    setBusy(true); setError(''); setDone('');
    try {
      const data = await metadataExportFn({ data: database ? { database } : {} });
      const base = `kai-metadata-${database || 'semua'}-${new Date().toISOString().slice(0, 10)}`;
      const names = format === 'json' ? [`${base}.json`] : [`${base}-tabel.csv`, `${base}-kolom.csv`];
      if (format === 'json') download(names[0], 'application/json', JSON.stringify(data, null, 2));
      else {
        download(names[0], 'text/csv;charset=utf-8', toCsv(['database', 'table'], data.fields.table.map(f => f.key),
          data.tables.map(t => ({ id: [t.database, t.table], fields: t.fields }))));
        download(names[1], 'text/csv;charset=utf-8', toCsv(['database', 'table', 'column'], data.fields.column.map(f => f.key),
          data.columns.map(c => ({ id: [c.database, c.table, c.column], fields: c.fields }))));
      }
      setDone(`${data.tables.length.toLocaleString('id-ID')} tabel dan ${data.columns.length.toLocaleString('id-ID')} kolom diekspor ke ${names.join(' dan ')}.`);
    } catch (cause) {
      setError(errorText(cause, 'Ekspor gagal. Silakan coba lagi.'));
    } finally {
      setBusy(false);
    }
  }
  return <section className="flex max-w-3xl flex-col gap-3" aria-label="Ekspor metadata">
    <p className="text-sm text-(--cui-color-text-muted)">Hanya nilai yang sudah disetujui, menggunakan kunci dari templat field (field nonaktif tidak ikut). Metadata tabel dan kolom dipisah: JSON berisi daftar field per tingkat, lalu daftar <code>tables</code> dan daftar <code>columns</code>; CSV menjadi dua file, satu untuk tabel dan satu untuk kolom. Komentar ClickHouse tidak ikut karena katalog biasanya sudah membacanya langsung dari ClickHouse.</p>
    <label className="flex max-w-sm flex-col gap-1 text-sm">Database
      <Select value={database} onChange={e => setDatabase(e.target.value)}>
        <option value="">Semua database</option>{databases.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}</Select>
    </label>
    <div className="flex flex-wrap gap-2">
      <Button type="primary" label="Unduh JSON" disabled={busy} onClick={() => void run('json')} />
      <Button type="secondary" label="Unduh CSV (2 file)" disabled={busy} onClick={() => void run('csv')} />
    </div>
    {done && <Notice tone="success">{done}</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    <p className="text-xs text-(--cui-color-text-muted)">Pengiriman otomatis lewat API ke katalog in-house menyusul setelah format API mereka disepakati; isi field tetap mengikuti templat ini.</p>
  </section>;
}
