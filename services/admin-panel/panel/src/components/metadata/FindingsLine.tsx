import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { metadataFindingsSummaryFn } from '@/server/kaiAccounts';
import { FINDING, KINDS } from './Findings';
const whole = new Intl.NumberFormat('id-ID');
/** One dashboard line for metadata findings: counts by kind and a link, never the list itself. */
export function FindingsLine() {
  const query = useQuery({ queryKey: ['kaiMetadataFindingsSummary'], queryFn: () => metadataFindingsSummaryFn(), retry: false });
  const s = query.data;
  if (!s || !s.total) return null;
  const parts = KINDS.filter(k => s.counts[k]).map(k => `${whole.format(s.counts[k])} ${FINDING[k].label.toLowerCase()}`);
  return <section aria-label="Temuan metadata" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-l-4 border-(--cui-color-accent-info) px-4 py-3 text-sm">
    <span><b className="font-medium">Metadata: {whole.format(s.total)} temuan</b> di {whole.format(s.databases)} database ({parts.join(', ')}).</span>
    <Link to="/metadata" search={{ tab: 'findings' }} className="font-medium text-(--cui-color-text-link) underline">Lihat temuan</Link>
  </section>;
}
