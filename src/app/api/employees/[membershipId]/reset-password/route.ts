import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";

// Owner mengatur ulang kata sandi karyawan (mis. kasir lupa password).
// Password baru langsung disimpan dalam format PBKDF2 (lihat @/lib/password),
// bukan bcrypt. Sesi yang sedang login di perangkat karyawan TIDAK otomatis
// tercabut — cookie JWT tetap berlaku sampai kedaluwarsa (7 hari); karyawan
// perlu login ulang dengan kata sandi baru agar memakai sesi baru.
export async function POST(req: Request, context: RouteContext<"/api/employees/[membershipId]/reset-password">) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 });
  // Role sudah dibaca sekali di getSession (P1-5): tanpa query ulang.
  if (!session.isActive || session.roleName !== "Owner") {
    return NextResponse.json({ error: "Hanya owner yang dapat mengatur ulang kata sandi karyawan." }, { status: 403 });
  }

  const { membershipId } = await context.params;
  const employee = await prisma.companyUser.findFirst({
    where: { id: membershipId, companyId: session.companyId, role: { name: { startsWith: "Karyawan" } } },
    include: { user: { select: { id: true } } },
  });
  if (!employee) return NextResponse.json({ error: "Akun karyawan tidak ditemukan." }, { status: 404 });

  try {
    const body = await req.json();
    const password = typeof body.password === "string" ? body.password : "";
    // Validasi sama seperti pembuatan karyawan (POST /api/employees).
    if (password.length < 8 || new TextEncoder().encode(password).length > 72) {
      return NextResponse.json({ error: "Kata sandi baru harus 8–72 byte." }, { status: 400 });
    }
    const passwordHash = await hashPassword(password);
    await prisma.user.update({ where: { id: employee.user.id }, data: { passwordHash } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Reset password error:", error);
    return NextResponse.json({ error: "Gagal mengatur ulang kata sandi." }, { status: 500 });
  }
}
