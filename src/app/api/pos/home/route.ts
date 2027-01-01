import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { hasPagePermission, parseEmployeeSalesChannels } from "@/lib/permissions";
import { CHANNEL_IDS } from "@/lib/channel-settings";
import { getOwnActiveShift, getShiftCashSummary } from "@/lib/pos-shift";

// Ringkasan ringan Beranda kasir (dipakai APK, 5 Des 2026).
// Menggantikan hitung-ulang di HP dari GET /api/pos/history:
// history mengembalikan 100 transaksi TERLENGKAP dengan itemsJson
// (dipakai layar Penjualan/Riwayat), padahal Beranda hanya butuh
// angka jadi + 10 transaksi terakhir tanpa rincian item. Cold start
// kasir dulu menarik 100 baris itu dari nol (cache APK hanya
// in-memory) sehingga skeleton lama nongol. Endpoint ini menghitung
// agregatnya di SQL — responsnya angka jadi + 10 baris ringkas.
//
// Angka dihitung SAMA PERSIS seperti applyHistory di APK
// (src/app/(tabs)/index.tsx) — bandingkan per field:
// - Periode: shift milik kasir yang OPEN -> sejak shift dibuka;
//   kalau tidak -> sejak awal hari ini (tengah malam WIB; worker
//   jalan di UTC jadi hari Jakarta D dimulai D-1 17:00Z, pola yang
//   sama seperti filter hari Jakarta di Langkah 5).
// - Hanya transaksi milik kasir yang login (cashierName = nama sesi)
//   dan channel yang diizinkan untuknya (sama seperti history).
// - Per metode: Tunai / QRIS / lainnya (selain dua itu).
// - cashSales/modal/mutasi dari getShiftCashSummary — sumber yang
//   sama dengan GET /api/pos/shift (ShiftProvider).
// - grandTotal dibulatkan PER BARIS di SQL (ROUND) seperti
//   Math.round per transaksi di applyHistory — grandTotal channel
//   online bisa pecahan karena komisi %.
// - recent: 10 transaksi terakhir periode itu (tanpa itemsJson),
//   urutan transDate desc + createdAt desc — sama seperti
//   txs.slice(0, 10) di applyHistory.
// Beda yang DISENGAJA vs kode lama: kode lama menghitung dari 100
// transaksi terakhir saja — bila kasir punya >100 transaksi dalam
// satu periode, angka lama kurang hitung. Endpoint ini menghitung
// SEMUA transaksi dalam periode (benar).
// Tidak butuh migrasi D1 — hanya route baca baru, aktif setelah
// `npm run cf:deploy`. /api/pos/history TIDAK diubah.

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });

    // Role + permissions sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
    if (!session.isActive) return NextResponse.json({ error: "Akun tidak aktif." }, { status: 403 });
    const isOwner = session.roleName === "Owner";
    if (!isOwner && !hasPagePermission(session.permissions, "pos")) {
      return NextResponse.json({ error: "Tidak memiliki akses Kasir POS." }, { status: 403 });
    }
    const allowed = isOwner ? [...CHANNEL_IDS] : parseEmployeeSalesChannels(session.permissions);

    const companyId = session.companyId;
    const shift = await getOwnActiveShift(companyId, session.userId);
    const ownShift = shift && shift.status === "OPEN" ? shift : null;

    // Batas awal periode (lihat komentar di atas).
    let sinceIso: string;
    if (ownShift) {
      sinceIso = ownShift.openedAt.toISOString();
    } else {
      // Awal hari ini WIB: tanggal Jakarta D dimulai D-1 17:00Z.
      const jakarta = new Date(Date.now() + 7 * 60 * 60 * 1000);
      const y = jakarta.getUTCFullYear();
      const m = jakarta.getUTCMonth();
      const d = jakarta.getUTCDate();
      sinceIso = new Date(Date.UTC(y, m, d - 1, 17, 0, 0)).toISOString();
    }

    // Kasir tanpa channel yang diizinkan: tidak ada transaksi yang
    // boleh tampil (sama seperti history yang mengembalikan kosong).
    // Dijaga eksplisit karena `IN ()` dari Prisma.join([]) tidak valid di SQL.
    type AggRow = { paymentMethod: string; n: number; total: number };
    type RecentRow = {
      id: string;
      transactionNo: string;
      transDate: Date;
      paymentMethod: string;
      channelId: string;
      grandTotal: unknown;
      invoiceId: string | null;
      shiftId: string | null;
      cashierId: string | null;
    };
    // Transaksi pembayaran gabungan (paymentMethod "Tunai + QRIS"):
    // grandTotal-nya TIDAK boleh masuk satu ember utuh — kaki Tunai
    // masuk ember Tunai, kaki QRIS masuk ember QRIS, dst. Kakinya
    // dibaca dari baris Payment yang teralokasi ke faktur transaksi itu.
    const voidedRows = await prisma.auditLog.findMany({
      where: { companyId, auditableType: "PosTransaction", action: "VOID" },
      select: { auditableId: true },
    });
    const voidedIds = voidedRows.map((v: { auditableId: string }) => v.auditableId);
    const splitTx = allowed.length === 0
      ? []
      : await prisma.posTransaction.findMany({
          where: {
            companyId,
            channelId: { in: allowed },
            transDate: { gte: new Date(sinceIso) },
            cashierName: session.name,
            id: { notIn: voidedIds },
            paymentMethod: { contains: " + " },
          },
          select: { invoiceId: true },
        });
    const splitInvoiceIds = [
      ...new Set(splitTx.map((t) => t.invoiceId).filter((id): id is string => typeof id === "string" && id.length > 0)),
    ];
    type LegRow = { method: string; total: number };
    const splitLegs = splitInvoiceIds.length === 0
      ? []
      : await prisma.$queryRaw<LegRow[]>`
          SELECT p."method" AS "method", COALESCE(SUM(pa."allocatedAmount"), 0) AS "total"
          FROM "PaymentAllocation" pa
          JOIN "Payment" p ON p."id" = pa."paymentId"
          WHERE pa."targetType" = 'SALES_INVOICE' AND pa."targetId" IN (${Prisma.join(splitInvoiceIds)})
          GROUP BY p."method"
        `;

    const [grouped, recent, cashSummary] = await Promise.all([
      allowed.length === 0
        ? Promise.resolve([] as AggRow[])
        : prisma.$queryRaw<AggRow[]>`
            SELECT
              pt."paymentMethod" AS "paymentMethod",
              COUNT(*) AS "n",
              COALESCE(SUM(CAST(ROUND(pt."grandTotal") AS REAL)), 0) AS "total"
            FROM "PosTransaction" pt
            WHERE pt."companyId" = ${companyId}
              AND pt."channelId" IN (${Prisma.join(allowed)})
              AND pt."transDate" >= ${sinceIso}
              AND pt."cashierName" = ${session.name}
              AND NOT EXISTS (SELECT 1 FROM "AuditLog" al WHERE al."companyId"=pt."companyId" AND al."auditableType"='PosTransaction' AND al."auditableId"=pt."id" AND al."action"='VOID')
            GROUP BY pt."paymentMethod"
          `,
      allowed.length === 0
        ? Promise.resolve([] as RecentRow[])
        : prisma.posTransaction.findMany({
            where: {
              companyId,
              channelId: { in: allowed },
              transDate: { gte: new Date(sinceIso) },
              cashierName: session.name,
              id: { notIn: voidedIds },
            },
            select: {
              id: true,
              transactionNo: true,
              transDate: true,
              paymentMethod: true,
              channelId: true,
              grandTotal: true,
              invoiceId: true,
              shiftId: true,
              cashierId: true,
            },
            orderBy: [{ transDate: "desc" }, { createdAt: "desc" }],
            take: 10,
          }),
      ownShift
        ? getShiftCashSummary(companyId, ownShift.id, ownShift.cashAccountId, ownShift.openedAt)
        : Promise.resolve({ cashSales: 0, cashMovement: 0, otherCashMovement: 0 }),
    ]);

    // Rumus SAMA seperti applyHistory (jumlahkan per metode, lalu turunan).
    let tunaiCount = 0;
    let tunaiTotal = 0;
    let qrisCount = 0;
    let qrisTotal = 0;
    let otherCount = 0;
    let otherTotal = 0;
    for (const g of grouped) {
      const count = Number(g.n) || 0;
      const total = Math.round(Number(g.total) || 0);
      // Grup split dilewati di sini: grandTotal utuhnya diganti kaki-
      // kaki dari splitLegs di bawah, supaya tidak dobel hitung.
      if (g.paymentMethod.includes(" + ")) continue;
      if (g.paymentMethod === "Tunai") {
        tunaiCount = count;
        tunaiTotal = total;
      } else if (g.paymentMethod === "QRIS") {
        qrisCount = count;
        qrisTotal = total;
      } else {
        otherCount += count;
        otherTotal += total;
      }
    }
    // Kaki-kaki transaksi split masuk ember metodenya masing-masing;
    // transaksinya sendiri dihitung SATU kali di otherCount (bukan di
    // tiap ember) supaya transactionCount tetap = jumlah transaksi.
    for (const leg of splitLegs) {
      const total = Math.round(Number(leg.total) || 0);
      if (leg.method === "Tunai") tunaiTotal += total;
      else if (leg.method === "QRIS") qrisTotal += total;
      else otherTotal += total;
    }
    otherCount += splitTx.length;
    const totalSales = tunaiTotal + qrisTotal + otherTotal;
    const transactionCount = tunaiCount + qrisCount + otherCount;

    const openingCash = ownShift ? Math.round(Number(ownShift.openingCash)) : 0;
    const otherCashMovement = ownShift ? Math.round(cashSummary.otherCashMovement) : 0;
    // Sama seperti applyHistory: cashSales dari ringkasan shift,
    // fallback ke total tunai bila tidak ada.
    const cashSales = ownShift ? Math.round(cashSummary.cashSales ?? tunaiTotal) : tunaiTotal;
    const cash = ownShift ? openingCash + cashSales + otherCashMovement : tunaiTotal;
    const qris = qrisTotal;
    const other = otherTotal;

    return NextResponse.json({
      shift: ownShift
        ? {
            id: ownShift.id,
            cashAccountName: ownShift.cashAccountName ?? "",
            openedAt: ownShift.openedAt.toISOString(),
            openingCash,
            cashSales,
            otherCashMovement,
          }
        : null,
      periodLabel: ownShift ? "Shift Aktif" : "Hari Ini",
      totalBalance: cash + qris + other,
      cashBalance: cash,
      qrisBalance: qris,
      summary: {
        transactionCount,
        totalSales,
        averageTicket: transactionCount > 0 ? Math.round(totalSales / transactionCount) : 0,
        tunaiCount,
        tunaiTotal,
        qrisCount,
        qrisTotal,
        otherCount,
        otherTotal,
      },
      recent: recent.map((t) => ({
        id: t.id,
        transactionNo: t.transactionNo,
        transDate: t.transDate.toISOString(),
        paymentMethod: t.paymentMethod,
        channelId: t.channelId,
        invoiceId: t.invoiceId,
        shiftId: t.shiftId,
        cashierId: t.cashierId,
        grandTotal: Math.round(Number(t.grandTotal)),
      })),
    });
  } catch (error) {
    console.error("[GET /api/pos/home]", error);
    return NextResponse.json({ error: "Gagal memuat Beranda kasir." }, { status: 500 });
  }
}
