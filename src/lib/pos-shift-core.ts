// Logika murni shift multi-kasir (23 Des 2026, perintah user: kasir
// boleh login di mana saja dan siapa saja bersamaan).

// Kunci unik shift aktif PER KASIR. Dulu kuncinya companyId saja =
// satu shift aktif per toko. Sekarang tiap kasir punya kuncinya
// sendiri, jadi dua kasir bisa shift terbuka bersamaan dengan akun
// kas masing-masing; satu kasir tetap tidak bisa punya dua shift
// aktif (unique registerLockKey).
export function shiftLockKey(companyId: string, cashierId: string) {
  return `${companyId}:${cashierId}`;
}

// Pilih shift aktif milik kasir ini dari daftar shift perusahaan.
// Shift kasir lain tidak pernah dipilih/memblokir; shift lama yang
// kuncinya masih companyId polos tetap milik cashierId-nya.
export function pickOwnActiveShift<T extends { cashierId: string; status: string }>(
  shifts: T[],
  cashierId: string,
): T | null {
  return shifts.find((s) => s.cashierId === cashierId && s.status !== "CLOSED") ?? null;
}
