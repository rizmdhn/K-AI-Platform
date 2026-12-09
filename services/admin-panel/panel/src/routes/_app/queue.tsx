import { createFileRoute } from '@tanstack/react-router';
import { AccessDenied, PermissionsUnavailable } from '@/components/shared';
import { LocalQueue, OutsideQueue } from '@/components/semantic/LocalQueue';
import { SystemCapabilities } from '@/constants';
import { useCapabilities } from '@/hooks';
export const Route = createFileRoute('/_app/queue')({ component: QueueRoute });
/** Everything running on the local model in one place: the draft queue and the work outside it. */
function QueueRoute() {
  const { hasCapability, isLoading, isError } = useCapabilities();
  if (isLoading) return null;
  if (isError) return <PermissionsUnavailable />;
  if (!hasCapability(SystemCapabilities.READ_CONFIGS)) return <AccessDenied />;
  return <div className="flex flex-col gap-4 p-4 md:p-6">
    <header className="flex flex-col gap-1">
      <h1 className="text-xl font-medium">Antrean model</h1>
      <p className="max-w-3xl text-sm text-(--cui-color-text-muted)">Semua pekerjaan yang memakai model AI lokal. Model yang aktif dan pengaturannya ada di Integrasi → Model AI lokal.</p>
    </header>
    <LocalQueue canManage={hasCapability(SystemCapabilities.MANAGE_CONFIGS)} />
    <OutsideQueue />
  </div>;
}
