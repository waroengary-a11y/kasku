import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { setSessionCookie } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import { hashPassword, needsRehash, verifyPassword } from "@/lib/password";
// Catatan: @/lib/seed-company TIDAK diimpor di atas file — hanya dipakai
// cabang demo@kasku.id lewat import dinamis di bawah, supaya cold start
// login normal tidak memuat rantai modul seed.

export async function POST(req: Request) {
  try {
    const { email, password } = await req.json();
    if (!email || !password) {
      return NextResponse.json({ error: "Email dan password wajib diisi." }, { status: 400 });
    }

    const normalizedEmail = String(email).toLowerCase().trim();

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
      return NextResponse.json({ error: "Email atau password salah." }, { status: 401 });
    }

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
    if (!isOwner && hasPagePermission(companyUser.role.permissions, "pos")) {
      const activeShift = await prisma.cashierShift.findUnique({
        where: { registerLockKey: companyUser.companyId },
        select: { cashierId: true, cashierName: true, status: true },
      });
      if (activeShift && activeShift.status !== "CLOSED" && activeShift.cashierId !== user.id) {
        return NextResponse.json(
          { error: `Kasir POS sedang digunakan oleh ${activeShift.cashierName}. Coba login setelah shift ditutup.` },
          { status: 409 },
        );
      }
    }

    await setSessionCookie({
      userId: user.id,
      companyId: companyUser.companyId,
      email: user.email,
      name: user.name,
      sv: user.sessionVersion,
    });

    return NextResponse.json({
      user: { id: user.id, name: user.name, email: user.email },
      company: companyUser.company,
      nextPath: !isOwner && hasPagePermission(companyUser.role.permissions, "pos") ? "/kasir" : "/",
    });
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json({ error: "Terjadi kesalahan saat login." }, { status: 500 });
  }
}
