import { useState } from 'react';
import type { CatalogMatch, FindingKind, MatchPart } from '@/server/kaiAccounts';
import { cn } from '@/utils';
const whole = new Intl.NumberFormat('id-ID');
const percent = new Intl.NumberFormat('id-ID', { style: 'percent', maximumFractionDigits: 0 });
type Level = keyof CatalogMatch;
/** Fills validated with the dataviz palette checks (light and dark surface); inks give >= 4.5:1 inside each fill. */
const PARTS: Record<MatchPart, { label: string; fill: string; ink: string }> = {
  described: { label: 'Berdeskripsi di katalog', fill: 'bg-emerald-600 dark:bg-emerald-500', ink: 'text-[#0b0b0b]' },
  undescribed: { label: 'Tercatat tanpa deskripsi', fill: 'bg-amber-600', ink: 'text-[#0b0b0b]' },
  missing: { label: 'Belum di katalog', fill: 'bg-sky-600 dark:bg-sky-500', ink: 'text-[#0b0b0b]' },
  gone: { label: 'Hilang dari ClickHouse', fill: 'bg-rose-600 dark:bg-rose-500', ink: 'text-white dark:text-[#0b0b0b]' },
};
const ORDER = Object.keys(PARTS) as MatchPart[];
const LEVELS: Record<Level, { label: string; unit: string; kinds: Partial<Record<MatchPart, FindingKind>> }> = {
  tables: { label: 'Tabel', unit: 'tabel', kinds: { missing: 'table_not_in_catalog', gone: 'table_gone' } },
  columns: { label: 'Kolom', unit: 'kolom', kinds: { missing: 'column_not_in_catalog', gone: 'column_gone' } },
};
const INSIDE = 0.14;
const sum = (counts: Record<MatchPart, number>) => ORDER.reduce((n, p) => n + counts[p], 0);
const share = (n: number, total: number) => (total ? n / total : 0);
/** A non-zero share never reads as 0%. */
const pct = (part: number) => (part > 0 && part < 0.005 ? '<1%' : percent.format(part));
function Bar({ level, counts, onPick }: { level: Level; counts: Record<MatchPart, number>; onPick: (kind: FindingKind) => void }) {
  const [tip, setTip] = useState<MatchPart | null>(null);
  const { label, unit, kinds } = LEVELS[level];
  const total = sum(counts);
  const parts = ORDER.filter(p => counts[p] > 0);
  const name = `${label}: ${whole.format(total)} ${unit}. ` + parts.map(p => `${PARTS[p].label} ${whole.format(counts[p])} (${pct(share(counts[p], total))})`).join(', ');
  let start = 0;
  return <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
    <span className="shrink-0 text-sm font-medium sm:w-14">{label}</span>
    <div role="group" aria-label={name} className="flex h-7 min-w-0 flex-1 gap-0.5">
      {parts.map(p => {
        const part = share(counts[p], total), kind = kinds[p], leftHalf = start < 0.5;
        start += part;
        const text = `${PARTS[p].label}: ${whole.format(counts[p])} ${unit} (${pct(part)})${kind ? '. Klik untuk melihat daftarnya.' : ''}`;
        const body = <>
          {part >= INSIDE && <span aria-hidden="true" className={cn('pl-2 text-xs font-semibold tabular-nums', PARTS[p].ink)}>{pct(part)}</span>}
          {tip === p && <span role="tooltip" className={cn('pointer-events-none absolute bottom-full z-20 mb-2 w-max max-w-[16rem] rounded-md border border-(--cui-color-stroke-default) bg-(--cui-color-background-default) px-3 py-2 text-left shadow-md', leftHalf ? 'left-0' : 'right-0')}>
            <span className="block text-sm font-semibold tabular-nums text-(--cui-color-text-default)">{whole.format(counts[p])} {unit}</span>
            <span className="flex items-center gap-2 text-xs text-(--cui-color-text-muted)"><span aria-hidden="true" className={cn('h-0.5 w-3 rounded-full', PARTS[p].fill)} />{PARTS[p].label}, {pct(part)}</span>
          </span>}
        </>;
        const common = {
          'aria-label': text, style: { flexGrow: counts[p], flexBasis: 0 },
          className: cn('relative flex min-w-1.5 items-center whitespace-nowrap rounded outline-offset-2 transition-[filter] hover:brightness-110 focus-visible:brightness-110', PARTS[p].fill),
          onMouseEnter: () => setTip(p), onMouseLeave: () => setTip(null), onFocus: () => setTip(p), onBlur: () => setTip(null),
        };
        return kind
          ? <button key={p} type="button" {...common} className={cn(common.className, 'cursor-pointer')} onClick={() => onPick(kind)}>{body}</button>
          : <span key={p} tabIndex={0} {...common}>{body}</span>;
      })}
    </div>
  </div>;
}
function Count({ level, part, counts, onPick }: { level: Level; part: MatchPart; counts: Record<MatchPart, number>; onPick: (kind: FindingKind) => void }) {
  const n = counts[part], kind = LEVELS[level].kinds[part];
  const value = <>{whole.format(n)} <span className="block text-xs text-(--cui-color-text-muted) sm:inline sm:text-sm">({pct(share(n, sum(counts)))})</span></>;
  if (!kind || !n) return <>{value}</>;
  return <button type="button" className="tabular-nums underline decoration-dotted underline-offset-2 hover:decoration-solid"
    aria-label={`Lihat ${whole.format(n)} ${LEVELS[level].unit} ${PARTS[part].label.toLowerCase()}`} onClick={() => onPick(kind)}>{value}</button>;
}
/** How ClickHouse lines up with the catalog for one database: a segmented bar per level, and the same numbers as a table. */
export function Match({ match, onPick }: { match: CatalogMatch; onPick: (kind: FindingKind) => void }) {
  if (!sum(match.tables) && !sum(match.columns)) return null;
  const levels = Object.keys(LEVELS) as Level[];
  return <section aria-label="Kecocokan dengan katalog" className="flex flex-col gap-3 rounded-lg border border-(--cui-color-stroke-default) p-4">
    <div>
      <h3 className="text-sm font-medium">Kecocokan dengan katalog</h3>
      <p className="text-xs text-(--cui-color-text-muted)">Tabel dan kolom ClickHouse dibandingkan dengan salinan katalog terakhir. Arahkan kursor ke bagian bar untuk detail; bagian yang punya daftar temuan dapat diklik.</p>
    </div>
    {levels.map(level => <Bar key={level} level={level} counts={match[level]} onPick={onPick} />)}
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Kecocokan tabel dan kolom dengan katalog</caption>
        <thead className="text-xs text-(--cui-color-text-muted)"><tr>
          <th scope="col" className="py-1.5 pr-3 font-medium">Status</th>
          {levels.map(level => <th key={level} scope="col" className="px-3 py-1.5 text-right font-medium">{LEVELS[level].label}</th>)}
        </tr></thead>
        <tbody>{ORDER.map(part => <tr key={part} className="border-t border-(--cui-color-stroke-default)">
          <th scope="row" className="py-1.5 pr-3 font-normal"><span className="flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-3 shrink-0 rounded-sm', PARTS[part].fill)} />{PARTS[part].label}</span></th>
          {levels.map(level => <td key={level} className="whitespace-nowrap py-1.5 pl-3 text-right align-top tabular-nums sm:px-3">
            <Count level={level} part={part} counts={match[level]} onPick={onPick} /></td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {match.tables.gone > 0 && <p className="text-xs text-(--cui-color-text-muted)">Hilang dari ClickHouse juga mencakup tabel yang tidak dapat dibaca akun ClickHouse Anda. Periksa hak akses sebelum meminta tim katalog menghapusnya.</p>}
  </section>;
}
