import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { setSessionCookie } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import { getShiftCashSummary } from "@/lib/pos-shift";
import { hashPassword, needsRehash, verifyPassword } from "@/lib/password";
// Catatan: @/lib/seed-company TIDAK diimpor di atas file — hanya dipakai
// cabang demo@kasku.id lewat import dinamis di bawah, supaya cold start
// login normal tidak memuat rantai modul seed.

// Kuota D1 gratis habis (rows written >100 rb/hari) membuat semua
// tulisan gagal sampai reset tengah malam UTC = 07.00 WIB. Login
// TIDAK boleh ikut gagal karenanya: password sudah terverifikasi dari
// bacaan saja, sesi JWT diterbitkan tanpa tulisan. Tulisan tendang
// kasir di bawah bersifat penegakan "satu kasir aktif" — bila gagal
// karena kuota, login tetap berhasil dan penegakan itu tertunda
// sampai kuota reset (risiko: sesi kasir lama belum tertendang).
function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /quota|exceeded|too many|limit.*(write|row)|d1.*(limit|quota)/i.test(msg);
}

const QUOTA_MESSAGE =
  "Kuota database hari ini habis, reset jam 07.00 WIB. Coba lagi setelah itu.";

// ─── Rate limit login per akun+IP (in-memory, nol tulisan D1) ──
// Semua perangkat toko berbagi satu IP publik (NAT), jadi kunci IP
// saja akan mengunci semua kasir gara-gara satu orang salah ketik /
// WiFi bermasalah lalu mencoba berulang. Kunci = email+IP: satu akun
// tidak mengunci akun lain, owner tidak mengunci kasir. Batas longgar
// untuk toko: 10 kali password salah dalam 10 menit per akun; login
// sukses menghapus hitungan. In-memory per isolate Cloudflare —
// cukup untuk menahan tebak password kasar tanpa membakar kuota D1.
const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const loginFailures = new Map<string, number[]>();

