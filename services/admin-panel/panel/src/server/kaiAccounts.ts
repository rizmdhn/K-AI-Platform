import { z } from 'zod';
import { createServerFn } from '@tanstack/react-start';
import { apiFetch, extractApiError } from './utils/api';
import { requireCapability } from './capabilities';
import { SystemCapabilities } from '@/constants';
export interface AccountSetup {
  id: string; status: 'pending' | 'active' | 'existing' | 'disabled'; role: 'USER' | 'ADMIN'; name: string; email: string; expiresAt?: string; warehouse_revocation_pending?: boolean; chatbot_cleanup_pending?: boolean;
  warehouse: { service: string; username: string; status: 'unverified' } | null;
}
export interface Invitation { activationUrl: string; expiresAt: string; email?: { to: string; sent: boolean; configured?: boolean; message?: string } }
const warehouse = z.object({ service: z.string().min(1).max(253), username: z.string().min(1).max(1024), confirmed: z.literal(true) }).strict().nullable();
const id = z.string().regex(/^[a-f0-9]{24}$/);
async function call<T>(url: string, capability: string, method = 'GET', body?: unknown): Promise<T> {
  try { await requireCapability(capability); } catch (error) {
    throw new Error(error instanceof Error && error.message.startsWith('Insufficient permissions') ? 'Anda tidak punya izin untuk tindakan ini.' : 'Sesi Anda berakhir. Silakan login ulang.');
  }
  let response: Response;
  try { response = await apiFetch(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); } catch {
    throw new Error('Layanan platform tidak bisa dihubungi atau sesi berakhir. Muat ulang halaman, lalu coba lagi.');
  }
  if (!response.ok) await extractApiError(response, 'Layanan akun sedang tidak tersedia');
  return response.json() as Promise<T>;
}
export const provisionUserFn = createServerFn({ method: 'POST' })
  .inputValidator(z.object({ name: z.string().trim().min(1).max(200), email: z.string().email().max(254), role: z.enum(['USER', 'ADMIN']), warehouse }).strict())
  .handler(async ({ data }): Promise<Invitation & { account: AccountSetup }> => call('/api/admin/users', SystemCapabilities.MANAGE_USERS, 'POST', data));
export const accountSetupFn = createServerFn({ method: 'GET' }).inputValidator(z.object({ id }).strict())
  .handler(async ({ data }): Promise<AccountSetup> => call(`/api/admin/users/${data.id}/kai-account`, SystemCapabilities.READ_USERS));
export const reissueActivationFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id }).strict())
  .handler(async ({ data }): Promise<Invitation> => call(`/api/admin/users/${data.id}/kai-activation`, SystemCapabilities.MANAGE_USERS, 'POST', {}));

export const resetPasswordFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id }).strict())
  .handler(async ({ data }): Promise<Invitation> => call(`/api/admin/users/${data.id}/kai-password-reset`, SystemCapabilities.MANAGE_USERS, 'POST', {}));

export const setRoleFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id, role: z.enum(['USER', 'ADMIN']) }).strict())
  .handler(async ({ data }): Promise<AccountSetup> => call(`/api/admin/users/${data.id}/kai-role`, SystemCapabilities.MANAGE_USERS, 'PATCH', { role: data.role }));

export const updateProfileFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id, name: z.string().trim().min(1).max(200), email: z.string().trim().email().max(254) }).strict())
  .handler(async ({ data }): Promise<AccountSetup> => call(`/api/admin/users/${data.id}/kai-profile`, SystemCapabilities.MANAGE_USERS, 'PATCH', { name: data.name, email: data.email.toLowerCase() }));

export const disableAccountFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id }).strict())
  .handler(async ({ data }): Promise<{ account: AccountSetup; cleanup_complete: boolean; cleanup?: { sessions: boolean; warehouse: boolean; chatbot: boolean } }> => call(`/api/admin/users/${data.id}/kai-disable`, SystemCapabilities.MANAGE_USERS, 'POST', {}));

export interface WarehouseAccess {
  state: 'reference_required' | 'not_prepared' | 'ready' | 'active' | 'revoked';
  service: { host: string; port: number }; ch_username: string | null;
  credentials_saved: boolean; reference_matches: boolean; cleanup_complete?: boolean;
}
export const warehouseAccessFn = createServerFn({ method: 'GET' }).inputValidator(z.object({ id }).strict())
  .handler(async ({ data }): Promise<WarehouseAccess> => call(`/api/admin/users/${data.id}/kai-warehouse`, SystemCapabilities.READ_USERS));
export const saveWarehouseCredentialsFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id, username: z.string().trim().min(1).max(1024), password: z.string().min(1).max(4096).refine(value => !value.includes('\0') && new TextEncoder().encode(value).length <= 4096) }).strict())
  .handler(async ({ data }): Promise<WarehouseAccess> => call(`/api/admin/users/${data.id}/kai-warehouse/save`, SystemCapabilities.MANAGE_USERS, 'POST', { username: data.username, password: data.password }));
export interface WarehouseCheck { ok: boolean; message: string }
export const checkConnectionFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id }).strict())
  .handler(async ({ data }): Promise<WarehouseCheck> => call(`/api/admin/users/${data.id}/kai-warehouse/check/connection`, SystemCapabilities.MANAGE_USERS, 'POST', {}));
export const checkCredentialsFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id, username: z.string().trim().min(1).max(1024), password: z.string().min(1).max(4096) }).strict())
  .handler(async ({ data }): Promise<WarehouseCheck> => call(`/api/admin/users/${data.id}/kai-warehouse/check/credentials`, SystemCapabilities.MANAGE_USERS, 'POST', { username: data.username, password: data.password }));
export const releaseWarehouseFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id }).strict())
  .handler(async ({ data }): Promise<WarehouseAccess> => call(`/api/admin/users/${data.id}/kai-warehouse/release`, SystemCapabilities.MANAGE_USERS, 'POST', {}));
export const revokeWarehouseFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id }).strict())
  .handler(async ({ data }): Promise<WarehouseAccess> => call(`/api/admin/users/${data.id}/kai-warehouse`, SystemCapabilities.MANAGE_USERS, 'DELETE', {}));

export interface WarehouseReadiness {
  version: 2; scope: 'local_configuration_only'; database_verified: false; cloud_verified: false;
  checks: Record<'binding_dsn' | 'enrollment_dsn' | 'distinct_runtime_users' | 'keyring' | 'warehouse_target', { ok: boolean; code: string }>;
}
export const warehouseReadinessFn = createServerFn({ method: 'GET' }).inputValidator(z.object({ id }).strict())
  .handler(async ({ data }): Promise<WarehouseReadiness> => call(`/api/admin/users/${data.id}/kai-warehouse/readiness`, SystemCapabilities.READ_USERS));

export interface Problems {
  generated_at: string; calls_24h: number | null; errors_24h: number | null;
  system: { code: string; check?: string; calls?: number; errors?: number }[];
  accounts: { id: string; name: string; email: string; issues: { code: string; at?: string; count?: number; parts?: ('warehouse' | 'chatbot')[] }[] }[];
}
export const problemsFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<Problems> => call('/api/admin/users/kai-problems', SystemCapabilities.READ_USERS));

// Token usage from LibreChat transactions; usd is null until prices are saved under Integrasi.
export interface UsageTotals { prompt: number; cached: number; completion: number; calls: number; usd: number | null }
export interface UsageSummary {
  days: number; since: string; user_count: number; total: UsageTotals; previous: UsageTotals;
  pricing: { priced: boolean; input_usd_per_million: number | null; cached_input_usd_per_million: number | null; output_usd_per_million: number | null; usd_to_idr: number | null };
  users: (UsageTotals & { id: string; name: string | null; email: string | null })[];
  models: (UsageTotals & { model: string })[];
  bucket: 'hour' | 'day';
  daily: (UsageTotals & { day: string })[];
}
const usageDays = z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]);
export const usageFn = createServerFn({ method: 'GET' }).inputValidator(z.object({ days: usageDays }).strict())
  .handler(async ({ data }): Promise<UsageSummary> => call(`/api/admin/users/kai-usage?days=${data.days}`, SystemCapabilities.READ_USERS));

