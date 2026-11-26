import { useState } from 'react';
import { Button } from '@clickhouse/click-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MetadataField } from '@/server/kaiAccounts';
import { Notice, Select, errorText, inputClass } from '../users/AccountFields';
import { metadataFieldsFn, saveMetadataFieldsFn } from '@/server/kaiAccounts';
const LEVEL = { table: 'Tabel', column: 'Kolom' } as const;
type Level = keyof typeof LEVEL;
const NEW: Record<Level, string> = { table: 'new-table', column: 'new-column' };
const TYPE = { text: 'Teks', choice: 'Pilihan', boolean: 'Ya / tidak' } as const;
const FILL = { ai: 'AI lalu ditinjau', manual: 'Manual' } as const;
const blank = (level: Level): MetadataField => ({ id: '', key: '', label: '', level, type: 'text', options: [], fill: 'ai', hint: '', required: false, active: true });
const yes = (on: boolean) => (on ? 'Ya' : <span className="text-(--cui-color-text-muted)">—</span>);
/** One field's settings, stacked; saving writes the whole template with this field replaced or added. */
function Detail({ initial, isNew, canManage, busy, error, onSave, onClose }: {
  initial: MetadataField; isNew: boolean; canManage: boolean; busy: boolean; error: string; onSave: (f: MetadataField) => void; onClose: () => void;
}) {
  const [field, setField] = useState(initial);
  const set = <K extends keyof MetadataField>(key: K) => (value: MetadataField[K]) => setField(f => ({ ...f, [key]: value }));
  const disabled = !canManage || busy;
  return <aside className="flex flex-col gap-3 rounded-md border border-(--cui-color-stroke-default) p-3 xl:sticky xl:top-4 xl:self-start" aria-label="Detail field">
    <div className="flex items-start justify-between gap-2">
      <div><h3 className="font-medium">{isNew ? `Field ${LEVEL[field.level].toLowerCase()} baru` : field.label || 'Field'}</h3>
        <span className="block text-xs text-(--cui-color-text-muted)">Berlaku untuk setiap {LEVEL[field.level].toLowerCase()}</span>
        {!isNew && <span className="text-xs text-(--cui-color-text-muted)">ID internal <code>{field.id}</code>: tetap, walau kunci diganti</span>}</div>
      <Button type="secondary" label="Tutup" onClick={onClose} />
    </div>
    <label className="flex flex-col gap-1 text-sm">Label<input className={inputClass} value={field.label} disabled={disabled} placeholder="Pemilik data" onChange={e => set('label')(e.target.value)} /></label>
    <label className="flex flex-col gap-1 text-sm">Kunci di ekspor
      <input className={`${inputClass} font-mono`} value={field.key} disabled={disabled} placeholder="business_owner" onChange={e => set('key')(e.target.value)} />
      <span className="text-xs text-(--cui-color-text-muted)">Samakan dengan nama field di katalog tujuan. Huruf kecil, angka, garis bawah.</span></label>
    <label className="flex flex-col gap-1 text-sm">Tipe<Select value={field.type} disabled={disabled} onChange={e => set('type')(e.target.value as MetadataField['type'])}>
      <option value="text">Teks</option><option value="choice">Pilihan</option><option value="boolean">Ya / tidak</option></Select></label>
    {field.type === 'choice' && <label className="flex flex-col gap-1 text-sm">Pilihan (satu per baris)
      <textarea className={`${inputClass} min-h-20 font-mono`} value={field.options.join('\n')} disabled={disabled} onChange={e => set('options')(e.target.value.split('\n'))} /></label>}
    <label className="flex flex-col gap-1 text-sm">Diisi oleh<Select value={field.fill} disabled={disabled} onChange={e => set('fill')(e.target.value as MetadataField['fill'])}>
      <option value="ai">AI lalu ditinjau admin</option><option value="manual">Manual saja</option></Select></label>
    <label className="flex flex-col gap-1 text-sm">{field.fill === 'ai' ? 'Petunjuk untuk model AI' : 'Petunjuk pengisian'}
      <textarea className={`${inputClass} min-h-16`} value={field.hint} disabled={disabled} onChange={e => set('hint')(e.target.value)} /></label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={field.required} disabled={disabled} onChange={e => set('required')(e.target.checked)} />Wajib untuk status Lengkap</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={field.active} disabled={disabled} onChange={e => set('active')(e.target.checked)} />Aktif (nonaktif: tidak tampil dan tidak diekspor, nilai lama tetap disimpan)</label>
    {error && <Notice tone="error">{error}</Notice>}
    {canManage && <div className="flex flex-wrap gap-2">
      <Button type="primary" label={busy ? 'Menyimpan…' : isNew ? 'Tambah field' : 'Simpan field'} disabled={busy} onClick={() => onSave(field)} />
      <Button type="secondary" label="Batal" disabled={busy} onClick={onClose} />
    </div>}
  </aside>;
}
/** Fields of one level as a compact table; a row opens its detail. */
function FieldList({ level, fields, open, canManage, busy, onPick }: { level: Level; fields: MetadataField[]; open: string | null; canManage: boolean; busy: boolean; onPick: (id: string) => void }) {
  const rows = fields.filter(f => f.level === level);
  return <section className="flex flex-col gap-2" aria-label={`Field ${LEVEL[level].toLowerCase()}`}>
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div><h2 className="text-sm font-medium">Field {LEVEL[level].toLowerCase()} <span className="font-normal text-(--cui-color-text-muted)">({rows.length})</span></h2>
        <p className="text-xs text-(--cui-color-text-muted)">{level === 'table' ? 'Satu nilai per tabel, misalnya deskripsi tabel atau pemilik data.' : 'Satu nilai per kolom, misalnya deskripsi kolom, PII, CDE.'}</p></div>
      {canManage && <Button type="secondary" label={`Tambah field ${LEVEL[level].toLowerCase()}`} disabled={busy || fields.length >= 30} onClick={() => onPick(NEW[level])} />}
    </div>
    <div className="overflow-auto rounded-md border border-(--cui-color-stroke-default)">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Field {LEVEL[level].toLowerCase()}</caption>
        <thead className="bg-(--cui-color-background-muted) text-xs text-(--cui-color-text-muted)"><tr>
          {['Label', 'Kunci', 'Tipe', 'Diisi oleh', 'Wajib', 'Status'].map(h => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}
        </tr></thead>
        <tbody>{rows.map(f => <tr key={f.id} onClick={() => onPick(f.id)}
          className={`cursor-pointer border-t border-(--cui-color-stroke-default) hover:bg-(--cui-color-background-muted) ${open === f.id ? 'bg-(--cui-color-background-muted) font-medium' : ''} ${f.active ? '' : 'text-(--cui-color-text-muted)'}`}>
          <td className="px-3 py-2">{f.label}</td>
          <td className="px-3 py-2 font-mono">{f.key}</td>
          <td className="px-3 py-2">{TYPE[f.type]}{f.type === 'choice' ? ` (${f.options.length})` : ''}</td>
          <td className="px-3 py-2">{FILL[f.fill]}</td>
          <td className="px-3 py-2">{yes(f.required)}</td>
          <td className="px-3 py-2">{f.active ? 'Aktif' : 'Nonaktif'}</td>
        </tr>)}
        {!rows.length && <tr><td colSpan={6} className="px-3 py-3 text-(--cui-color-text-muted)">Belum ada field {LEVEL[level].toLowerCase()}.</td></tr>}</tbody>
      </table>
    </div>
  </section>;
}
/** The field template as a list; a row (or "Tambah field") opens its detail beside the list. */
export function Fields({ canManage }: { canManage: boolean }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['kaiMetadataFields'], queryFn: () => metadataFieldsFn(), retry: false });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('');
  const fields = query.data?.settings.fields ?? [];
  const newLevel = (Object.keys(NEW) as Level[]).find(l => NEW[l] === open);
  const current = newLevel ? blank(newLevel) : fields.find(f => f.id === open);
  async function save(field: MetadataField) {
    setBusy(true); setError(''); setDone('');
    const cleaned = { ...field, options: field.options.map(o => o.trim()).filter(Boolean) };
    const next = newLevel ? [...fields, cleaned] : fields.map(f => (f.id === field.id ? cleaned : f));
    try {
      const result = await saveMetadataFieldsFn({ data: { fields: next } });
      client.setQueryData(['kaiMetadataFields'], (old: typeof query.data) => (old ? { ...old, settings: result.settings } : old));
      void client.invalidateQueries({ queryKey: ['kaiMetadata'] });
      setOpen(null);
      setDone(`Field "${cleaned.label}" disimpan. Draf AI berikutnya mengisi field yang masih kosong.`);
    } catch (cause) {
      setError(errorText(cause, 'Field tidak dapat disimpan.'));
    } finally {
      setBusy(false);
    }
  }
  const pick = (id: string) => { setError(''); setDone(''); setOpen(id); };
  return <section className="flex flex-col gap-3" aria-label="Templat field metadata">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <p className="max-w-3xl text-sm text-(--cui-color-text-muted)">Apa yang dicatat K-AI, terpisah untuk tabel dan kolom seperti di katalog tujuan. Kunci digunakan apa adanya di ekspor; bila katalog menambah field, tambahkan di sini, bila menghapus, nonaktifkan. Klik field untuk mengubahnya.</p>
    </div>
    {query.isPending && <p className="text-sm text-(--cui-color-text-muted)">Memuat…</p>}
    {query.isError && <Notice tone="error">{errorText(query.error, 'Templat field tidak dapat dimuat.')}</Notice>}
    {query.data && !query.data.storage_available && <Notice tone="warning">Penyimpanan pengaturan belum disiapkan di server (jalankan make migrate).</Notice>}
    {done && <Notice tone="success">{done}</Notice>}
    {query.data && <div className={current ? 'grid gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : ''}>
      <div className="flex flex-col gap-6">
        {(['table', 'column'] as Level[]).map(level => <FieldList key={level} level={level} fields={fields} open={open} canManage={canManage} busy={busy} onPick={pick} />)}
      </div>
      {current && <Detail key={open ?? ''} initial={current} isNew={!!newLevel} canManage={canManage} busy={busy} error={error} onSave={f => void save(f)} onClose={() => setOpen(null)} />}
    </div>}
  </section>;
}
