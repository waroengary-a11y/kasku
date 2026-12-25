// Input Stok Real / Stock Opname — logika murni + tabel runtime.
// Tabel riwayat dibuat CREATE TABLE IF NOT EXISTS (tanpa migrasi
// manual), pola sama self_orders/cash_deposits. Riwayat tidak bisa
// diedit: koreksi = opname baru.

export const OPNAME_REASONS = ["susut", "rusak", "hilang", "salah-catat", "lainnya"] as const;
export type OpnameReason = (typeof OPNAME_REASONS)[number];

export interface OpnameLineInput {
  productId: string;
  realQty: number;
  reason?: string;
  note?: string;
}

export interface OpnameComputedLine {
  productId: string;
  systemQty: number;
  realQty: number;
  diffQty: number;
  unitCost: number;
  diffValue: number;
  reason: OpnameReason;
  note: string;
}

// Hanya baris yang berubah yang disimpan. Selisih qty = real - sistem,
// selisih rupiah = selisih qty x biaya satuan stok.
export function computeOpnameLines(
  inputs: OpnameLineInput[],
  system: Map<string, { qty: number; unitCost: number }>,
): OpnameComputedLine[] {
  const out: OpnameComputedLine[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    if (!input.productId || seen.has(input.productId)) continue;
    seen.add(input.productId);
    const realQty = Number(input.realQty);
    if (!Number.isFinite(realQty) || realQty < 0) {
      throw new Error("Stok real tidak boleh negatif.");
    }
    const sys = system.get(input.productId);
    if (!sys) throw new Error("Produk tidak ditemukan di inventori perusahaan ini.");
    const diffQty = Math.round((realQty - sys.qty) * 1000) / 1000;
    if (diffQty === 0) continue;
    const reason = (OPNAME_REASONS as readonly string[]).includes(input.reason ?? "")
      ? (input.reason as OpnameReason)
      : "lainnya";
    out.push({
      productId: input.productId,
      systemQty: sys.qty,
      realQty,
      diffQty,
      unitCost: sys.unitCost,
      diffValue: Math.round(diffQty * sys.unitCost),
      reason,
      note: String(input.note ?? "").slice(0, 200),
    });
  }
  return out;
}

// Baris jurnal opname: nilai tambah dan kurang dicatat bruto supaya
// kelihatan, total debit = total kredit selalu.
export function opnameJournalLines(
  lines: OpnameComputedLine[],
  inventoryAccountId: string,
  cogsAccountId: string,
) {
  const plus = lines.filter((l) => l.diffValue > 0).reduce((s, l) => s + l.diffValue, 0);
  const minus = lines.filter((l) => l.diffValue < 0).reduce((s, l) => s - l.diffValue, 0);
  const journal: { accountId: string; debit: number; credit: number; description: string }[] = [];
  if (plus > 0) {
    journal.push(
      { accountId: inventoryAccountId, debit: plus, credit: 0, description: "Tambah stok hasil opname" },
      { accountId: cogsAccountId, debit: 0, credit: plus, description: "Selisih lebih opname" },
    );
  }
  if (minus > 0) {
    journal.push(
      { accountId: cogsAccountId, debit: minus, credit: 0, description: "Selisih kurang opname (susut/rusak/hilang)" },
      { accountId: inventoryAccountId, debit: 0, credit: minus, description: "Kurang stok hasil opname" },
    );
  }
  return journal;
}

