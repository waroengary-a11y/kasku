// Pembayaran gabungan (split) Kasir — perilaku sama APK:
// mode tunggal ketuk metode lain -> gabungan 2 kaki nominal 0;
// mode gabungan ketuk kartu aktif -> kaki dihapus (sisa 1 = tunggal lagi),
// ketuk kartu nonaktif -> tambah kaki nominal 0. Satu metode satu kaki.

export interface PayLeg {
  method: string;
  amount: number;
}

export interface ToggleResult {
  /** null = mode tunggal */
  legs: PayLeg[] | null;
  singleMethod: string;
}

export function togglePayMethod(
  legs: PayLeg[] | null,
  singleMethod: string,
  method: string,
): ToggleResult {
  if (!legs) {
    if (method === singleMethod) return { legs: null, singleMethod };
    return {
      legs: [
        { method: singleMethod, amount: 0 },
        { method, amount: 0 },
      ],
      singleMethod,
    };
  }
  if (legs.some((leg) => leg.method === method)) {
    const rest = legs.filter((leg) => leg.method !== method);
    if (rest.length <= 1) {
      return { legs: null, singleMethod: rest[0]?.method ?? singleMethod };
    }
    return { legs: rest, singleMethod };
  }
  return { legs: [...legs, { method, amount: 0 }], singleMethod };
}

export function removePayLeg(legs: PayLeg[], method: string, singleMethod: string): ToggleResult {
  const rest = legs.filter((leg) => leg.method !== method);
  if (rest.length <= 1) {
    return { legs: null, singleMethod: rest[0]?.method ?? singleMethod };
  }
  return { legs: rest, singleMethod };
}

/** Isi kaki ini dengan sisa tagihan (total - kaki lain), minimal 0. */
export function fillLegRemaining(legs: PayLeg[], method: string, total: number): PayLeg[] {
  const others = legs
    .filter((leg) => leg.method !== method)
    .reduce((sum, leg) => sum + (Number(leg.amount) || 0), 0);
  const rest = Math.max(0, Math.round(total) - Math.round(others));
  return legs.map((leg) => (leg.method === method ? { ...leg, amount: rest } : leg));
}

export function splitRemaining(legs: PayLeg[], total: number): number {
  const paid = legs.reduce((sum, leg) => sum + (Number(leg.amount) || 0), 0);
  return Math.round(total) - Math.round(paid);
}

/** Valid bila semua kaki > 0, total kaki persis tagihan, tendered tunai cukup. */
export function isSplitValid(legs: PayLeg[], total: number, tendered: number): boolean {
  if (legs.length < 2) return false;
  if (legs.some((leg) => !(Number(leg.amount) > 0))) return false;
  if (splitRemaining(legs, total) !== 0) return false;
  const cashLeg = legs.find((leg) => leg.method === "Tunai");
  if (cashLeg && tendered > 0 && tendered < cashLeg.amount) return false;
  return true;
}

/** Kembalian hanya dari kaki Tunai: tendered - nominal kaki Tunai. */
export function splitChange(legs: PayLeg[], tendered: number): number {
  const cashLeg = legs.find((leg) => leg.method === "Tunai");
  if (!cashLeg || !(tendered > 0)) return 0;
  return Math.max(0, tendered - cashLeg.amount);
}

/** Payload payments[] untuk API checkout; tendered hanya bila > nominal kaki Tunai. */
export function buildPaymentsPayload(
  legs: PayLeg[],
  tendered: number,
): { method: string; amount: number; tenderedAmount?: number }[] {
  return legs.map((leg) => ({
    method: leg.method,
    amount: Math.round(leg.amount),
    ...(leg.method === "Tunai" && tendered > leg.amount
      ? { tenderedAmount: Math.round(tendered) }
      : {}),
  }));
}