// Data access log from the MCP audit table, 100 rows per page (cursor = opaque token for the next, older page): who called which data tool and the outcome. Never SQL text or result values.
export type AuditOutcome = 'ok' | 'cancelled' | 'error' | 'auth_failed' | 'login_rejected' | 'access_denied' | 'unsafe_sql' | 'query_limit' | 'no_credentials';
export type AuditDays = 1 | 7 | 30 | 90;
export interface AuditRow {
  ts: string; user: string; name: string | null; email: string | null; request_id: string | null; tool: string | null; ch_user: string | null;
  database: string | null; outcome: AuditOutcome; error_code: string | null; rows: number | null; truncated: boolean | null; duration_ms: number | null;
}
export interface AuditLog {
  days: AuditDays; available: boolean; next_cursor: string | null; total: number; counts: Partial<Record<AuditOutcome, number>>; tools: string[];
  users: { id: string; name: string | null; email: string | null }[]; rows: AuditRow[];
}
export interface AuditFilter { days: AuditDays; user?: string; outcome?: AuditOutcome; tool?: string }
const auditOutcome = z.enum(['ok', 'cancelled', 'error', 'auth_failed', 'login_rejected', 'access_denied', 'unsafe_sql', 'query_limit', 'no_credentials']);
export const auditLogFn = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ days: usageDays, user: id.optional(), outcome: auditOutcome.optional(), tool: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional(), cursor: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).optional() }).strict())
  .handler(async ({ data }): Promise<AuditLog> => {
    const query = new URLSearchParams(Object.entries(data).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    return call(`/api/admin/users/kai-audit?${query}`, SystemCapabilities.READ_USERS);
  });

// Integration settings (OpenMetadata + metadata draft worker). The token is write-only: never returned.
export interface OpenMetadataSettings {
  url: string; service: string; ca_cert: string; catalog_enabled: boolean; databases: string[]; scan_hours: number; max_tables: number; sync_hours: number;
}
export interface IntegrationState {
  source: 'ui' | 'env' | 'none'; settings: OpenMetadataSettings; token_set: boolean; storage_available: boolean;
  updated_at: string | null; updated_by: string | null;
}
const openMetadataForm = z.object({
  url: z.string().max(2048), service: z.string().max(256), token: z.string().max(8192), ca_cert: z.string().max(65536),
  catalog_enabled: z.boolean(), databases: z.array(z.string().max(128)).max(100),
  scan_hours: z.number().int().min(1).max(168), max_tables: z.number().int().min(1).max(1000), sync_hours: z.number().int().min(1).max(168),
}).strict();
export const openMetadataFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<IntegrationState> => call('/api/admin/users/kai-integrations/openmetadata', SystemCapabilities.READ_CONFIGS));
export const saveOpenMetadataFn = createServerFn({ method: 'POST' }).inputValidator(openMetadataForm)
  .handler(async ({ data }): Promise<IntegrationState> => call('/api/admin/users/kai-integrations/openmetadata', SystemCapabilities.MANAGE_CONFIGS, 'PUT', data));
export interface DatabaseSummary { name: string; tables: number; empty_tables: number; empty_columns: number }
export const openMetadataDatabasesFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<{ databases: DatabaseSummary[] }> => call('/api/admin/users/kai-integrations/openmetadata/databases', SystemCapabilities.READ_CONFIGS));
export const testOpenMetadataFn = createServerFn({ method: 'POST' }).inputValidator(openMetadataForm)
  .handler(async ({ data }): Promise<{ ok: boolean; lines: string[]; databases: DatabaseSummary[] }> => call('/api/admin/users/kai-integrations/openmetadata/test', SystemCapabilities.MANAGE_CONFIGS, 'POST', data));

// Other Admin Panel settings sections (stored in PostgreSQL, .env only as fallback). Secrets are write-only.
export type SettingsSectionName = 'batch_model' | 'limits' | 'smtp' | 'pricing';
export interface SectionState {
  source: 'ui' | 'env' | 'none'; settings: Record<string, string | number | boolean>; secret_set?: boolean;
  storage_available: boolean; updated_at: string | null; updated_by: string | null;
}
const sectionName = z.enum(['batch_model', 'limits', 'smtp', 'pricing']);
const sectionForm = z.object({
  name: sectionName,
  values: z.record(z.string().max(64), z.union([z.string().max(8192), z.number().int().min(0).max(1e12), z.boolean()])),
}).strict();
export const settingsSectionFn = createServerFn({ method: 'GET' }).inputValidator(z.object({ name: sectionName }).strict())
  .handler(async ({ data }): Promise<SectionState> => call(`/api/admin/users/kai-integrations/${data.name}`, SystemCapabilities.READ_CONFIGS));
