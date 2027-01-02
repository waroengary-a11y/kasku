import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getCompanyPromoSettings, DEFAULT_PROMO_SETTINGS } from "@/lib/promo-settings";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const settings = await getCompanyPromoSettings(session.companyId);
    return NextResponse.json({ settings });
  } catch (err) {
    console.error("[GET /api/promo]", err);
    return NextResponse.json({ settings: DEFAULT_PROMO_SETTINGS });
  }
}

// Jangan izinkan klien lama menimpa blob ch_v2 dengan JSON promo.
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(
    { error: "Penyimpanan promo lama dinonaktifkan. Buka Harga & Promo." },
    { status: 410 }
  );
}