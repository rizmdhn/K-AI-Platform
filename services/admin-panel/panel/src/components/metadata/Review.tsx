import { useState } from 'react';
import { Button } from '@clickhouse/click-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MetadataDetail, MetadataField, MetadataValue } from '@/server/kaiAccounts';
import { Notice, Select, errorText, inputClass } from '../users/AccountFields';
import { metadataTableFn, reviewMetadataFn } from '@/server/kaiAccounts';
import { StatusTag } from './Status';
type Values = Record<string, MetadataValue | null>;
interface Form { table: Values; columns: Record<string, Values> }
/** Approved values with the model's draft on top, so the admin reviews what will be saved. */
function initial(detail: MetadataDetail): Form {
  const merge = (a?: Record<string, MetadataValue>, b?: Record<string, MetadataValue>): Values => ({ ...a, ...b });
  return {
    table: merge(detail.verified.table, detail.proposed.table),
    columns: Object.fromEntries(detail.columns.map(c => [c.name, merge(detail.verified.columns?.[c.name], detail.proposed.columns?.[c.name])])),
  };
}
function Input({ field, value, disabled, onChange, wide }: { field: MetadataField; value: MetadataValue | null | undefined; disabled: boolean; onChange: (v: MetadataValue | null) => void; wide?: boolean }) {
  if (field.type === 'boolean') return <Select aria-label={field.label} value={value === true ? 'yes' : value === false ? 'no' : ''} disabled={disabled}
    onChange={e => onChange(e.target.value === '' ? null : e.target.value === 'yes')}>
    <option value="">—</option><option value="yes">Ya</option><option value="no">Tidak</option></Select>;
  if (field.type === 'choice') return <Select aria-label={field.label} value={typeof value === 'string' ? value : ''} disabled={disabled} onChange={e => onChange(e.target.value || null)}>
    <option value="">—</option>{field.options.map(o => <option key={o} value={o}>{o}</option>)}</Select>;
  const text = typeof value === 'string' ? value : '';
  return wide
    ? <textarea aria-label={field.label} className={`${inputClass} min-h-20`} value={text} disabled={disabled} onChange={e => onChange(e.target.value || null)} />
    : <input aria-label={field.label} className={inputClass} value={text} disabled={disabled} onChange={e => onChange(e.target.value || null)} />;
}
/** AI mark next to a value that comes from the pending draft. */
const Proposed = ({ on }: { on: boolean }) => (on ? <span className="ml-1 rounded border border-violet-500/40 px-1 text-[10px] font-medium text-violet-700 dark:text-violet-300">AI</span> : null);
function Editor({ detail, canManage, onSaved }: { detail: MetadataDetail; canManage: boolean; onSaved: (d: MetadataDetail) => void }) {
  const [form, setForm] = useState<Form>(() => initial(detail));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('');
  const tableFields = detail.fields.filter(f => f.level === 'table'), columnFields = detail.fields.filter(f => f.level === 'column');
  const draft = detail.status === 'draft';
  async function act(action: 'approve' | 'reject') {
    setBusy(true); setError(''); setDone('');
    try {
      const saved = await reviewMetadataFn({ data: { ref: detail.ref, action, ...(action === 'approve' ? { values: form } : {}) } });
      onSaved(saved);
      setForm(initial(saved));
      setDone(action === 'approve' ? 'Rekomendasi disetujui dan siap dikirim ke katalog melalui tab Ekspor. Agent menggunakannya setelah katalog menerimanya.' : 'Draf ditolak. Tabel ini tidak akan diusulkan kembali hingga skemanya berubah atau field baru ditambahkan.');
    } catch (cause) {
      setError(errorText(cause, 'Tidak dapat disimpan. Silakan coba lagi.'));
    } finally {
      setBusy(false);
    }
  }
  return <div className="flex flex-col gap-3">
    {tableFields.map(f => <label key={f.id} className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{f.label}{f.required ? ' *' : ''}<Proposed on={detail.proposed.table?.[f.id] !== undefined} /></span>
      <Input field={f} value={form.table[f.id]} disabled={!canManage || busy} wide onChange={v => setForm(p => ({ ...p, table: { ...p.table, [f.id]: v } }))} />
      {detail.catalog_description && f.level === 'table' && f.id === 'table_description' && <span className="text-xs text-(--cui-color-text-muted)">Di katalog: {detail.catalog_description}</span>}
      {detail.comment && f.id === 'table_description' && <span className="text-xs text-(--cui-color-text-muted)">Komentar ClickHouse: {detail.comment}</span>}
    </label>)}
    {columnFields.length > 0 && <div className="max-h-[55vh] overflow-auto rounded-md border border-(--cui-color-stroke-default)">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Kolom {detail.ref}</caption>
        <thead className="sticky top-0 z-10 bg-(--cui-color-background-muted) text-xs text-(--cui-color-text-muted)"><tr>
          <th scope="col" className="px-2 py-2 font-medium">Kolom</th>
          {columnFields.map(f => <th key={f.id} scope="col" className="min-w-36 px-2 py-2 font-medium">{f.label}{f.required ? ' *' : ''}</th>)}
        </tr></thead>
        <tbody>{detail.columns.map(c => <tr key={c.name} className="border-t border-(--cui-color-stroke-default) align-top">
          <td className="px-2 py-1.5"><div className="font-mono">{c.name}</div><div className="text-xs text-(--cui-color-text-muted)">{c.type}</div>
            {c.catalog_description && <div className="max-w-48 text-xs text-(--cui-color-text-muted)" title={c.catalog_description}>Di katalog: {c.catalog_description}</div>}
            {c.comment && <div className="max-w-48 text-xs text-(--cui-color-text-muted)" title={c.comment}>Komentar CH: {c.comment}</div>}</td>
          {columnFields.map(f => <td key={f.id} className="px-2 py-1.5">
            <Input field={f} value={form.columns[c.name]?.[f.id]} disabled={!canManage || busy}
              onChange={v => setForm(p => ({ ...p, columns: { ...p.columns, [c.name]: { ...p.columns[c.name], [f.id]: v } } }))} />
            <Proposed on={detail.proposed.columns?.[c.name]?.[f.id] !== undefined} />
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>}
    {done && <Notice tone="success">{done}</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {canManage && <div className="flex flex-wrap gap-2">
      <Button type="primary" label={busy ? 'Menyimpan…' : draft ? 'Setujui untuk dikirim' : 'Simpan rekomendasi'} disabled={busy} onClick={() => void act('approve')} />
      {draft && <Button type="secondary" label="Tolak draf" disabled={busy} onClick={() => void act('reject')} />}
    </div>}
    {canManage && <p className="text-xs text-(--cui-color-text-muted)">Katalog perusahaan adalah sumber kebenaran; yang disimpan di sini adalah rekomendasi untuk dikirim ke katalog. * wajib untuk status Lengkap. Tanda AI = isian dari draf model lokal; periksa sebelum menyetujui. Kosongkan isian untuk menghapusnya.</p>}
  </div>;
}
/** One table's metadata beside the coverage list: every active field, editable by admins who may change settings. */
export function Review({ refName, canManage, onClose }: { refName: string; canManage: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['kaiMetadata', 'table', refName], queryFn: () => metadataTableFn({ data: { ref: refName } }), retry: false });
  const saved = (detail: MetadataDetail) => {
    client.setQueryData(['kaiMetadata', 'table', refName], detail);
    void client.invalidateQueries({ queryKey: ['kaiMetadata', 'tables'] });
    void client.invalidateQueries({ queryKey: ['kaiMetadataDatabases'] });
  };
  const detail = query.data;
  return <aside className="flex flex-col gap-3 rounded-md border border-(--cui-color-stroke-default) p-3 xl:sticky xl:top-4 xl:max-h-[90vh] xl:self-start xl:overflow-y-auto">
    <div className="flex items-start justify-between gap-2">
      <div className="flex flex-col gap-1"><h3 className="font-mono font-medium">{refName}</h3>
        {detail && <span className="flex items-center gap-2 text-xs text-(--cui-color-text-muted)"><StatusTag status={detail.status} />
          {detail.required ? `${detail.filled} / ${detail.required} isian wajib` : 'Tidak ada field wajib'}</span>}</div>
      <Button type="secondary" label="Tutup" onClick={onClose} />
    </div>
    {query.isPending && <p className="text-sm text-(--cui-color-text-muted)">Memuat…</p>}
    {query.isError && <Notice tone="error">{errorText(query.error, 'Metadata tabel ini tidak dapat dimuat.')}</Notice>}
    {detail && <Editor key={`${detail.ref}-${detail.updated_at}`} detail={detail} canManage={canManage} onSaved={saved} />}
  </aside>;
}