export const saveSettingsSectionFn = createServerFn({ method: 'POST' }).inputValidator(sectionForm)
  .handler(async ({ data }): Promise<SectionState> => call(`/api/admin/users/kai-integrations/${data.name}`, SystemCapabilities.MANAGE_CONFIGS, 'PUT', data.values));
export const testSmtpFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ to: z.string().trim().email().max(254) }).strict())
  .handler(async ({ data }): Promise<{ sent: boolean }> => call('/api/admin/users/kai-integrations/smtp/test', SystemCapabilities.MANAGE_CONFIGS, 'POST', data));

// Semantic layer (metrics and verified queries the CH agent reuses). Drafts come from the agent or this panel;
// only approved ones reach the agent. The MCP validates SQL safety and names; these limits only bound the request.
export type SemanticKind = 'metric' | 'verified_query';
export type SemanticStatus = 'draft' | 'approved' | 'rejected';
export interface SemanticDefinition {
  definition_id: string; kind: SemanticKind; name: string; tables: string[]; status: SemanticStatus; source: 'ai' | 'manual' | 'catalog';
  definition: { description?: string; synonyms?: string[]; expression?: string; metric_type?: string; unit?: string; time_column?: string; dimensions?: string[]; filter?: string; question?: string; sql?: string };
  external_id: string | null; proposed_by: string | null; updated_by: string | null; created_at: string | null; updated_at: string | null;
}
const words = z.array(z.string().max(128)).max(30);
const semanticForm = z.object({
  kind: z.enum(['metric', 'verified_query']), name: z.string().max(64), status: z.enum(['draft', 'approved', 'rejected']),
  description: z.string().max(500), synonyms: words, table: z.string().max(260), expression: z.string().max(1000),
  metric_type: z.string().max(32), unit: z.string().max(40), time_column: z.string().max(128), dimensions: words,
  filter: z.string().max(500), question: z.string().max(500), sql: z.string().max(4000),
}).strict();
export type SemanticForm = z.infer<typeof semanticForm>;
const definitionId = z.string().uuid();
// Tables are paged on the server: page/size/sort travel with the filters; totals cover every match.
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export interface SemanticQuery {
  status?: SemanticStatus; kind?: SemanticKind; source?: 'ai' | 'manual' | 'catalog'; database?: string; table?: string; q?: string;
  sort?: 'name' | 'updated_at' | 'kind' | 'status' | 'table'; dir?: 'asc' | 'desc'; page?: number; size?: PageSize;
}
export interface SemanticPage { definitions: SemanticDefinition[]; total: number; counts: Partial<Record<SemanticStatus, number>>; storage_available: boolean }
const pageSize = z.union([z.literal(10), z.literal(25), z.literal(50), z.literal(100)]);
const ref = z.string().regex(/^[A-Za-z0-9_-]{1,128}(\.[A-Za-z0-9_-]{1,128})?$/);
const semanticFilter = z.object({
  status: z.enum(['draft', 'approved', 'rejected']).optional(), kind: z.enum(['metric', 'verified_query']).optional(),
  source: z.enum(['ai', 'manual', 'catalog']).optional(), database: ref.optional(), table: ref.optional(), q: z.string().max(100).optional(),
}).strict();
const semanticQuery = semanticFilter.extend({
  sort: z.enum(['name', 'updated_at', 'kind', 'status', 'table']).optional(), dir: z.enum(['asc', 'desc']).optional(),
  page: z.number().int().min(1).max(100000).optional(), size: pageSize.optional(),
}).strict();
const search = (data: object) => new URLSearchParams(Object.entries(data).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
export const semanticListFn = createServerFn({ method: 'GET' }).inputValidator(semanticQuery)
  .handler(async ({ data }): Promise<SemanticPage> => call(`/api/admin/users/kai-semantic?${search(data)}`, SystemCapabilities.READ_CONFIGS));
/** Approve/reject in one request: the ids on screen, or every definition matching the current filter. */
export const bulkSemanticFn = createServerFn({ method: 'POST' })
  .inputValidator(z.union([
    z.object({ status: z.enum(['approved', 'rejected', 'draft']), ids: z.array(z.string().uuid()).min(1).max(1000) }).strict(),
    z.object({ status: z.enum(['approved', 'rejected', 'draft']), filter: semanticFilter }).strict(),
  ]))
  .handler(async ({ data }): Promise<{ changed: number }> => call('/api/admin/users/kai-semantic/bulk', SystemCapabilities.MANAGE_CONFIGS, 'POST', data));
export type TableStatus = 'none' | 'draft' | 'partial' | 'approved' | 'rejected';
export interface SemanticTable { name: string; ref: string; comment: string; rows: number | null; metrics: number; queries: number; drafts: number; approved: number; rejected: number; status: TableStatus }
export interface SemanticTableQuery { database: string; status?: TableStatus; q?: string; sort?: 'name' | 'metrics' | 'queries' | 'drafts' | 'status' | 'rows'; dir?: 'asc' | 'desc'; page?: number; size?: PageSize }
export interface SemanticTablePage { database: string; tables: SemanticTable[]; total: number; counts: Record<TableStatus, number> }
export const semanticTablesFn = createServerFn({ method: 'GET' })
  .inputValidator(z.object({
    database: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), status: z.enum(['none', 'draft', 'partial', 'approved', 'rejected']).optional(),
    q: z.string().max(100).optional(), sort: z.enum(['name', 'metrics', 'queries', 'drafts', 'status', 'rows']).optional(),
    dir: z.enum(['asc', 'desc']).optional(), page: z.number().int().min(1).max(100000).optional(), size: pageSize.optional(),
  }).strict())
  .handler(async ({ data }): Promise<SemanticTablePage> => call(`/api/admin/users/kai-semantic/tables?${search(data)}`, SystemCapabilities.MANAGE_CONFIGS));
