"""OpenMetadata: the client's data catalog and the source of truth for table/column metadata (FR-08/FR-11).

The DBA curates and approves metadata in OpenMetadata's own UI. kAI only
  - reads descriptions and tags for table search (MCP), and
  - sends AI drafts as OpenMetadata *suggestions* for empty descriptions (metadata worker).
Stdlib only, no proxy from the environment, no redirects (the bot token is never forwarded). Errors are fixed
codes; the token is never printed. Check the connection with: make openmetadata-check (runs `python -m openmetadata`).
"""

import asyncio
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

TIMEOUT = 15
PAGE = 100
MAX_TABLES = 5000  # ponytail: one service listing per refresh; page by schema if a catalog outgrows this
SYNC_HOURS = 24  # default; Admin Panel → Integrasi (KAI_CATALOG_SYNC_HOURS), plus "Sinkron sekarang"
SUGGESTIONS_SINCE = (1, 3)  # the suggestions API appeared in OpenMetadata 1.3


class OpenMetadataError(Exception):
    """Fixed diagnostics only (HTTP status or error type); never the response body or the token."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class OpenMetadata:
    def __init__(self, url, token, ca_cert=None):
        parts = urllib.parse.urlsplit(url or "")
        if parts.scheme not in ("https", "http") or not parts.hostname or parts.username or parts.query or parts.fragment:
            raise ValueError("KAI_OPENMETADATA_URL must be the OpenMetadata base URL, e.g. https://openmetadata.example.com")
        if not token:
            raise ValueError("KAI_OPENMETADATA_TOKEN is empty.")
        self.base = url.rstrip("/").removesuffix("/api")
        self.insecure = parts.scheme == "http"
        # ca_cert: PEM text (saved in the Admin Panel) or a file path inside the container (.env).
        pem = bool(ca_cert) and "-----BEGIN" in ca_cert
        context = ssl.create_default_context(cadata=ca_cert if pem else None, cafile=None if pem else ca_cert or None)
        self._open = urllib.request.build_opener(
            _NoRedirect, urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=context)).open
        self._token = token

    def _call(self, method, path, params=None, body=None):
        url = f"{self.base}/api/v1{path}" + (f"?{urllib.parse.urlencode(params)}" if params else "")
        headers = {"Authorization": f"Bearer {self._token}", "Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(url, method=method, headers=headers,
                                         data=None if body is None else json.dumps(body).encode())
        try:
            with self._open(request, timeout=TIMEOUT) as response:
                return json.loads(response.read() or b"null")
        except urllib.error.HTTPError as error:
            raise OpenMetadataError(f"HTTP {error.code}") from None
        except (urllib.error.URLError, OSError, ValueError) as error:
            raise OpenMetadataError(type(error).__name__) from None

    def version(self):
        return str((self._call("GET", "/system/version") or {}).get("version", ""))

    def tables(self, service):
        after, count = None, 0
        while True:
            params = {"service": service, "fields": "columns,tags", "limit": PAGE}
            if after:
                params["after"] = after
            page = self._call("GET", "/tables", params) or {}
            for table in page.get("data", []):
                yield table
                count += 1
                if count >= MAX_TABLES:
                    return
            after = (page.get("paging") or {}).get("after")
            if not after:
                return

    def suggest(self, entity_link, description):
        self._call("POST", "/suggestions", body={"type": "SuggestDescription", "entityLink": entity_link,
                                                  "description": description})


def from_env(env=os.environ):
    """Configured client and service name, or None when OpenMetadata is not configured."""
    if not env.get("KAI_OPENMETADATA_URL", "").strip():
        return None
    service = env.get("KAI_OPENMETADATA_SERVICE", "").strip()
    if not service:
        raise ValueError("KAI_OPENMETADATA_SERVICE (the ClickHouse service name in OpenMetadata) is empty.")
    client = OpenMetadata(env["KAI_OPENMETADATA_URL"].strip(), env.get("KAI_OPENMETADATA_TOKEN", "").strip(),
                          env.get("KAI_OPENMETADATA_CA_CERT", "").strip() or None)
    return client, service


def key(table):
    """(ClickHouse database, table): OpenMetadata maps a ClickHouse database to a database schema."""
    return (table.get("databaseSchema") or {}).get("name"), table.get("name")


def _quote(name):
    return f'"{name}"' if "." in name else name


def entity_link(fqn, column=None):
    return f"<#E::table::{fqn}" + (f"::columns::{_quote(column)}" if column else "") + ">"


def supports_suggestions(version):
    try:
        return tuple(int(p) for p in version.split(".")[:2]) >= SUGGESTIONS_SINCE
    except ValueError:
        return False


def _tags(item):
    return sorted({t["tagFQN"] for t in item.get("tags") or [] if isinstance(t.get("tagFQN"), str)})


def view(table):
    """Catalog snapshot of one table: description, column descriptions, tag/glossary names, and (for findings
    only, never shown to the agent) every column name and per-column tags."""
    named = [c for c in table.get("columns") or [] if isinstance(c.get("name"), str)]
    columns = {c["name"]: c["description"].strip() for c in named
               if isinstance(c.get("description"), str) and c["description"].strip()}
    description = table.get("description") if isinstance(table.get("description"), str) else ""
    result = {k: v for k, v in (("description", description.strip()), ("columns", columns), ("tags", _tags(table))) if v}
    result["column_names"] = [c["name"] for c in named]
    result["column_tags"] = {c["name"]: tags for c in named if (tags := _tags(c))}
    return result


# The catalog is read in one pass and kept in memory: searches never call the catalog. Refreshed every
# KAI_CATALOG_SYNC_HOURS (default daily) on first use after that, or at once with "Sinkron sekarang".
# ponytail: memory only, so a restart re-reads the catalog on first use; persist the snapshot if that is too slow.
_cache = {"at": None, "data": {}, "synced_at": None, "ok": None, "tables": 0, "error": None}
_lock = asyncio.Lock()


def reset_cache():
    """Called after the Admin Panel saves new settings, so the next search re-reads the catalog."""
    _cache.update(at=None, data={}, synced_at=None, ok=None, tables=0, error=None)


def _settings():
    import integration_settings  # lazy: it imports this module

    return integration_settings.current()


def _hours(settings=None):
    try:
        return max(1, min(168, int((settings or _settings()).get("KAI_CATALOG_SYNC_HOURS") or SYNC_HOURS)))
    except ValueError:
        return SYNC_HOURS


async def sync_now():
    """Read the whole catalog now; on failure the last good copy is kept. Returns status()."""
    async with _lock:
        try:
            import integration_settings

            configured = from_env(await asyncio.to_thread(integration_settings.effective))
        except Exception:
            configured = None
        if not configured:
            _cache.update(at=time.monotonic(), data={}, ok=None, tables=0, error=None)
            return status()
        client, service = configured
        try:
            data = await asyncio.to_thread(lambda: {key(t): view(t) for t in client.tables(service)})
            _cache.update(data=data, ok=True, tables=len(data), error=None,
                          synced_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        except Exception as error:
            _cache.update(ok=False, error=str(error) if isinstance(error, OpenMetadataError) else type(error).__name__)
        _cache["at"] = time.monotonic()
        return status()


def status():
    """Catalog sync state for the panel (no metadata values). Configured follows the saved settings, so right
    after saving the panel offers "Sinkronkan sekarang" instead of reporting the catalog as not connected."""
    settings = _settings()
    configured = _cache["ok"] is not None or bool(settings.get("KAI_OPENMETADATA_URL", "").strip())
    return {"configured": configured, "ok": _cache["ok"], "synced_at": _cache["synced_at"],
            "tables": _cache["tables"], "error": _cache["error"], "every_hours": _hours(settings)}


async def snapshot():
    """{(database, table): view} from the catalog, refreshed when older than the sync interval; {} when not configured."""
    if _cache["at"] is None or time.monotonic() - _cache["at"] >= _hours() * 3600:
        await sync_now()
    return _cache["data"]


async def approved_metadata():
    """What the agent's table search may show from the catalog (the source of truth): description, column
    descriptions, tags. Settings come from the Admin Panel when saved there, otherwise .env. On an outage the
    last good copy is kept, so search degrades to ClickHouse comments only, never fails."""
    return {k: shown for k, v in (await snapshot()).items()
            if (shown := {f: v[f] for f in ("description", "columns", "tags") if v.get(f)})}


def database_summary(tables):
    """[{name, tables, empty_tables, empty_columns}] per ClickHouse database, for the Admin Panel's database picker."""
    result = {}
    for table in tables:
        name = key(table)[0]
        if not name:
            continue
        row = result.setdefault(name, {"name": name, "tables": 0, "empty_tables": 0, "empty_columns": 0})
        row["tables"] += 1
        row["empty_tables"] += not (table.get("description") or "").strip()
        row["empty_columns"] += sum(1 for c in table.get("columns") or [] if not (c.get("description") or "").strip())
    return sorted(result.values(), key=lambda row: row["name"])


