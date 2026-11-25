import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { AccessDenied, PermissionsUnavailable } from '@/components/shared';
import { METADATA_TABS, MetadataPage } from '@/components/metadata/Page';
import type { MetadataTab } from '@/components/metadata/Page';
import { SystemCapabilities } from '@/constants';
import { useCapabilities } from '@/hooks';
export const Route = createFileRoute('/_app/metadata')({
  validateSearch: (search: Record<string, unknown>): { tab: MetadataTab } => ({
    tab: METADATA_TABS.includes(search.tab as MetadataTab) ? (search.tab as MetadataTab) : 'overview',
  }),
  component: MetadataRoute,
});
function MetadataRoute() {
  const { hasCapability, isLoading, isError } = useCapabilities();
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: '/metadata' });
  if (isLoading) return null;
  if (isError) return <PermissionsUnavailable />;
  if (!hasCapability(SystemCapabilities.READ_CONFIGS)) return <AccessDenied />;
  return <MetadataPage tab={tab} onTab={next => void navigate({ search: { tab: next } })} />;
}