export const createSemanticFn = createServerFn({ method: 'POST' }).inputValidator(semanticForm)
  .handler(async ({ data }): Promise<SemanticDefinition> => call('/api/admin/users/kai-semantic', SystemCapabilities.MANAGE_CONFIGS, 'POST', data));
export const updateSemanticFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id: definitionId, form: semanticForm }).strict())
  .handler(async ({ data }): Promise<SemanticDefinition> => call(`/api/admin/users/kai-semantic/${data.id}`, SystemCapabilities.MANAGE_CONFIGS, 'PUT', data.form));
export const deleteSemanticFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id: definitionId }).strict())
  .handler(async ({ data }): Promise<SemanticDefinition> => call(`/api/admin/users/kai-semantic/${data.id}`, SystemCapabilities.MANAGE_CONFIGS, 'DELETE', {}));

// AI draft job (local model on the server). Status is readable with read:configs; start/stop need manage:configs.
export type DraftModelStatus = 'ready' | 'no_model' | 'loading' | 'failed' | 'unavailable' | 'not_configured';
export type QueueStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
export interface SemanticQueueEntry {
  database: string; status: QueueStatus; tables_total: number | null; tables_existing: number | null; tables_todo: number; tables_wide: number;
  tables_done: number; drafts_saved: number; drafts_skipped: number; message: string | null;
}
export interface SemanticJob {
  id: string; status: 'running' | 'done' | 'failed' | 'cancelled'; started_by: string; started_by_name: string | null; started_at: string; finished_at: string | null;
  phase: string | null; current: string[]; current_database: string | null; group_started_at: string | null; queue: SemanticQueueEntry[];
  tables_total: number; tables_done: number; drafts_saved: number; drafts_skipped: number; issues: { item: string; reason: string }[];
  seconds_per_table: number | null; eta_seconds: number | null; message: string | null; model: string;
}
export interface DraftQueueSummary { busy: boolean; waiting: number; queued: number | null }
export interface SemanticDraftState { job: SemanticJob | null; model: { status: DraftModelStatus; name: string }; queue?: DraftQueueSummary }
export interface SemanticDatabase { name: string; tables: number; covered: number }
export const semanticDraftsFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<SemanticDraftState> => call('/api/admin/users/kai-semantic/drafts', SystemCapabilities.READ_CONFIGS));
export const startSemanticDraftsFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ databases: z.array(z.string().min(1).max(128)).min(1).max(20) }).strict())
  .handler(async ({ data }): Promise<SemanticDraftState> => call('/api/admin/users/kai-semantic/drafts', SystemCapabilities.MANAGE_CONFIGS, 'POST', data));
export const stopSemanticDraftsFn = createServerFn({ method: 'POST' })
  .handler(async (): Promise<SemanticDraftState> => call('/api/admin/users/kai-semantic/drafts', SystemCapabilities.MANAGE_CONFIGS, 'DELETE', {}));
