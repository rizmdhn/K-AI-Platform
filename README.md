# kAI

Platform chat AI internal berbasis [LibreChat](https://github.com/LibreChat-AI/LibreChat) v0.8.8, dengan akses data ClickHouse per pengguna melalui gateway MCP read-only dan pencarian dokumen pribadi memakai embedding lokal.

## Fitur

- **Dua agent terkelola:** K-AI Asisten (chat umum dan dokumen pribadi) dan K-AI Analis Data (query ClickHouse). Pengguna tidak memilih model atau membuat agent.
- **Akses warehouse per pengguna:** setiap pengguna memakai akun ClickHouse-nya sendiri. Password disimpan terenkripsi (AES-256-GCM) dan dipilih di server, tidak pernah dari input model.
- **Read-only:** `readonly=1` di setiap query, validasi SQL (write, DDL, dan multi-statement ditolak), serta batas waktu, memori, dan hasil.
- **Model chat:** Gemini di Vertex AI lewat `vertex-proxy`.
- **Satu model AI lokal** (llama.cpp, CPU, tanpa internet) untuk semua tugas non-chat: draf semantic layer, draf metadata, dan pelabelan baris massal. Model diunduh dan diaktifkan di Admin Panel → Integrasi → Model AI lokal.
- **Modul Metadata:** templat field dinamis (tingkat tabel dan kolom), draf AI → tinjau → ekspor JSON/CSV ke katalog, temuan (kolom belum tercatat, kemungkinan PII), dan sinkron katalog harian atau manual. Katalog klien adalah sumber kebenaran; K-AI hanya merekomendasikan.
- **Katalog metadata:** pencarian tabel membaca deskripsi dan tag dari salinan katalog (saat ini adapter OpenMetadata; adapter katalog in-house menyusul), sesuai grant pengguna.
- **Fungsi AI atas data:** ringkasan, sentimen, klasifikasi, pencarian baris berdasarkan makna, draf `COMMENT` tabel untuk DBA, dan klasifikasi massal opsional.
- **Dokumen pribadi:** RAG lokal (pgvector dan bge-m3 di CPU). Dokumen hanya bisa diakses pemiliknya.
- **Admin Panel:** kelola pengguna, aktivasi akun, kredensial ClickHouse, akses agent, semantic layer, Metadata, integrasi, dan panel *Perlu perhatian*.
- **Operasional:** audit log harian, metrik privat, backup/restore, dan pencarian riwayat chat.

## Arsitektur

| Layanan | Peran |
|---|---|
| `api` | LibreChat (UI dan API), dengan modul platform di `services/platform-api` |
| `admin-panel` | Admin Panel (source di `services/admin-panel/panel`, turunan dari upstream) |
| `clickhouse-mcp` | Gateway MCP read-only ke ClickHouse (`services/clickhouse-mcp`) |
| `vertex-proxy` | Proksi ke model chat Gemini di Vertex AI |
| `local-llm` | Model AI lokal llama.cpp untuk semua tugas non-chat, tanpa internet (profile `local-llm`) |
| `metadata-worker` | Opsional: draf deskripsi ke OpenMetadata memakai `local-llm`, mati secara default (`services/metadata-worker`) |
| `kai-metadata` | PostgreSQL untuk binding kredensial dan metadata |
| `mongodb`, `meilisearch` | Data aplikasi dan pencarian chat |
| `rag_api`, `vectordb`, `embeddings` | RAG dokumen dengan embedding lokal (profile `documents`) |
| `rustfs` | Penyimpanan objek untuk file dokumen |
| `reverse-proxy` | Caddy: HTTPS di port 443 (chat) dan 8443 (Admin Panel), aktif bila `KAI_DOMAIN` diisi |

`api` (`127.0.0.1:3080`) dan `admin-panel` (`127.0.0.1:3081`) hanya terbuka di localhost; akses dari luar lewat `reverse-proxy` (443/8443). Layanan lain berada di jaringan internal Docker.

## Prasyarat

- Docker dengan Compose **2.24.4+**
- Python **3.10+** dan Make. Cek `python3 --version` di host: `python3` bawaan beberapa distro (mis. RHEL) lebih lama
- Node.js **22+** (hanya untuk tes)

## Mulai cepat

Instalasi pertama di satu VM. Jalankan sebagai user biasa (tanpa `sudo`), dari folder ini.

```sh
cp -n .env.example .env
# Isi .env: KAI_MCP_ENABLED=true, CLICKHOUSE_HOST, KAI_VERTEX_*, KAI_DOMAIN (untuk HTTPS).
# Biarkan KAI_LOCAL_METADATA_ENABLED=false: warehouse-local-setup yang mengubahnya ke true.
make setup                  # membuat secret yang masih kosong, .env mode 0600
make preflight              # cek prasyarat dan konfigurasi
make warehouse-local-setup  # buat secret + PostgreSQL kai-metadata + semua migrasi, lalu jalankan MCP
make admin-up               # build dan jalankan api + admin panel
make documents-up           # RAG dokumen: embeddings bge-m3, pgvector, rag_api
make llm-up                 # server model AI lokal (tidak mengunduh apa pun)
make admin-create           # buat akun administrator pertama
make agents-setup           # siapkan kedua agent terkelola
make ps                     # semua container harus healthy
```

Lalu di Admin Panel:
1. **Integrasi → Model AI lokal:** unduh lalu aktifkan satu model (rekomendasi Qwen2.5-Coder 7B).
2. **Users:** buat pengguna dan binding akun ClickHouse masing-masing.
3. **Metadata:** atur templat field, lalu buat draf.

- Dengan `KAI_DOMAIN`: chat di `https://<domain>`, Admin Panel di `https://<domain>:8443`.
- Tanpa `KAI_DOMAIN` (lokal): chat http://localhost:3080, Admin Panel http://localhost:3081.

**Upgrade** instalasi yang sudah berjalan: `git pull`, `make migrate` (backup otomatis, lalu hanya migrasi yang belum tercatat), `make mcp-up`, `make admin-up`.

## Konfigurasi

Seluruh konfigurasi ada di satu file, `.env`. Lihat `.env.example` untuk daftar lengkap beserta penjelasannya.

| Variabel | Fungsi |
|---|---|
| `KAI_VERTEX_API_KEY`, `KAI_VERTEX_PROJECT_ID`, `KAI_VERTEX_KEY_FILE`, `KAI_VERTEX_LOCATION` | Model chat Gemini di Vertex AI |
| `KAI_GENERAL_AGENT_MODEL`, `KAI_CH_AGENT_MODEL` | Model awal kedua agent. Daftar model di Admin Panel bisa meng-override-nya |
| `KAI_MCP_ENABLED`, `CLICKHOUSE_HOST`, `CLICKHOUSE_PORT` | Target ClickHouse (wajib HTTPS) |
| `CLICKHOUSE_CA_CERT` | CA privat ClickHouse (opsional) |
| `KAI_LOCAL_METADATA_ENABLED` | PostgreSQL `kai-metadata` lokal (binding, semantic, metadata). Jangan diisi manual: `make warehouse-local-setup` mengubahnya ke `true` bersama password dan DSN. Wajib `true` untuk `make migrate` |
| `KAI_DOMAIN` | Hostname untuk HTTPS lewat Caddy (443 dan 8443). Kosong = hanya localhost |
| `KAI_LOCAL_MODELS_PATH`, `KAI_LOCAL_LLM_THREADS`, `KAI_LOCAL_LLM_CONTEXT` | Folder model, thread CPU, dan konteks model AI lokal |
| `KAI_EMBEDDINGS_HF_REPO`, `KAI_EMBEDDINGS_HF_FILE` | Model embedding (default bge-m3). Tetapkan sekali: menggantinya berarti semua dokumen harus di-embed ulang |
| `KAI_OPENMETADATA_URL`, `_TOKEN`, `_SERVICE` | Koneksi ke OpenMetadata (opsional). Cek dengan `make openmetadata-check` |
| `KAI_CATALOG_ENABLED` | Worker draf metadata ke OpenMetadata (memakai model lokal). Default `false` |
| `KAI_BATCH_ENABLED` | Pelabelan baris massal dengan model lokal. Default `false` |
| `SEARCH` | Pencarian riwayat chat. Default `true` |
| `KAI_LOG_RETENTION_DAYS` | Retensi audit log. Default 90 hari |

Secret (`CREDS_KEY`, `JWT_*`, token MCP) dibuat oleh `make setup`. Simpan salinan `.env` dan keyring binding di tempat aman. Tanpa keduanya, kredensial tersimpan tidak bisa dibuka setelah restore.

## Perintah

| Perintah | Fungsi |
|---|---|
| `make setup` | Buat secret yang masih kosong di `.env` (tidak pernah mengganti yang sudah ada) |
| `make preflight` | Cek prasyarat host dan konfigurasi |
| `make warehouse-local-setup` | Instalasi pertama `kai-metadata` (semua migrasi), lalu `make mcp-up` |
| `make migrate` | Upgrade: backup lalu jalankan migrasi yang belum tercatat |
| `make mcp-up` | Jalankan `clickhouse-mcp`, `metadata-worker`, `vertex-proxy`, `api` |
| `make admin-up` | Jalankan `api` dan Admin Panel |
| `make documents-up` | Jalankan RAG dokumen (`embeddings`, `vectordb`, `rag_api`) dan arahkan `api` ke sana |
| `make embeddings-up` | Hanya server embedding bge-m3 (unduh model saat start pertama) |
| `make llm-up` | Server model AI lokal; model diunduh dari Admin Panel |
| `make admin-create` | Buat akun administrator pertama (password diketik, tidak masuk shell history) |
| `make agents-setup` | Siapkan atau perbarui kedua agent terkelola |
| `make up` / `make down` | Jalankan / hentikan stack (volume tetap ada) |
| `make ps`, `make logs` | Status dan log container |
| `make check` | Validasi konfigurasi Compose tanpa mencetak secret |
| `make agents-check` | Tampilkan provider, model, dan tool kedua agent |
| `make backup` | Backup Mongo, PostgreSQL, uploads, dokumen, dan audit log |
| `make openmetadata-check` | Cek koneksi OpenMetadata tanpa mengirim apa pun |
| `make metrics-up`, `make metrics` | Aktifkan dan baca metrik privat MCP |

## Tes

```sh
make test                     # tes Python dan Node
make mcp-test                 # tes gateway MCP di dalam image, tanpa jaringan
make browser-warehouse-test   # siklus kredensial di browser, ClickHouse lokal TLS
make evals                    # validasi set evaluasi sintetis
```

Tes tidak memanggil provider model maupun ClickHouse eksternal. Tes browser memerlukan Playwright (`NODE_PATH`, `PLAYWRIGHT_BROWSERS_PATH`). Script load test ada di `tests/load/`.

## Struktur

```
deploy/      Compose, librechat.yaml, branding, proxy TLS, Ansible
services/    platform-api, admin-panel, clickhouse-mcp, metadata-worker
db/          migrasi dan grant PostgreSQL
scripts/     setup, preflight, backup, rilis
tests/       tes unit, smoke, browser, dan load
evals/       set evaluasi sintetis
```

## Upstream dan lisensi

- `deploy/upstream/docker-compose.yml` adalah salinan Compose LibreChat v0.8.8 tanpa perubahan. Perubahan kAI ada di `deploy/docker-compose.override.yml`. Commit dan checksum sumbernya tercatat di `deploy/upstream/lock.json`.
- Image upstream dikunci dengan digest.
- LibreChat berlisensi MIT (`deploy/upstream/LICENSE`). Admin Panel adalah turunan dari [librechat-admin-panel](https://github.com/ClickHouse/librechat-admin-panel) (AGPL-3.0). Source lengkap beserta perubahan kAI ada di `services/admin-panel/panel`; commit asal dan cara update di `services/admin-panel/UPSTREAM.md`. Logo panel disalin di `panel/public` dan `panel/src/assets`; perbarui juga di sana bila branding di `deploy/branding` berubah.
