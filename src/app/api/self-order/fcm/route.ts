import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  getFcmSettings,
  ownFcmTokens,
  parseServiceAccountJson,
  saveFcmSettings,
  sendFcmToTokens,
  type FcmSettings,
} from "@/lib/push-notifications";

// Pengaturan push notification FCM langsung — OWNER saja.
// GET  -> { enabled, hasKey, projectId } (key TIDAK pernah utuh)
// PUT  -> { serviceAccountJson?, enabled }
//         kosong/undefined = pertahankan key lama,
//         null = hapus key, string JSON valid = ganti
// POST -> tes kirim ke perangkat owner sendiri yang terdaftar

async function requireOwner() {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (session.roleName !== "Owner") {
    return {
      error: NextResponse.json(
        { error: "Hanya owner yang dapat mengatur push notification FCM." },
        { status: 403 }
      ),
    };
  }
  return { session };
}

function publicView(settings: FcmSettings | null) {
  return {
    enabled: settings?.enabled ?? false,
    hasKey: !!settings?.serviceAccount,
    projectId: settings?.serviceAccount?.projectId ?? "",
  };
}

export async function GET() {
  const { session, error } = await requireOwner();
  if (error || !session) return error;
  try {
    return NextResponse.json(publicView(await getFcmSettings(session.companyId)));
  } catch (err) {
    console.error("[GET /api/self-order/fcm]", err);
    return NextResponse.json({ error: "Gagal memuat pengaturan FCM." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const { session, error } = await requireOwner();
  if (error || !session) return error;
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "Data tidak valid." }, { status: 400 });

    const enabled = body.enabled === true;
    // serviceAccountJson: undefined/kosong = pertahankan lama;
    // null = hapus; string = ganti (divalidasi bentuknya).
    let serviceAccountJson: string | undefined;
    if (body.serviceAccountJson === null) {
      serviceAccountJson = "";
    } else if (typeof body.serviceAccountJson === "string" && body.serviceAccountJson.trim()) {
      const raw = body.serviceAccountJson.trim();
      if (raw.length > 20000) {
        return NextResponse.json({ error: "Service account key terlalu panjang." }, { status: 400 });
      }
      if (!parseServiceAccountJson(raw)) {
        return NextResponse.json(
          {
            error:
              "Service account key tidak valid. Tempel isi file JSON dari Firebase Console > Project settings > Service accounts > Generate new private key.",
          },
          { status: 400 }
        );
      }
      serviceAccountJson = raw;
    } else if (
      body.serviceAccountJson !== undefined &&
      typeof body.serviceAccountJson !== "string"
    ) {
      return NextResponse.json({ error: "Service account key tidak valid." }, { status: 400 });
    }

    const saved = await saveFcmSettings({
      companyId: session.companyId,
      enabled,
      serviceAccountJson,
    });
    return NextResponse.json(publicView(saved));
  } catch (err) {
    console.error("[PUT /api/self-order/fcm]", err);
    return NextResponse.json({ error: "Gagal menyimpan pengaturan FCM." }, { status: 500 });
  }
}

export async function POST() {
  const { session, error } = await requireOwner();
  if (error || !session) return error;
  try {
    const settings = await getFcmSettings(session.companyId);
    if (!settings?.serviceAccount) {
      return NextResponse.json(
        { error: "Service account key belum diisi. Simpan dulu, baru tes kirim." },
        { status: 400 }
      );
    }
    const tokens = await ownFcmTokens(session.companyId, session.userId);
    if (tokens.length === 0) {
      return NextResponse.json(
        {
          error:
            "Belum ada perangkat kamu yang terdaftar. Buka APK KASKU Kasir, login sebagai owner, izinkan notifikasi, lalu tes lagi.",
        },
        { status: 400 }
      );
    }
    const result = await sendFcmToTokens(settings.serviceAccount, tokens, {
      title: "Tes Push Notification KASKU",
      body: "FCM langsung berfungsi. Pesanan self order baru akan muncul seperti ini.",
      data: { route: "/pesanan-masuk" },
    });
    if (result.sent === 0) {
      return NextResponse.json(
        { error: `Tes gagal terkirim. ${result.errors[0] ?? ""}`.trim() },
        { status: 502 }
      );
    }
    return NextResponse.json({ ok: true, sent: result.sent, failed: result.failed });
  } catch (err) {
    console.error("[POST /api/self-order/fcm]", err);
    return NextResponse.json(
      {
        error: `Tes gagal: ${err instanceof Error ? err.message : "kesalahan tidak dikenal"}`,
      },
      { status: 502 }
    );
  }
}