export const semanticDatabasesFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<{ databases: SemanticDatabase[] }> => call('/api/admin/users/kai-semantic/databases', SystemCapabilities.MANAGE_CONFIGS));

// One queue for the local model: semantic and metadata draft jobs run one at a time; the rest wait in order.
export type LocalJobKind = 'semantic' | 'metadata';
export interface LocalQueueJob { id: string | null; kind: LocalJobKind; label: string; databases: string[]; started_by_name: string | null }
export interface LocalQueueRunning extends LocalQueueJob { started_at: string | null; tables_done: number; tables_total: number; eta_seconds: number | null }
export interface LocalQueueWaiting extends LocalQueueJob { id: string; queued_at: string }
export interface LocalQueueRecent extends LocalQueueJob {
  status: 'done' | 'failed' | 'cancelled'; started_at: string | null; finished_at: string | null; drafts_saved: number; message: string | null;
}
/** Labelling from chat in progress (no owner, task or rows). */
export interface LabellingJob { started_at: string; labelled: number; total: number }
/** Local-model work that does not wait in the queue. */
export interface LocalQueueOutside { catalog: CatalogDrafts; labelling: LabellingJob[] }
export interface LocalQueueState { running: LocalQueueRunning | null; waiting: LocalQueueWaiting[]; recent: LocalQueueRecent[]; outside?: LocalQueueOutside }
export const localQueueFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<LocalQueueState> => call('/api/admin/users/kai-local-queue', SystemCapabilities.READ_CONFIGS));
export const cancelLocalQueueFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ id: z.string().regex(/^[0-9a-f]{32}$/) }).strict())
  .handler(async ({ data }): Promise<LocalQueueState> => call(`/api/admin/users/kai-local-queue/${data.id}`, SystemCapabilities.MANAGE_CONFIGS, 'DELETE', {}));

// Local model manager: curated catalog, checksum-verified downloads (pause/resume), activate, delete.
export interface LocalModel {
  id: string; label: string; size: number; ram_gb: number | null; note: string; source: 'catalog' | 'manual'; installed: boolean;
  partial_bytes: number; active: boolean; router_status: string | null; load_progress: number | null;
}
export interface LocalModelDownload {
  model: string; label: string; status: 'running' | 'paused' | 'done' | 'failed'; phase: string | null; bytes: number; total: number;
  speed: number | null; eta_seconds: number | null; message: string | null;
}
export interface LocalModelState {
  models: LocalModel[]; active: string | null; router: 'ready' | 'unavailable' | 'not_configured'; download: LocalModelDownload | null;
  disk: { free: number; total: number } | null; message: string | null;
}
export const localModelsFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<LocalModelState> => call('/api/admin/users/kai-semantic/models', SystemCapabilities.READ_CONFIGS));
export const localModelActionFn = createServerFn({ method: 'POST' })
  .inputValidator(z.object({ action: z.enum(['download', 'pause', 'activate', 'delete']), model: z.string().max(128).optional() }).strict())
  .handler(async ({ data }): Promise<LocalModelState> => call(`/api/admin/users/kai-semantic/models/${data.action}`, SystemCapabilities.MANAGE_CONFIGS, 'POST', { model: data.model }));

