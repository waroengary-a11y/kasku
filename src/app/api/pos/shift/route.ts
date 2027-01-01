import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hasPagePermission } from "@/lib/permissions";
import { getOwnActiveShift, getShiftCashSummary, serializeShiftAmounts, shiftLockKey } from "@/lib/pos-shift";

const MAX_SHIFT_CASH = 1_000_000_000_000;

function parseShiftCash(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && value.trim() === "") return null;

  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_SHIFT_CASH) return null;
  return amount;
}

async function getCashierAccess() {
  const session = await getSession();
  if (!session) return { response: NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 }) };

  // Role + permissions sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
  if (!session.isActive) return { response: NextResponse.json({ error: "Akun tidak aktif." }, { status: 403 }) };

  const isOwner = session.roleName === "Owner";
  if (!isOwner && !hasPagePermission(session.permissions, "pos")) {
    return { response: NextResponse.json({ error: "Akun ini tidak memiliki akses Kasir POS." }, { status: 403 }) };
  }
  return { session, isOwner };
}

export async function GET(request: Request) {
  try {
    const access = await getCashierAccess();
  if ("response" in access) return access.response;
  const { session, isOwner } = access;

  // Shift aktif milik kasir ini sendiri. Kasir lain boleh shift
  // bersamaan (23 Des 2026) — shift mereka tidak memblokir apa pun.
  // Owner melihat shift aktif terbaru untuk bisa menutupnya.
  let shift = isOwner
    ? await prisma.cashierShift.findFirst({
        where: { companyId: session.companyId, status: { not: "CLOSED" } },
        orderBy: { openedAt: "desc" },
      })
    : await getOwnActiveShift(session.companyId, session.userId);
  if (shift?.status === "CLOSING" && shift.closingLeaseUntil && shift.closingLeaseUntil <= new Date()) {
    await prisma.cashierShift.updateMany({
      where: { id: shift.id, status: "CLOSING", closingToken: shift.closingToken },
      data: { status: "OPEN", closingToken: null, closingLeaseUntil: null },
    });
    shift = await prisma.cashierShift.findUnique({ where: { id: shift.id } });
  }
  if (!shift || shift.status === "CLOSED") return NextResponse.json({ activeShift: null, blocked: false });

  if (new URL(request.url).searchParams.get("view") === "status") {
    const { id, cashierId, cashierName, cashAccountId, cashAccountName, openedAt, status } = shift;
    return NextResponse.json({
      blocked: status !== "OPEN", canClose: status === "OPEN",
      activeShift: { id, cashierId, cashierName, cashAccountId, cashAccountName, openedAt, status },
    });
  }
  const cashSummary = await getShiftCashSummary(session.companyId, shift.id, shift.cashAccountId, shift.openedAt);
  return NextResponse.json({
    blocked: shift.status !== "OPEN",
    canClose: shift.status === "OPEN",
    activeShift: serializeShiftAmounts(shift, cashSummary),
  });
  } catch (err) {
    console.error("[GET /api/pos/shift]", err);
    return NextResponse.json({ error: "Gagal memuat shift." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const access = await getCashierAccess();
  if ("response" in access) return access.response;
  const { session, isOwner } = access;

  try {
    const payload: unknown = await req.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return NextResponse.json({ error: "Data shift tidak valid." }, { status: 400 });
    }
    const body = payload as Record<string, unknown>;

    if (body.action === "open") {
      // Aturan Owner vs Kasir (4 Des 2026): owner TIDAK membuka shift
      // dan tidak mencatat kehadiran / menginput kas awal. Owner yang
      // mau jualan memakai jalur checkout tanpa shift; shift hanya
      // untuk kasir. Menutup shift kasir lain tetap boleh untuk owner
      // (cabang "close" di bawah tidak berubah).
      if (isOwner) {
        return NextResponse.json({ error: "Owner tidak membuka shift. Owner berjualan tanpa shift." }, { status: 403 });
      }
      const cashAccountId = body.cashAccountId;
      const openingCash = parseShiftCash(body.openingCash);
      if (typeof cashAccountId !== "string" || !cashAccountId || openingCash === null) {
        return NextResponse.json({ error: "Pilih akun kas dan masukkan modal awal yang valid." }, { status: 400 });
      }

      const current = await getOwnActiveShift(session.companyId, session.userId);
      if (current) {
        if (current.cashierId === session.userId && current.status === "OPEN") {
          const cashSummary = await getShiftCashSummary(session.companyId, current.id, current.cashAccountId, current.openedAt);
          return NextResponse.json({ activeShift: serializeShiftAmounts(current, cashSummary), resumed: true });
        }
        return NextResponse.json({ error: "Shift kamu sebelumnya masih diproses. Muat ulang lalu coba lagi." }, { status: 409 });
      }

      const cashAccount = await prisma.account.findFirst({
        where: { id: cashAccountId, companyId: session.companyId, isCashBank: true },
        select: { id: true, name: true },
      });
      if (!cashAccount) return NextResponse.json({ error: "Akun kas tunai tidak valid." }, { status: 400 });

      try {
        const opened = await prisma.cashierShift.create({
          data: {
            companyId: session.companyId,
            cashierId: session.userId,
            cashierName: session.name,
            cashAccountId: cashAccount.id,
            cashAccountName: cashAccount.name,
            registerLockKey: shiftLockKey(session.companyId, session.userId),
            openingCash: Math.round(openingCash),
          },
        });
        return NextResponse.json({ activeShift: serializeShiftAmounts(opened), resumed: false }, { status: 201 });
      } catch (error) {
        // Balapan dua perangkat akun yang sama: kunci per kasir
        // menolak shift kedua; kembalikan shift yang sudah terbuka.
        const racedShift = await getOwnActiveShift(session.companyId, session.userId);
        if (racedShift && racedShift.status === "OPEN") {
          const cashSummary = await getShiftCashSummary(session.companyId, racedShift.id, racedShift.cashAccountId, racedShift.openedAt);
          return NextResponse.json({ activeShift: serializeShiftAmounts(racedShift, cashSummary), resumed: true });
        }
        throw error;
      }
    }

    if (body.action === "close") {
      const shiftId = body.shiftId;
      const closingCash = parseShiftCash(body.closingCash);
      if (typeof shiftId !== "string" || !shiftId || closingCash === null) {
        return NextResponse.json({ error: "Masukkan jumlah uang tunai hasil hitung yang valid." }, { status: 400 });
      }

      const shift = await prisma.cashierShift.findFirst({
        where: { id: shiftId, companyId: session.companyId, status: { not: "CLOSED" } },
      });
      if (!shift) return NextResponse.json({ error: "Shift sudah ditutup atau tidak ditemukan." }, { status: 409 });
      if (shift.cashierId !== session.userId && !isOwner) {
        return NextResponse.json({ error: "Hanya kasir yang membuka shift atau owner yang dapat menutupnya." }, { status: 403 });
      }

      const closingToken = crypto.randomUUID();
      const closingLeaseUntil = new Date(Date.now() + 2 * 60 * 1000);
      const claimed = await prisma.cashierShift.updateMany({
        where: { id: shift.id, companyId: session.companyId, status: "OPEN" },
        data: { status: "CLOSING", closingToken, closingLeaseUntil },
      });
      if (claimed.count !== 1) return NextResponse.json({ error: "Shift sedang diproses. Muat ulang lalu coba lagi." }, { status: 409 });

      const now = new Date();
      const latestShift = await prisma.cashierShift.findUnique({ where: { id: shift.id } });
      if (!latestShift) return NextResponse.json({ error: "Shift tidak ditemukan." }, { status: 404 });
      if (latestShift.checkoutLeaseId && latestShift.checkoutLeaseUntil && latestShift.checkoutLeaseUntil > now) {
        await prisma.cashierShift.updateMany({
          where: { id: shift.id, status: "CLOSING", closingToken },
          data: { status: "OPEN", closingToken: null, closingLeaseUntil: null },
        });
        return NextResponse.json({ error: "Transaksi kasir masih diproses. Tunggu sebentar lalu tutup shift lagi." }, { status: 409 });
      }

      const cashSummary = await getShiftCashSummary(session.companyId, shift.id, shift.cashAccountId, shift.openedAt, now);
      const expectedCash = Math.round(Number(shift.openingCash) + cashSummary.cashMovement);
      const difference = Math.round(closingCash - expectedCash);
      const closed = await prisma.cashierShift.updateMany({
        where: { id: shift.id, companyId: session.companyId, status: "CLOSING", closingToken },
        data: {
          status: "CLOSED",
          expectedCash,
          closingCash: Math.round(closingCash),
          cashDifference: difference,
          closedAt: now,
          closedById: session.userId,
          closedByName: session.name,
          registerLockKey: null,
          checkoutLeaseId: null,
          checkoutLeaseUntil: null,
          closingToken: null,
          closingLeaseUntil: null,
        },
      });
      if (closed.count !== 1) return NextResponse.json({ error: "Penutupan shift berubah saat diproses. Muat ulang dan periksa status shift." }, { status: 409 });

      return NextResponse.json({
        summary: {
          id: shift.id,
          cashierId: shift.cashierId,
          cashierName: shift.cashierName,
          cashAccountName: shift.cashAccountName,
          openingCash: Number(shift.openingCash),
          cashSales: cashSummary.cashSales,
          cashMovement: cashSummary.cashMovement,
          otherCashMovement: cashSummary.otherCashMovement,
          expectedCash,
          closingCash: Math.round(closingCash),
          cashDifference: difference,
          openedAt: shift.openedAt.toISOString(),
          closedAt: now.toISOString(),
        },
      });
    }

    return NextResponse.json({ error: "Aksi shift tidak dikenal." }, { status: 400 });
  } catch (error) {
    console.error("[POST /api/pos/shift]", error);
    return NextResponse.json({ error: "Shift kasir gagal diproses. Coba lagi." }, { status: 500 });
  }
}
