import unittest
from unittest import mock

import metadata_catalog as mc


def table(name, columns, in_catalog=True, description="", catalog_columns=None, described=(), comment=""):
    return {"name": name, "ref": f"crm.{name}", "comment": comment, "in_catalog": in_catalog,
            "catalog_description": description, "catalog_columns": list(catalog_columns or []), "catalog_column_tags": {},
            "columns": [{"name": c, "type": "String", "comment": "Ada komentar" if c == "kota" else "",
                         "catalog_description": "Deskripsi" if c in described else ""} for c in columns]}


TABLES = [
    table("pelanggan", ["id", "email", "kota"], description="Master pelanggan",
          catalog_columns=["id", "kota", "kode_pos"], described=["id"]),
    table("pengiriman", ["id", "kurir"], in_catalog=False),
    table("produk", ["id"], catalog_columns=["id"], comment="Daftar produk"),
]
CATALOG = {("crm", "pelanggan"): {"column_names": ["id", "kota", "kode_pos"]}, ("crm", "produk"): {"column_names": ["id"]},
           ("crm", "arsip_lama"): {"column_names": ["a", "b"]}, ("lain", "x"): {"column_names": ["y"]}}


class CatalogMatchTests(unittest.TestCase):
    def test_tables_and_columns_split_into_four_parts(self):
        views = mc.catalog_tables(CATALOG, "crm")
        self.assertEqual(set(views), {"pelanggan", "produk", "arsip_lama"})
        self.assertEqual(mc.catalog_match(TABLES, views), {
            "tables": {"described": 1, "undescribed": 1, "missing": 1, "gone": 1},
            "columns": {"described": 1, "undescribed": 2, "missing": 3, "gone": 3}})

    def test_gone_tables_are_skipped_when_the_clickhouse_read_was_capped(self):
        views = mc.catalog_tables(CATALOG, "crm")
        self.assertEqual(set(mc.gone_tables(TABLES, views)), {"arsip_lama"})
        with mock.patch.object(mc.drafts, "MAX_TABLES", 3):
            self.assertEqual(mc.gone_tables(TABLES, views), {})

    def test_findings_report_gone_tables_and_comments_missing_from_the_catalog(self):
        found = mc.findings(TABLES, {}, [], True, mc.catalog_tables(CATALOG, "crm"), "crm")
        by_kind = {}
        for kind, t, column, _ in found:
            by_kind.setdefault(kind, []).append((t["name"], column))
        self.assertEqual(by_kind["table_gone"], [("arsip_lama", None)])
        self.assertEqual(by_kind["comment_not_in_catalog"], [("pelanggan", "kota"), ("produk", None)])
        self.assertEqual(by_kind["column_gone"], [("pelanggan", "kode_pos")])
        self.assertNotIn("table_gone", {k for k, *_ in mc.findings(TABLES, {}, [], False, {}, "crm")})


class DraftStatusTests(unittest.TestCase):
    def test_draft_worker_status_reads_settings_last_scan_and_sent_count(self):
        env = {"KAI_CATALOG_ENABLED": "true", "KAI_CATALOG_SCAN_HOURS": "6"}
        self.assertEqual(mc.draft_status(env), {"configured": False, "enabled": True, "scan_hours": 6, "last": None,
                                                "running": None, "sent_tables": None})
        last = {"at": "2026-12-08T03:00:00Z", "ok": True, "suggestions": 5}
        running = {"started_at": "2026-12-08T04:00:00Z", "limit": 50, "tables_done": 3}
        connection = mock.MagicMock()
        connection.__enter__.return_value.execute.return_value.fetchone.return_value = (140,)
        with mock.patch.object(mc.integration_settings, "current", return_value=env), \
             mock.patch.object(mc.integration_settings, "read_row", return_value=({"last": last, "running": running}, None, None, None, None)), \
             mock.patch.object(mc.integration_settings, "_connect", return_value=connection):
            status = mc.draft_status({"KAI_CATALOG_DSN": "host=/run/x"})
        self.assertEqual((status["last"], status["running"], status["sent_tables"]), (last, running, 140))
        with mock.patch.object(mc.integration_settings, "current", return_value={}), \
             mock.patch.object(mc.integration_settings, "read_row", side_effect=OSError):
            self.assertEqual(mc.draft_status({"KAI_CATALOG_DSN": "host=/run/x"})["last"], None)


if __name__ == "__main__":
    unittest.main()