// Metadata kept in K-AI (Admin Panel → Metadata): an admin-defined field template, coverage per table, review, AI drafts
// (local model, same job shape as semantic drafts) and the export the client's catalog ingests.
export type MetadataLevel = 'table' | 'column';
export type MetadataValue = string | boolean;
export interface MetadataField {
  id: string; key: string; label: string; level: MetadataLevel; type: 'text' | 'choice' | 'boolean'; options: string[];
  fill: 'ai' | 'manual'; hint: string; required: boolean; active: boolean;
}
export interface MetadataValues { table?: Record<string, MetadataValue>; columns?: Record<string, Record<string, MetadataValue>> }
export type MetadataStatus = 'none' | 'draft' | 'partial' | 'ready' | 'complete';
export interface MetadataTableRow { name: string; ref: string; comment: string; rows: number | null; columns: number; filled: number; required: number; status: MetadataStatus; updated_at: string | null }
export interface MetadataTablePage { database: string; tables: MetadataTableRow[]; total: number; counts: Record<MetadataStatus, number> }
export interface MetadataTableQuery { database: string; status?: MetadataStatus; q?: string; sort?: 'name' | 'status' | 'filled' | 'columns'; dir?: 'asc' | 'desc'; page?: number; size?: PageSize }
export interface MetadataDetail {
  ref: string; comment: string; catalog_description: string; rows: number | null; columns: { name: string; type: string; comment: string; catalog_description: string }[]; fields: MetadataField[];
  verified: MetadataValues; proposed: MetadataValues; status: MetadataStatus; filled: number; required: number; updated_at: string | null;
}
/** covered = tables with a draft waiting for review (the draft job skips them); described = tables with a description. */
export interface MetadataDatabase extends SemanticDatabase { described: number; ready: number }
type ExportField = Pick<MetadataField, 'key' | 'label' | 'type' | 'options'>;
/** Table and column metadata as separate lists, like catalogs that keep them as different entities. */
export interface MetadataExport {
  fields: { table: ExportField[]; column: ExportField[] };
  tables: { database: string; table: string; fields: Record<string, MetadataValue> }[];
  columns: { database: string; table: string; column: string; fields: Record<string, MetadataValue> }[];
}
const metadataValue = z.union([z.string().max(1000), z.boolean(), z.null()]);
const metadataValues = z.object({
  table: z.record(z.string().max(40), metadataValue).optional(),
  columns: z.record(z.string().max(256), z.record(z.string().max(40), metadataValue)).optional(),
}).strict();
const metadataField = z.object({
  id: z.string().max(40), key: z.string().max(64), label: z.string().max(80), level: z.enum(['table', 'column']),
  type: z.enum(['text', 'choice', 'boolean']), options: z.array(z.string().max(80)).max(30), fill: z.enum(['ai', 'manual']),
  hint: z.string().max(300), required: z.boolean(), active: z.boolean(),
}).strict();
export const metadataFieldsFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<{ settings: { fields: MetadataField[] }; updated_at: string | null; storage_available: boolean }> =>
    call('/api/admin/users/kai-integrations/metadata_fields', SystemCapabilities.READ_CONFIGS));
export const saveMetadataFieldsFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ fields: z.array(metadataField).min(1).max(30) }).strict())
  .handler(async ({ data }): Promise<{ settings: { fields: MetadataField[] } }> =>
    call('/api/admin/users/kai-integrations/metadata_fields', SystemCapabilities.MANAGE_CONFIGS, 'PUT', data));
export const metadataDatabasesFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<{ databases: MetadataDatabase[] }> => call('/api/admin/users/kai-metadata/databases', SystemCapabilities.READ_CONFIGS));
export const metadataTablesFn = createServerFn({ method: 'GET' })
  .inputValidator(z.object({
    database: z.string().min(1).max(128), status: z.enum(['none', 'draft', 'partial', 'ready', 'complete']).optional(), q: z.string().max(100).optional(),
    sort: z.enum(['name', 'status', 'filled', 'columns']).optional(), dir: z.enum(['asc', 'desc']).optional(), page: z.number().int().min(1).max(100000).optional(), size: pageSize.optional(),
  }).strict())
  .handler(async ({ data }): Promise<MetadataTablePage> => call(`/api/admin/users/kai-metadata/tables?${search(data)}`, SystemCapabilities.READ_CONFIGS));
export const metadataTableFn = createServerFn({ method: 'GET' }).inputValidator(z.object({ ref }).strict())
  .handler(async ({ data }): Promise<MetadataDetail> => call(`/api/admin/users/kai-metadata/table?${search(data)}`, SystemCapabilities.READ_CONFIGS));
export const reviewMetadataFn = createServerFn({ method: 'POST' })
  .inputValidator(z.object({ ref, action: z.enum(['approve', 'reject']), values: metadataValues.optional() }).strict())
  .handler(async ({ data }): Promise<MetadataDetail> => call('/api/admin/users/kai-metadata/table', SystemCapabilities.MANAGE_CONFIGS, 'PUT', data));
export const metadataDraftsFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<SemanticDraftState> => call('/api/admin/users/kai-metadata/drafts', SystemCapabilities.READ_CONFIGS));
export const startMetadataDraftsFn = createServerFn({ method: 'POST' }).inputValidator(z.object({ databases: z.array(z.string().min(1).max(128)).min(1).max(20) }).strict())
  .handler(async ({ data }): Promise<SemanticDraftState> => call('/api/admin/users/kai-metadata/drafts', SystemCapabilities.MANAGE_CONFIGS, 'POST', data));
