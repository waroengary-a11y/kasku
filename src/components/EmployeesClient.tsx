"use client";

import { useState } from "react";
import { KeyRound, LockKeyhole, Plus, UserRound, Users, ShieldCheck } from "lucide-react";
import { DEFAULT_EMPLOYEE_PERMISSIONS, EMPLOYEE_PAGE_PERMISSIONS, type PermissionMap } from "@/lib/permissions";
import { CHANNEL_IDS, CHANNEL_META, type ChannelId } from "@/lib/channel-settings";

interface Employee {
  membershipId: string;
  isActive: boolean;
  createdAt: string;
  roleName: string;
  permissions: PermissionMap;
  salesChannels: ChannelId[];
  user: { id: string; name: string; email: string };
}

export function EmployeesClient({ initialEmployees }: { initialEmployees: Employee[] }) {
  const [employees, setEmployees] = useState(initialEmployees);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<PermissionMap>(DEFAULT_EMPLOYEE_PERMISSIONS);
  const [selectedSalesChannels, setSelectedSalesChannels] = useState<ChannelId[]>([...CHANNEL_IDS]);
  const [resetEmployee, setResetEmployee] = useState<Employee | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");

  function editPermissions(employee: Employee) {
    setError("");
    setNotice("");
    setSelectedEmployeeId(employee.membershipId);
    setSelectedPermissions({ ...DEFAULT_EMPLOYEE_PERMISSIONS, ...employee.permissions });
    setSelectedSalesChannels([...employee.salesChannels]);
  }

  async function savePermissions() {
    if (!selectedEmployeeId) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const response = await fetch(`/api/employees/${selectedEmployeeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissions: selectedPermissions, salesChannels: selectedSalesChannels }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Pengaturan akses gagal disimpan.");
        return;
      }
      setEmployees((current) => current.map((employee) => employee.membershipId === selectedEmployeeId
        ? { ...employee, permissions: selectedPermissions, salesChannels: selectedSalesChannels, roleName: `Karyawan:${employee.membershipId}` }
        : employee));
      setNotice("Pengaturan akses karyawan berhasil disimpan.");
    } catch {
      setError("Tidak dapat terhubung ke server.");
    } finally {
      setBusy(false);
    }
  }

  async function createEmployee(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const response = await fetch("/api/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Akun karyawan gagal dibuat.");
        return;
      }
      setEmployees((current) => [{ ...data.employee, permissions: data.employee.permissions || DEFAULT_EMPLOYEE_PERMISSIONS, salesChannels: data.employee.salesChannels || [...CHANNEL_IDS] }, ...current]);
      setNotice(`Akun untuk ${data.employee.user.name} berhasil dibuat.`);
      setName("");
      setEmail("");
      setPassword("");
    } catch {
      setError("Tidak dapat terhubung ke server.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleEmployee(employee: Employee) {
    setError("");
    setNotice("");
    const nextStatus = !employee.isActive;
    const response = await fetch(`/api/employees/${employee.membershipId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: nextStatus }),
    });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error || "Status akun gagal diubah.");
      return;
    }
    setEmployees((current) => current.map((item) => item.membershipId === employee.membershipId
      ? { ...item, isActive: nextStatus }
      : item));
    setNotice(nextStatus ? "Akun karyawan diaktifkan." : "Akun karyawan dinonaktifkan.");
  }

  function openResetPassword(employee: Employee) {
    setError("");
    setNotice("");
    setResetEmployee(employee);
    setResetPassword("");
    setResetConfirm("");
  }

  async function submitResetPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetEmployee) return;
    setError("");
    setNotice("");
    if (resetPassword.length < 8) {
      setError("Kata sandi baru minimal 8 karakter.");
      return;
    }
    if (resetPassword !== resetConfirm) {
      setError("Konfirmasi kata sandi tidak sama dengan kata sandi baru.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/employees/${resetEmployee.membershipId}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: resetPassword }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Kata sandi gagal diatur ulang.");
        return;
      }
      setNotice(`Kata sandi ${resetEmployee.user.name} berhasil diatur ulang. Berikan kata sandi baru kepada karyawan secara pribadi.`);
      setResetEmployee(null);
      setResetPassword("");
      setResetConfirm("");
    } catch {
      setError("Tidak dapat terhubung ke server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-100 text-blue-700"><Users size={22} /></span>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Karyawan</h1>
            <p className="text-sm text-slate-500">Buat dan kelola akun login karyawan untuk perusahaan ini.</p>
          </div>
        </div>
      </header>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-5 flex items-center gap-2">
          <Plus size={19} className="text-blue-600" />
          <h2 className="font-semibold text-slate-900">Buat akun karyawan</h2>
        </div>
        <form onSubmit={createEmployee} className="grid gap-4 md:grid-cols-2">
          <label className="text-sm font-medium text-slate-700">Nama karyawan
            <input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" placeholder="Nama lengkap" />
          </label>
          <label className="text-sm font-medium text-slate-700">Email untuk login
            <input required type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" placeholder="nama@email.com" />
          </label>
          <label className="text-sm font-medium text-slate-700">Kata sandi awal
            <input required minLength={8} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" placeholder="Minimal 8 karakter" />
          </label>
          <div className="flex items-end">
            <button disabled={busy} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:cursor-wait disabled:opacity-60 md:w-auto">
              <Plus size={17} /> {busy ? "Membuat akun…" : "Buat akun"}
            </button>
          </div>
        </form>
        <div className="mt-5 flex gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <LockKeyhole size={18} className="mt-0.5 shrink-0" />
          <p>Kata sandi disimpan dalam bentuk hash, tidak dapat dilihat kembali setelah akun dibuat. Berikan kata sandi awal kepada karyawan secara pribadi.</p>
        </div>
        <p className="mt-3 text-xs text-slate-500">Akses setiap karyawan dapat diatur dari daftar akun. Beranda boleh dimatikan, tetapi minimal satu halaman harus diizinkan. Jika Beranda dimatikan, karyawan diarahkan ke halaman pertama yang diizinkan saat login.</p>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-4 sm:px-6">
          <h2 className="font-semibold text-slate-900">Daftar akun</h2>
        </div>
        {employees.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500"><UserRound className="mx-auto mb-2 text-slate-400" />Belum ada akun karyawan.</div>
        ) : (
          <>
          <div className="space-y-2.5 p-3 lg:hidden">
            {employees.map((employee) => (
              <div key={employee.membershipId} className="rounded-2xl bg-slate-50 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-slate-900">{employee.user.name}</p>
                    <p className="truncate text-xs text-slate-500">{employee.user.email}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${employee.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{employee.isActive ? "Aktif" : "Nonaktif"}</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button onClick={() => editPermissions(employee)} className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700"><ShieldCheck size={14} />Atur akses</button>
                  <button onClick={() => openResetPassword(employee)} className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs font-semibold text-amber-700"><KeyRound size={14} />Reset Kata Sandi</button>
                  <button onClick={() => { if (confirm(employee.isActive ? `Nonaktifkan akun ${employee.user.name}?` : `Aktifkan akun ${employee.user.name}?`)) void toggleEmployee(employee); }} className={`rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold ${employee.isActive ? "border-red-200 text-red-700" : "border-blue-200 text-blue-700"}`}>{employee.isActive ? "Nonaktifkan" : "Aktifkan"}</button>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-6 py-3">Nama</th><th className="px-6 py-3">Email login</th><th className="px-6 py-3">Status</th><th className="px-6 py-3 text-right">Aksi</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {employees.map((employee) => (
                  <tr key={employee.membershipId}>
                    <td className="px-6 py-4 font-medium text-slate-900">{employee.user.name}</td>
                    <td className="px-6 py-4 text-slate-600">{employee.user.email}</td>
                    <td className="px-6 py-4"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${employee.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{employee.isActive ? "Aktif" : "Nonaktif"}</span></td>
                    <td className="px-6 py-4 text-right"><div className="flex justify-end gap-2"><button onClick={() => editPermissions(employee)} className="inline-flex items-center gap-1 rounded-lg border border-blue-200 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50"><ShieldCheck size={14} />Atur akses</button><button onClick={() => openResetPassword(employee)} className="inline-flex items-center gap-1 rounded-lg border border-amber-200 px-3 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-50"><KeyRound size={14} />Reset Kata Sandi</button><button onClick={() => void toggleEmployee(employee)} className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${employee.isActive ? "border-red-200 text-red-700 hover:bg-red-50" : "border-blue-200 text-blue-700 hover:bg-blue-50"}`}>{employee.isActive ? "Nonaktifkan" : "Aktifkan"}</button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      {selectedEmployeeId && (() => {
        const selectedEmployee = employees.find((employee) => employee.membershipId === selectedEmployeeId);
        if (!selectedEmployee) return null;
        return <section className="rounded-2xl border border-blue-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="font-semibold text-slate-900">Hak akses halaman</h2><p className="text-sm text-slate-500">{selectedEmployee.user.name} · pilih menu yang boleh dibuka</p></div>
            <button type="button" onClick={() => setSelectedEmployeeId(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700">Tutup</button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {EMPLOYEE_PAGE_PERMISSIONS.map(({ key, label }) => <label key={key} className="flex items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-700">
              <input type="checkbox" checked={selectedPermissions[key]} onChange={(event) => setSelectedPermissions((current) => ({ ...current, [key]: event.target.checked }))} className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
              {label}
            </label>)}
          </div>
          <div className="mt-6 border-t border-slate-200 pt-5">
            <h3 className="font-semibold text-slate-900">Channel penjualan di Kasir POS</h3>
            <p className="mt-1 text-sm text-slate-500">Tentukan jenis transaksi yang boleh dicatat oleh {selectedEmployee.user.name}.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {CHANNEL_IDS.map((channelId) => <label key={channelId} className={`flex min-h-12 items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-700 ${selectedPermissions.pos ? "" : "opacity-50"}`}>
                <input type="checkbox" disabled={!selectedPermissions.pos} checked={selectedSalesChannels.includes(channelId)} onChange={(event) => setSelectedSalesChannels((current) => event.target.checked ? [...current, channelId] : current.filter((item) => item !== channelId))} className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500" />
                <span>{CHANNEL_META[channelId].emoji}</span>
                <span>{CHANNEL_META[channelId].name}</span>
              </label>)}
            </div>
            {selectedPermissions.pos && selectedSalesChannels.length === 0 && <p className="mt-2 text-xs font-medium text-red-600">Pilih minimal satu channel untuk akses Kasir POS.</p>}
          </div>
          <div className="mt-5 flex justify-end"><button type="button" onClick={() => void savePermissions()} disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{busy ? "Menyimpan…" : "Simpan akses"}</button></div>
        </section>;
      })()}

      {resetEmployee && <section className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-semibold text-slate-900">Reset kata sandi</h2><p className="text-sm text-slate-500">{resetEmployee.user.name} · {resetEmployee.user.email}</p></div>
          <button type="button" onClick={() => setResetEmployee(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700">Batal</button>
        </div>
        <form onSubmit={submitResetPassword} className="grid gap-4 md:grid-cols-2">
          <label className="text-sm font-medium text-slate-700">Kata sandi baru
            <input required minLength={8} type="password" autoComplete="new-password" value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" placeholder="Minimal 8 karakter" />
          </label>
          <label className="text-sm font-medium text-slate-700">Konfirmasi kata sandi baru
            <input required minLength={8} type="password" autoComplete="new-password" value={resetConfirm} onChange={(event) => setResetConfirm(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" placeholder="Ulangi kata sandi baru" />
          </label>
          <div className="flex items-end md:col-span-2">
            <button type="submit" disabled={busy} className="rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60">{busy ? "Menyimpan…" : "Simpan kata sandi baru"}</button>
          </div>
        </form>
        <p className="mt-4 text-xs text-slate-500">Kata sandi lama langsung tidak berlaku untuk login berikutnya. Sesi yang sedang login di HP karyawan tetap berlaku sampai kedaluwarsa — minta karyawan keluar lalu login ulang dengan kata sandi baru.</p>
      </section>}
    </div>
  );
}