function loginRateKey(req: Request, email: string): string {
  const ip =
    req.headers.get("cf-connecting-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  return `${email}|${ip}`;
}

// Sisa kunci dalam ms bila akun ini sedang terkunci, selain itu 0.
function loginLockRemainingMs(key: string): number {
  const now = Date.now();
  const recent = (loginFailures.get(key) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
  if (recent.length === 0) loginFailures.delete(key);
  else loginFailures.set(key, recent);
  if (recent.length < LOGIN_MAX_FAILURES) return 0;
  return LOGIN_WINDOW_MS - (now - recent[0]);
}

function recordLoginFailure(key: string) {
  const now = Date.now();
  const recent = (loginFailures.get(key) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
  recent.push(now);
  loginFailures.set(key, recent);
  // Bersihkan kunci basi sesekali supaya map tidak tumbuh selamanya.
  if (loginFailures.size > 500) {
    for (const [k, times] of loginFailures) {
      if (times.every((t) => now - t >= LOGIN_WINDOW_MS)) loginFailures.delete(k);
    }
  }
}

export async function POST(req: Request) {
  try {
    const { email, password } = await req.json();
    if (!email || !password) {
      return NextResponse.json({ error: "Email dan password wajib diisi." }, { status: 400 });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const rateKey = loginRateKey(req, normalizedEmail);
    const lockMs = loginLockRemainingMs(rateKey);
    if (lockMs > 0) {
      const waitMinutes = Math.max(1, Math.ceil(lockMs / 60000));
      return NextResponse.json(
        {
          error: `Terlalu banyak percobaan login gagal untuk akun ini. Tunggu ${waitMinutes} menit lagi, lalu coba lagi.`,
        },
        { status: 429, headers: { "Retry-After": String(Math.ceil(lockMs / 1000)) } },
      );
    }

    // Auto-seed demo account on a fresh empty database
    if (normalizedEmail === "demo@kasku.id" && (await prisma.user.count()) === 0) {
      const { provisionCompanyDefaults } = await import("@/lib/seed-company");
      const passwordHash = await hashPassword("demo1234");
      const demoUser = await prisma.user.create({
        data: { name: "Pemilik UMKM Demo", email: "demo@kasku.id", passwordHash },
      });
      const demoCompany = await prisma.company.create({
        data: {
          name: "CV Kasku Nusantara (Demo)",
          email: "admin@kaskunusantara.id",
          phone: "021-555-0199",
          address: "Jl. Kemang Raya No. 88, Jakarta Selatan",
          isDemo: true,
        },
      });
      const ownerRole = await provisionCompanyDefaults(demoCompany.id, true);
      await prisma.companyUser.create({
        data: { companyId: demoCompany.id, userId: demoUser.id, roleId: ownerRole.id },
      });
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        companies: {
          where: { isActive: true },
          include: {
            company: true,
            role: { select: { name: true, permissions: true } },
          },
          take: 1,
        },
      },
    });

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      recordLoginFailure(rateKey);
      return NextResponse.json({ error: "Email atau password salah." }, { status: 401 });
    }
    // Password benar: hapus hitungan gagal akun ini.
    loginFailures.delete(rateKey);

    // Upgrade transparan: hash lama (bcrypt) diubah ke PBKDF2 saat pemiliknya
    // login — tanpa reset password massal. Gagal rehash tidak menggagalkan login.
    if (needsRehash(user.passwordHash)) {
      try {
        const newHash = await hashPassword(password);
        await prisma.user.update({ where: { id: user.id }, data: { passwordHash: newHash } });
      } catch (rehashErr) {
        console.error("Rehash password gagal (login tetap lanjut):", rehashErr);
      }
    }

    const companyUser = user.companies[0];
    if (!companyUser) {
      return NextResponse.json({ error: "Akun belum terhubung ke perusahaan." }, { status: 403 });
    }

    const isOwner = companyUser.role.name === "Owner";
    let sessionVersion = user.sessionVersion;
    let loginWarning: string | undefined;
    // Owner: nol tulisan (rehash di atas sudah tidak menggagalkan).
    // Kasir: tulisan tendang di dalam try — gagal tulis (kuota D1
    // habis) tidak menggagalkan login, sesi diterbitkan dengan
    // sessionVersion lama dari bacaan.
    try {
    if (!isOwner && hasPagePermission(companyUser.role.permissions, "pos")) {
      // Satu kasir aktif per toko (17 Des 2026): kasir yang login
      // menendang kasir aktif sebelumnya. Shift kasir lama yang masih
      // terbuka ditutup otomatis oleh sistem dengan uang tutup =
      // angka seharusnya (selisih 0, tanpa hitung fisik), lalu sesi
      // semua kasir lain dimatikan lewat kenaikan sessionVersion.
      // Owner tidak menendang dan tidak tertendang.
      const activeShift = await prisma.cashierShift.findUnique({
        where: { registerLockKey: companyUser.companyId },
      });
      if (activeShift && activeShift.status !== "CLOSED" && activeShift.cashierId !== user.id) {
        const now = new Date();
        const checkoutBusy =
          activeShift.checkoutLeaseId && activeShift.checkoutLeaseUntil && activeShift.checkoutLeaseUntil > now;
        const closingBusy =
          activeShift.status === "CLOSING" && activeShift.closingLeaseUntil && activeShift.closingLeaseUntil > now;
        if (checkoutBusy || closingBusy) {
          return NextResponse.json(
            { error: `Transaksi ${activeShift.cashierName} masih diproses. Coba login lagi sebentar.` },
            { status: 409 },
          );
        }
        const cashSummary = await getShiftCashSummary(
          companyUser.companyId,
          activeShift.id,
          activeShift.cashAccountId,
          activeShift.openedAt,
          now,
        );
        const expectedCash = Math.round(Number(activeShift.openingCash) + cashSummary.cashMovement);
        const closed = await prisma.cashierShift.updateMany({
          where: { id: activeShift.id, companyId: companyUser.companyId, registerLockKey: companyUser.companyId },
          data: {
            status: "CLOSED",
            expectedCash,
            closingCash: expectedCash,
            cashDifference: 0,
            closedAt: now,
            closedById: user.id,
            closedByName: `Sistem (tertendang login ${user.name})`,
            registerLockKey: null,
            checkoutLeaseId: null,
            checkoutLeaseUntil: null,
            closingToken: null,
            closingLeaseUntil: null,
          },
        });
        if (closed.count !== 1) {
          return NextResponse.json(
            { error: "Shift kasir sebelumnya berubah saat diproses. Coba login lagi." },
            { status: 409 },
          );
        }
      }

      // Matikan sesi kasir lain di toko ini + sesi lama akun ini di
      // perangkat lain, supaya hanya login terbaru yang berlaku.
      const members = await prisma.companyUser.findMany({
        where: { companyId: companyUser.companyId, isActive: true },
        select: { userId: true, role: { select: { name: true, permissions: true } } },
      });
      type MemberRow = { userId: string; role: { name: string; permissions: string } };
      const kickedIds = (members as MemberRow[])
        .filter(
          (m) =>
            m.userId !== user.id &&
            m.role.name !== "Owner" &&
            hasPagePermission(m.role.permissions, "pos"),
        )
        .map((m) => m.userId);
      if (kickedIds.length) {
        await prisma.user.updateMany({
          where: { id: { in: kickedIds } },
          data: { sessionVersion: { increment: 1 } },
        });
      }
      const bumped = await prisma.user.update({
        where: { id: user.id },
        data: { sessionVersion: { increment: 1 } },
        select: { sessionVersion: true },
      });
      sessionVersion = bumped.sessionVersion;
    }
    } catch (kickErr) {
      // Tulisan tendang/tutup shift gagal. Password sudah benar, jadi
      // login tetap diterbitkan; penegakan satu kasir aktif tertunda.
      // Shift lama mungkin masih terbuka — kasir bisa perlu menutupnya
      // manual, dan sesi kasir lain belum tertendang sampai login
      // berikutnya setelah kuota reset.
      console.error("Tendang kasir saat login gagal (login tetap lanjut):", kickErr);
      loginWarning = isQuotaError(kickErr)
        ? QUOTA_MESSAGE
        : "Login berhasil, tapi sesi kasir sebelumnya belum bisa dimatikan. Coba login lagi nanti.";
    }

    await setSessionCookie({
      userId: user.id,
      companyId: companyUser.companyId,
      email: user.email,
      name: user.name,
      sv: sessionVersion,
    });

    return NextResponse.json({
      user: { id: user.id, name: user.name, email: user.email },
      company: companyUser.company,
      nextPath: !isOwner && hasPagePermission(companyUser.role.permissions, "pos") ? "/kasir" : "/",
      ...(loginWarning ? { warning: loginWarning } : {}),
    });
  } catch (err) {
    console.error("Login error:", err);
    if (isQuotaError(err)) {
      return NextResponse.json({ error: QUOTA_MESSAGE }, { status: 503 });
    }
    return NextResponse.json({ error: "Terjadi kesalahan saat login." }, { status: 500 });
  }
}
