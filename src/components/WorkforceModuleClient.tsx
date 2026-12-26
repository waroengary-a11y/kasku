import Link from "next/link";
import { Banknote, CalendarDays, Clock3, History, UserCheck, WalletCards } from "lucide-react";

export type WorkforceModule = "attendance" | "payroll" | "shifts";

interface CashierShiftRow {
  id: string;
  cashierName: string;
  cashAccountName: string;
  openingCash: number;
  expectedCash: number | null;
  closingCash: number | null;
  cashDifference: number | null;
  status: string;
  openedAt: string;
  closedAt: string | null;
}

const moduleContent = {
  attendance: {
    title: "Kehadiran",
    description: "Pantau kehadiran dan jam kerja karyawan.",
    Icon: UserCheck,
    notice: "Jam masuk tercatat saat karyawan membuka shift Kasir POS. Jam pulang tercatat saat shift ditutup.",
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
    notice: "Kas yang diharapkan dihitung dari modal awal dan mutasi akun kas selama shift.",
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

function durationLabel(openedAt: string, closedAt: string | null) {
  const end = closedAt ? new Date(closedAt).getTime() : Date.now();
  const mins = Math.max(0, Math.round((end - new Date(openedAt).getTime()) / 60000));
  return `${Math.floor(mins / 60)}j ${mins % 60}m`;
}

const fmtIDR = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value || 0);
const fmtDateTime = (value: string | null) => value ? new Date(value).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : "—";

export function WorkforceModuleClient({ module, shifts = [] }: { module: WorkforceModule; shifts?: CashierShiftRow[] }) {
  const content = moduleContent[module];
  const Icon = content.Icon;
  const thisMonth = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7);
  const monthShifts = shifts.filter((sh) => new Date(sh.openedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).startsWith(thisMonth));
  const overviewCards = module === "payroll"
    ? [
        { label: "Karyawan", value: "—", Icon: UserCheck },
        { label: "Hari ini", value: "—", Icon: CalendarDays },
        { label: "Periode berjalan", value: "—", Icon: WalletCards },
      ]
    : [
        { label: "Shift bulan ini", value: String(monthShifts.length), Icon: CalendarDays },
        { label: "Sedang bertugas", value: String(shifts.filter((sh) => sh.status !== "CLOSED").length), Icon: UserCheck },
        { label: "Total selisih kas", value: fmtIDR(monthShifts.reduce((sum, sh) => sum + (sh.cashDifference ?? 0), 0)), Icon: WalletCards },
      ];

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
          <Link prefetch={false} href="/kasir" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 sm:w-auto">
            <Clock3 size={17} /> Buka Kasir POS
          </Link>
        )}
      </header>

      <div className="grid grid-cols-3 gap-2 lg:gap-3">
        {overviewCards.map(({ label, value, Icon: CardIcon }) => (
          <section key={label} className="flex min-h-20 lg:min-h-24 items-center gap-2 lg:gap-3 rounded-2xl bg-white p-3 lg:border lg:border-slate-200 lg:p-5 lg:shadow-sm">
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
            <p className="mt-1 text-xs text-slate-500">{module === "payroll" ? "Perhitungan gaji harian menunggu pengaturan tarif." : "Menampilkan hingga 100 shift terbaru."}</p>
          </div>
          <div className="flex min-h-10 items-center gap-2 self-start rounded-lg border border-slate-200 px-3 text-sm text-slate-600 sm:self-auto">
            <CalendarDays size={16} className="text-slate-400" /> Periode berjalan
          </div>
        </div>

        {module !== "payroll" && shifts.length > 0 && (
          <div className="space-y-2.5 p-3 lg:hidden">
            {shifts.map((shift) => (
              <div key={shift.id} className="rounded-2xl bg-slate-50 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-slate-900">{shift.cashierName}</p>
                    <p className="text-xs text-slate-500">{new Date(shift.openedAt).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" })} • Kas {shift.cashAccountName}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${shift.status === "CLOSED" ? "bg-emerald-50 text-emerald-700" : "bg-blue-50 text-blue-700"}`}>{shift.status === "CLOSED" ? "Selesai" : "Sedang Bertugas"}</span>
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  Masuk {new Date(shift.openedAt).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })}
                  {shift.closedAt ? ` • Pulang ${new Date(shift.closedAt).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })}` : ""}
                  {" • "}{durationLabel(shift.openedAt, shift.closedAt)}
                </p>
                {module === "shifts" && (
                  <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-slate-200/70 pt-2.5 text-xs">
                    <span className="text-slate-500">Modal awal<br /><strong className="text-slate-800">{fmtIDR(shift.openingCash)}</strong></span>
                    <span className="text-slate-500">Kas seharusnya<br /><strong className="text-slate-800">{shift.expectedCash === null ? "—" : fmtIDR(shift.expectedCash)}</strong></span>
                    <span className="text-slate-500">Kas dihitung<br /><strong className="text-slate-800">{shift.closingCash === null ? "—" : fmtIDR(shift.closingCash)}</strong></span>
                    <span className="text-slate-500">Selisih<br /><strong className={shift.cashDifference ? "text-rose-600" : "text-slate-800"}>{shift.cashDifference === null ? "—" : `${shift.cashDifference > 0 ? "+" : shift.cashDifference < 0 ? "−" : ""}${fmtIDR(Math.abs(shift.cashDifference))}`}</strong></span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>{content.columns.map((column) => <th key={column} className="whitespace-nowrap px-4 py-3.5 sm:px-5">{column}</th>)}</tr>
            </thead>
            {module !== "payroll" && shifts.length > 0 && (
              <tbody className="divide-y divide-slate-100">
                {shifts.map((shift) => module === "attendance" ? (
                  <tr key={shift.id}>
                    <td className="whitespace-nowrap px-4 py-3.5 font-medium text-slate-800 sm:px-5">{shift.cashierName}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-slate-600 sm:px-5">{new Date(shift.openedAt).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" })}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-slate-600 sm:px-5">{new Date(shift.openedAt).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-slate-600 sm:px-5">{shift.closedAt ? new Date(shift.closedAt).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" }) : "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 sm:px-5"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${shift.status === "CLOSED" ? "bg-emerald-50 text-emerald-700" : "bg-blue-50 text-blue-700"}`}>{shift.status === "CLOSED" ? "Selesai" : "Sedang Bertugas"}</span></td>
                  </tr>
                ) : (
                  <tr key={shift.id}>
                    <td className="whitespace-nowrap px-4 py-3.5 font-medium text-slate-800 sm:px-5">{shift.cashierName}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-slate-600 sm:px-5">{shift.cashAccountName}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-slate-600 sm:px-5">{fmtDateTime(shift.openedAt)}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-slate-600 sm:px-5">{fmtDateTime(shift.closedAt)}</td>
                    <td className="whitespace-nowrap px-4 py-3.5 font-medium text-slate-700 sm:px-5">{shift.cashDifference === null ? "—" : `${shift.cashDifference > 0 ? "+" : shift.cashDifference < 0 ? "−" : ""}${fmtIDR(Math.abs(shift.cashDifference))}`}</td>
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>
        {(module === "payroll" || shifts.length === 0) && <div className="flex min-h-52 flex-col items-center justify-center px-5 py-8 text-center sm:min-h-60">
          <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Icon size={22} /></span>
          <h3 className="text-sm font-semibold text-slate-800">{content.emptyTitle}</h3>
          <p className="mt-1.5 max-w-md text-xs leading-5 text-slate-500">{content.emptyDescription}</p>
        </div>}
      </section>
    </div>
  );
}
