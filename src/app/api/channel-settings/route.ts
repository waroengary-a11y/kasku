import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getChannelSettings, saveChannelSettings, ChannelSettingsPayload } from "@/lib/channel-settings-server";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const settings = await getChannelSettings(session.companyId);
  return NextResponse.json({ settings });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = (await req.json()) as ChannelSettingsPayload;
    // Preserve unitConversions & recipes if caller (e.g. ChannelSettingsClient) didn't send them
    const existing = await getChannelSettings(session.companyId);
    const merged: ChannelSettingsPayload = {
      ...body,
      unitConversions: body.unitConversions ?? existing.unitConversions ?? {},
      recipes: body.recipes ?? existing.recipes ?? {},
      minStocks: body.minStocks ?? existing.minStocks ?? {},
    };
    await saveChannelSettings(session.companyId, merged);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan." },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const patch = (await req.json()) as Partial<ChannelSettingsPayload>;
    const existing = await getChannelSettings(session.companyId);
    const merged: ChannelSettingsPayload = {
      ...existing,
      ...patch,
    };
    await saveChannelSettings(session.companyId, merged);
    return NextResponse.json({ ok: true, settings: merged });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menyimpan." },
      { status: 400 }
    );
  }
}
