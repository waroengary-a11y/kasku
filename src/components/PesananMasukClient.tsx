"use client";

// Halaman khusus Pesanan Masuk (self order pickup) — menu nav tersendiri
// di bottom nav mobile + sidebar desktop. Isi panel sama persis dengan
// panel di layar Kasir (SelfOrderPanel pageMode): konfirmasi
// terima/tolak, pesanan siap, dibayar & diserahkan, WA per tahap.

import { useEffect, useState } from "react";
import {
  SelfOrderProvider,
  type SelfOrderReceiptStore,
} from "@/components/SelfOrderPanel";

export function PesananMasukClient({
  isOwner,
  cashAccountIds,
  tunaiMappingId,
  qrisCashAccountId,
  receiptStore,
}: {
  isOwner: boolean;
  cashAccountIds: string[];
  tunaiMappingId?: string;
  qrisCashAccountId?: string;
  /** Kop struk thermal dari data company. */
  receiptStore?: SelfOrderReceiptStore | null;
}) {
  const fallbackTunaiId =
    tunaiMappingId && cashAccountIds.includes(tunaiMappingId)
      ? tunaiMappingId
      : cashAccountIds[0];
  const [shiftCashAccountId, setShiftCashAccountId] = useState<string | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/pos/shift", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        const id = data.activeShift?.cashAccountId;
        if (alive && typeof id === "string" && id) setShiftCashAccountId(id);
      } catch {
        // Checkout server tetap memvalidasi shift; fallback akun tunai dipakai.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <SelfOrderProvider
      pageMode
      isOwner={isOwner}
      tunaiCashAccountId={shiftCashAccountId ?? (isOwner ? fallbackTunaiId : undefined)}
      qrisCashAccountId={qrisCashAccountId}
      receiptStore={receiptStore}
    >
      <></>
    </SelfOrderProvider>
  );
}
