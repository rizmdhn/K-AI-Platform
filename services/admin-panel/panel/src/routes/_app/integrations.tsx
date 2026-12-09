import { Link, createFileRoute } from '@tanstack/react-router';
import { AccessDenied, PermissionsUnavailable } from '@/components/shared';
import { IntegrationsPanel } from '@/components/users/IntegrationsPanel';
import { LocalModels } from '@/components/semantic/LocalModels';
import { SettingsSection } from '@/components/users/SettingsSection';
import { SmtpTest } from '@/components/users/SmtpTest';
import { SystemCapabilities } from '@/constants';
import { useCapabilities } from '@/hooks';
export const Route = createFileRoute('/_app/integrations')({ component: IntegrationsRoute });
function IntegrationsRoute() {
  const { hasCapability, isLoading, isError } = useCapabilities();
  if (isLoading) return null;
  if (isError) return <PermissionsUnavailable />;
  if (!hasCapability(SystemCapabilities.READ_CONFIGS)) return <AccessDenied />;
  return <div className="flex flex-col gap-4 p-4 md:p-6">
    <h1 className="text-xl font-medium">Integrasi</h1>
    <IntegrationsPanel />
    <LocalModels canManage={hasCapability(SystemCapabilities.MANAGE_CONFIGS)} />
    <p className="text-sm text-(--cui-color-text-muted)">Pekerjaan yang sedang dan akan berjalan di model lokal ada di menu <Link to="/queue" className="font-medium text-(--cui-color-text-link) underline">Antrean model</Link>.</p>
    <SettingsSection name="batch_model" title="Pelabelan baris massal"
      description={<div className="flex flex-col gap-2">
        <p>Pengguna dapat meminta asisten mengelompokkan ribuan baris dari ClickHouse, misalnya &ldquo;kelompokkan keluhan pelanggan bulan ini berdasarkan sentimen&rdquo;. Hasilnya dapat diunduh sebagai CSV.</p>
        <p>Pelabelan dikerjakan oleh <b>model AI lokal</b> yang aktif di atas, sehingga teks baris tidak dikirim keluar server. Karena model berjalan di CPU, ribuan baris dapat memerlukan waktu puluhan menit. Pelabelan dari chat tidak masuk antrean draf agar pengguna tidak menunggu job draf yang panjang.</p>
      </div>}
      fields={[
        { key: 'enabled', label: 'Izinkan pengguna menjalankan pelabelan baris massal', type: 'checkbox' },
        { key: 'jobs_per_day', label: 'Job pelabelan per pengguna per hari', type: 'number', min: 1, max: 1000 },
        { key: 'sample_rows', label: 'Ukuran sampel (baris)', type: 'number', min: 100, max: 5000, help: 'Di atas 5.000 baris, yang dilabeli adalah sampel acak sebanyak ini; hasilnya berupa perkiraan dengan margin kesalahan.' },
      ]} />
    <SettingsSection name="smtp" title="Email keluar (SMTP)"
      description={<div className="flex flex-col gap-2">
        <p>Dipakai untuk mengirim tautan aktivasi akun dan reset password langsung ke email pengguna. Selama belum diatur, admin menyalin tautan dari detail pengguna dan mengirimkannya sendiri.</p>
        <p>Isi dengan server email perusahaan (misalnya Microsoft 365, Google Workspace, atau relay internal). Alamat email pengguna akan dikirim ke server ini.</p>
      </div>}
      fields={[
        { key: 'host', label: 'Host SMTP', type: 'text', placeholder: 'smtp.office365.com', help: 'Kosongkan untuk mematikan pengiriman email.' },
        { key: 'security', label: 'Keamanan koneksi', type: 'select', options: [{ value: 'starttls', label: 'STARTTLS (biasanya port 587)' }, { value: 'ssl', label: 'SSL/TLS (biasanya port 465)' }, { value: 'none', label: 'Tanpa enkripsi (hanya relay internal)' }] },
        { key: 'port', label: 'Port', type: 'number', min: 1, max: 65535 },
        { key: 'username', label: 'Username', type: 'text', placeholder: 'no-reply@perusahaan.co.id', help: 'Kosongkan apabila relay tidak memerlukan login.' },
        { key: 'password', label: 'Password', type: 'secret', placeholder: 'Disimpan terenkripsi', help: 'Tidak ditampilkan lagi setelah disimpan. Untuk Microsoft 365/Google, gunakan app password.' },
        { key: 'from', label: 'Alamat pengirim', type: 'text', placeholder: 'no-reply@perusahaan.co.id' },
        { key: 'from_name', label: 'Nama pengirim', type: 'text', placeholder: 'K-AI' },
      ]}>
      <SmtpTest />
    </SettingsSection>
    <SettingsSection name="pricing" title="Harga model"
      description="Tarif per 1 juta token sesuai daftar harga penyedia model (contoh: Gemini pada Vertex AI). Nilai ini digunakan untuk estimasi biaya pada dashboard dan bukan merupakan tagihan resmi. Kosongkan apabila belum tersedia."
      fields={[
        { key: 'input_usd_per_million', label: 'Token masuk (US$ per 1 juta token)', type: 'text', placeholder: '0.30' },
        { key: 'cached_input_usd_per_million', label: 'Token masuk dari cache (US$ per 1 juta token)', type: 'text', placeholder: '0.03', help: 'Opsional. Tarif bagian prompt yang dibaca dari cache penyedia model. Bila kosong, dihitung dengan tarif token masuk.' },
        { key: 'output_usd_per_million', label: 'Token keluar (US$ per 1 juta token)', type: 'text', placeholder: '2.50' },
        { key: 'usd_to_idr', label: 'Kurs (Rupiah per US$)', type: 'text', placeholder: '16500', help: 'Opsional. Diperlukan untuk menampilkan biaya dalam Rupiah.' },
      ]} />
    <SettingsSection name="limits" title="Batas query dan log"
      description="Batas atas setiap query ClickHouse dari kAI. Profil pengguna di ClickHouse (DBA) tetap berlaku bila lebih ketat atau dikunci."
      fields={[
        { key: 'max_execution_seconds', label: 'Waktu query (detik)', type: 'number', min: 1, max: 29 },
        { key: 'max_memory_gb', label: 'Memori per query (GB)', type: 'number', min: 1, max: 1024 },
        { key: 'max_rows_million', label: 'Baris dibaca (juta)', type: 'number', min: 1, max: 1000000 },
        { key: 'max_read_gb', label: 'Data dibaca (GB)', type: 'number', min: 1, max: 100000 },
        { key: 'log_retention_days', label: 'Simpan log audit (hari)', type: 'number', min: 1, max: 3650 },
      ]} />
  </div>;
}