def check(env=os.environ, out=print, found=None):
    """Connection check for operators: version, suggestions support, table counts. Never prints the token.

    found: optional list that receives the tables seen (the Admin Panel builds its database list from it)."""
    try:
        configured = from_env(env)
        if not configured:
            out("OpenMetadata not configured (KAI_OPENMETADATA_URL is empty).")
            return 1
        client, service = configured
        if client.insecure:
            out("WARNING: http:// sends the bot token unencrypted; use https:// outside a private network.")
        version = client.version()
        out(f"Connected: OpenMetadata {version or 'unknown version'}")
        out("Suggestions API: " + ("available" if supports_suggestions(version) else
            "NOT available (needs 1.3+); the worker cannot send drafts, search still reads descriptions"))
        tables = list(client.tables(service))
        if found is not None:
            found.extend(tables)
    except (ValueError, OpenMetadataError) as error:
        out(f"OpenMetadata check FAILED: {error}")
        return 1
    if not tables:
        out(f"Service '{service}': no tables visible to this token (wrong service name or missing permission).")
        return 1
    databases = sorted({key(t)[0] for t in tables if key(t)[0]})
    empty = sum(1 for t in tables if not (t.get("description") or "").strip())
    columns = [c for t in tables for c in t.get("columns") or []]
    missing = sum(1 for c in columns if not (c.get("description") or "").strip())
    out(f"Service '{service}': {len(tables)} table(s) in {len(databases)} database(s); "
        f"{empty} table(s) and {missing} of {len(columns)} column(s) without a description.")
    wanted = {d.strip() for d in env.get("KAI_CATALOG_DATABASES", "").split(",") if d.strip()}
    if wanted - set(databases):
        out("KAI_CATALOG_DATABASES lists database(s) not in this service: " + ", ".join(sorted(wanted - set(databases))))
    out("Write permission for suggestions is only proven by the first worker run (this check sends nothing).")
    return 0


if __name__ == "__main__":
    sys.exit(check())
