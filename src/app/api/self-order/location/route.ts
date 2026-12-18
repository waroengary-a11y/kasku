import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  getSelfOrderLocationSettings,
  resolveSelfOrderLocation,
  saveSelfOrderLocationSettings,
  SelfOrderError,
  type SelfOrderLocationSettings,
} from "@/lib/self-order";

// Pengaturan lokasi self order (alamat tampil + link Google Maps)
// — OWNER saja, tersimpan server-side per company.
// GET -> { displayAddress, mapsUrl, companyName, companyAddress,
//          resolvedAddress, resolvedMapsUrl }
//        displayAddress/mapsUrl = isian owner ("" = belum diisi,
//        memakai fallback); resolved* = yang benar-benar tampil ke
//        pelanggan (alamat company profile / pencarian Google Maps).
// PUT -> { displayAddress, mapsUrl } (kosongkan untuk kembali ke
//        fallback). Respons sama seperti GET.

async function requireOwner() {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (session.roleName !== "Owner") {
    return {
      error: NextResponse.json(
        { error: "Hanya owner yang dapat mengatur lokasi self order." },
        { status: 403 }
      ),
    };
  }
  return { session };
}

async function locationView(companyId: string, settings: SelfOrderLocationSettings) {
  const company = (await prisma.company.findUnique({
    where: { id: companyId },
    select: { name: true, address: true },
  })) as { name: string; address: string | null } | null;
  const resolved = resolveSelfOrderLocation({
    companyName: company?.name ?? "",
    companyAddress: company?.address,
    displayAddress: settings.displayAddress,
    mapsUrl: settings.mapsUrl,
  });
  return {
    displayAddress: settings.displayAddress,
    mapsUrl: settings.mapsUrl,
    companyName: company?.name ?? "",
    companyAddress: company?.address ?? null,
    resolvedAddress: resolved.address,
    resolvedMapsUrl: resolved.mapsUrl,
  };
}

export async function GET() {
  const { session, error } = await requireOwner();
  if (error || !session) return error;
  try {
    const settings = await getSelfOrderLocationSettings(session.companyId);
    return NextResponse.json(await locationView(session.companyId, settings), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[GET /api/self-order/location]", err);
    return NextResponse.json(
      { error: "Gagal memuat pengaturan lokasi self order." },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  const { session, error } = await requireOwner();
  if (error || !session) return error;
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "Data tidak valid." }, { status: 400 });
    if (
      (body.displayAddress !== undefined && typeof body.displayAddress !== "string") ||
      (body.mapsUrl !== undefined && typeof body.mapsUrl !== "string")
    ) {
      return NextResponse.json({ error: "Data tidak valid." }, { status: 400 });
    }
    const saved = await saveSelfOrderLocationSettings({
      companyId: session.companyId,
      displayAddress: typeof body.displayAddress === "string" ? body.displayAddress : "",
      mapsUrl: typeof body.mapsUrl === "string" ? body.mapsUrl : "",
    });
    return NextResponse.json(await locationView(session.companyId, saved));
  } catch (err) {
    if (err instanceof SelfOrderError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[PUT /api/self-order/location]", err);
    return NextResponse.json(
      { error: "Gagal menyimpan pengaturan lokasi self order." },
      { status: 500 }
    );
  }
}
