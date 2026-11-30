import Link from "next/link";
import { Banknote, CalendarDays, Clock3, History, UserCheck, WalletCards } from "lucide-react";

export type WorkforceModule = "attendance" | "payroll" | "shifts";

const moduleContent = {
  attendance: {
    title: "Kehadiran",
    description: "Pantau kehadiran dan jam kerja karyawan.",
    Icon: UserCheck,
    notice: "Kehadiran akan tercatat saat karyawan membuka dan menutup shift dari Kasir POS.",
    columns: ["Karyawan", "Tanggal", "Jam Masuk", "Jam Pulang", "Status"],
    emptyTitle: "Belum ada catatan kehadiran",
    emptyDescription: "Catatan hadir akan muncul setelah karyawan mulai menggunakan fitur buka dan tutup shift.",
  },
  payroll: {
    title: "Penggajian",
    description: "Hitung gaji harian berdasarkan hari kerja yang tercatat.",
    Icon: Banknote,
    notice: "Tarif harian dan pembayaran gaji akan terhubung ke data kehadiran setelah pengaturan penggajian tersedia.",
    columns: ["Karyawan", "Tarif Harian", "Hari Kerja", "Total Gaji", "Status"],
    emptyTitle: "Belum ada perhitungan gaji",
    emptyDescription: "Data gaji akan tampil setelah tarif harian diatur dan kehadiran karyawan tercatat.",
  },
  shifts: {
    title: "Riwayat Shift",
    description: "Tinjau pergantian petugas dan ringkasan kas setiap shift.",
    Icon: History,
    notice: "Buka dan tutup shift dilakukan dari Kasir POS. Riwayat akan tampil setelah pencatatan shift diaktifkan.",
    columns: ["Karyawan", "Kas / Laci", "Mulai Shift", "Tutup Shift", "Selisih Kas"],
    emptyTitle: "Belum ada riwayat shift",
    emptyDescription: "Shift yang sudah ditutup akan muncul di sini bersama ringkasan kas dan selisihnya.",
  },
} satisfies Record<WorkforceModule, {
  title: string;
  description: string;
  Icon: typeof UserCheck;
  notice: string;
  columns: string[];
  emptyTitle: string;
  emptyDescription: string;
}>;

const overviewCards = [
  { label: "Karyawan", value: "—", Icon: UserCheck },
  { label: "Hari ini", value: "—", Icon: CalendarDays },
  { label: "Periode berjalan", value: "—", Icon: WalletCards },
];

export function WorkforceModuleClient({ module }: { module: WorkforceModule }) {
  const content = moduleContent[module];
  const Icon = content.Icon;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 sm:space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700 sm:h-12 sm:w-12">
            <Icon size={23} />
          </span>
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{content.title}</h1>
            <p className="mt-0.5 text-sm text-slate-500">{content.description}</p>
          </div>
        </div>
        {module === "shifts" && (
          <Link href="/kasir" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 sm:w-auto">
            <Clock3 size={17} /> Buka Kasir POS
          </Link>
        )}
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {overviewCards.map(({ label, value, Icon: CardIcon }) => (
          <section key={label} className="flex min-h-24 items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500"><CardIcon size={19} /></span>
            <div><p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-1 text-lg font-bold text-slate-800">{value}</p></div>
          </section>
        ))}
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-4 text-sm text-blue-900 sm:flex-row sm:items-start sm:px-5">
        <span className="mt-0.5 shrink-0 text-blue-700"><Icon size={18} /></span>
        <p className="leading-6">{content.notice}</p>
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <h2 className="font-semibold text-slate-900">{module === "payroll" ? "Rincian penggajian" : module === "attendance" ? "Daftar kehadiran" : "Daftar shift"}</h2>
            <p className="mt-1 text-xs text-slate-500">Data ditampilkan setelah pencatatan tersedia.</p>
          </div>
          <div className="flex min-h-10 items-center gap-2 self-start rounded-lg border border-slate-200 px-3 text-sm text-slate-600 sm:self-auto">
            <CalendarDays size={16} className="text-slate-400" /> Periode berjalan
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>{content.columns.map((column) => <th key={column} className="whitespace-nowrap px-4 py-3.5 sm:px-5">{column}</th>)}</tr>
            </thead>
          </table>
        </div>
        <div className="flex min-h-52 flex-col items-center justify-center px-5 py-8 text-center sm:min-h-60">
          <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Icon size={22} /></span>
          <h3 className="text-sm font-semibold text-slate-800">{content.emptyTitle}</h3>
          <p className="mt-1.5 max-w-md text-xs leading-5 text-slate-500">{content.emptyDescription}</p>
        </div>
      </section>
    </div>
  );
}
