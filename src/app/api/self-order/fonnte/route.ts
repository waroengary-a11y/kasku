import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  FONNTE_DEFAULT_TEMPLATE,
  FONNTE_DEFAULT_TEMPLATES,
  getFonnteSettings,
  normalizeWhatsAppNumber,
  saveFonnteSettings,
  sendFonnteMessage,
} from "@/lib/fonnte";

// Pengaturan WhatsApp Fonnte — OWNER saja.
// GET    -> { enabled, hasToken, tokenLast4, templates, template } (token TIDAK utuh)
// PUT    -> { token?, enabled, templates: {terkirim,diterima,ditolak,siap,lunasDiserahkan} }
//           (template tunggal legacy = templates.diterima)
//           token kosong = pertahankan lama,
//           token null = hapus token
// POST   -> { phone } tes kirim memakai token tersimpan (atau token di body)

async function requireOwner() {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (session.roleName !== "Owner") {
    return {
      error: NextResponse.json(
        { error: "Hanya owner yang dapat mengatur WhatsApp Fonnte." },
        { status: 403 }
      ),
    };
  }
  return { session };
}

function publicView(settings: Awaited<ReturnType<typeof getFonnteSettings>>) {
  const token = settings?.token ?? "";
  return {
    enabled: settings?.enabled ?? false,
    hasToken: token.length > 0,
    tokenLast4: token ? token.slice(-4) : "",
    templates: settings?.templates ?? FONNTE_DEFAULT_TEMPLATES,
    template: settings?.template || FONNTE_DEFAULT_TEMPLATE,
  };
}

export async function GET() {
  const { session, error } = await requireOwner();
  if (error || !session) return error;
  try {
    return NextResponse.json(publicView(await getFonnteSettings(session.companyId)));
  } catch (err) {
    console.error("[GET /api/self-order/fonnte]", err);
    return NextResponse.json({ error: "Gagal memuat pengaturan Fonnte." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const { session, error } = await requireOwner();
  if (error || !session) return error;
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "Data tidak valid." }, { status: 400 });

    const enabled = body.enabled === true;
    const template = typeof body.template === "string" ? body.template : undefined;
    if (template !== undefined && template.length > 2000) {
      return NextResponse.json({ error: "Template maksimal 2000 karakter." }, { status: 400 });
    }
    let templates: Partial<Record<"terkirim" | "diterima" | "ditolak" | "siap" | "lunasDiserahkan", string>> | undefined;
    if (body.templates !== undefined) {
      if (!body.templates || typeof body.templates !== "object" || Array.isArray(body.templates)) {
        return NextResponse.json({ error: "Templates tidak valid." }, { status: 400 });
      }
      templates = {};
      for (const stage of ["terkirim", "diterima", "ditolak", "siap", "lunasDiserahkan"] as const) {
        const value = (body.templates as Record<string, unknown>)[stage];
        if (value === undefined) continue;
        if (typeof value !== "string" || value.length > 2000) {
          return NextResponse.json(
            { error: `Template ${stage} maksimal 2000 karakter.` },
            { status: 400 }
          );
        }
        templates[stage] = value;
      }
    }
    // token: undefined/kosong = pertahankan lama; null = hapus; string = ganti.
    let token: string | undefined;
    if (body.token === null) token = "";
    else if (typeof body.token === "string" && body.token.trim()) token = body.token.trim();
    else if (body.token !== undefined && typeof body.token !== "string") {
      return NextResponse.json({ error: "Token tidak valid." }, { status: 400 });
    }
    if (token && token.length > 200) {
      return NextResponse.json({ error: "Token terlalu panjang." }, { status: 400 });
    }

    const saved = await saveFonnteSettings({
      companyId: session.companyId,
      token,
      enabled,
      templates,
      template,
    });
    return NextResponse.json(publicView(saved));
  } catch (err) {
    console.error("[PUT /api/self-order/fonnte]", err);
    return NextResponse.json({ error: "Gagal menyimpan pengaturan Fonnte." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const { session, error } = await requireOwner();
  if (error || !session) return error;
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    if (!phone || !normalizeWhatsAppNumber(phone)) {
      return NextResponse.json(
        { error: "Nomor tes tidak valid. Contoh 081234567890." },
        { status: 400 }
      );
    }
    const settings = await getFonnteSettings(session.companyId);
    const token =
      typeof body?.token === "string" && body.token.trim()
        ? body.token.trim()
        : (settings?.token ?? "");
    if (!token) {
      return NextResponse.json(
        { error: "Token Fonnte belum diisi. Isi token lalu simpan dulu." },
        { status: 400 }
      );
    }
    await sendFonnteMessage(
      token,
      phone,
      "Tes notifikasi WhatsApp KASKU via Fonnte berhasil. Pesanan self order yang diterima kasir akan terkirim otomatis seperti ini."
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal mengirim tes WhatsApp.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