export const stopMetadataDraftsFn = createServerFn({ method: 'POST' })
  .handler(async (): Promise<SemanticDraftState> => call('/api/admin/users/kai-metadata/drafts', SystemCapabilities.MANAGE_CONFIGS, 'DELETE', {}));
export const metadataExportFn = createServerFn({ method: 'GET' }).inputValidator(z.object({ database: z.string().max(128).optional() }).strict())
  .handler(async ({ data }): Promise<MetadataExport> => call(`/api/admin/users/kai-metadata/export?${search(data)}`, SystemCapabilities.READ_CONFIGS));
/** What a local-model draft job panel calls; semantic and metadata jobs share the same job shape. */
export interface DraftApi {
  key: string; databasesKey: string; invalidate: string; intro: string; skipNote: string; covered: string; reviewLabel: string;
  state: () => Promise<SemanticDraftState>; start: (databases: string[]) => Promise<SemanticDraftState>; stop: () => Promise<SemanticDraftState>;
  databases: () => Promise<{ databases: SemanticDatabase[] }>;
}

// Findings the AI reports to the data team (schema drift, likely PII without a tag, no description), and catalog sync.
export type FindingKind = 'column_not_in_catalog' | 'column_gone' | 'table_not_in_catalog' | 'table_gone' | 'comment_not_in_catalog' | 'pii_untagged' | 'no_description';
export type MatchPart = 'described' | 'undescribed' | 'missing' | 'gone';
/** ClickHouse vs the catalog for one database; null when no catalog is connected. */
export interface CatalogMatch { tables: Record<MatchPart, number>; columns: Record<MatchPart, number> }
/** Last scan of the OpenMetadata draft worker (counts only). */
export interface CatalogScan { at: string; next_at: string; ok: boolean; error: string | null; drafted: number; suggestions: number; failed: number }
/** A worker scan in progress: tables sent to the model so far, out of at most `limit`. */
export interface CatalogScanRunning { started_at: string; updated_at: string; limit: number; tables_done: number }
export interface CatalogDrafts { configured: boolean; enabled: boolean; scan_hours: number; last: CatalogScan | null; running: CatalogScanRunning | null; sent_tables: number | null }
export interface CatalogStatus { configured: boolean; ok: boolean | null; synced_at: string | null; tables: number; error: string | null; every_hours: number; drafts?: CatalogDrafts }
export interface Finding { kind: FindingKind; table: string; ref: string; column: string | null; detail: string }
export interface FindingsSummary { databases: number; total: number; counts: Record<FindingKind, number>; checked_at: string | null }
export interface FindingsPage { database: string; findings: Finding[]; total: number; checked_at: string; counts: Record<FindingKind, number>; match: CatalogMatch | null; catalog: CatalogStatus }
const findingKind = z.enum(['column_not_in_catalog', 'column_gone', 'table_not_in_catalog', 'table_gone', 'comment_not_in_catalog', 'pii_untagged', 'no_description']);
export const metadataFindingsFn = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ database: z.string().min(1).max(128), kind: findingKind.optional(), page: z.number().int().min(1).max(100000).optional(), size: pageSize.optional() }).strict())
  .handler(async ({ data }): Promise<FindingsPage> => call(`/api/admin/users/kai-metadata/findings?${search(data)}`, SystemCapabilities.READ_CONFIGS));
export const checkMetadataFindingsFn = createServerFn({ method: 'POST' })
  .handler(async (): Promise<FindingsSummary> => call('/api/admin/users/kai-metadata/findings', SystemCapabilities.READ_CONFIGS, 'POST', {}));
export const metadataFindingsSummaryFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<FindingsSummary> => call('/api/admin/users/kai-metadata/findings/summary', SystemCapabilities.READ_CONFIGS));
export const catalogStatusFn = createServerFn({ method: 'GET' })
  .handler(async (): Promise<CatalogStatus> => call('/api/admin/users/kai-metadata/catalog', SystemCapabilities.READ_CONFIGS));
export const syncCatalogFn = createServerFn({ method: 'POST' })
  .handler(async (): Promise<CatalogStatus> => call('/api/admin/users/kai-metadata/catalog', SystemCapabilities.MANAGE_CONFIGS, 'POST', {}));
