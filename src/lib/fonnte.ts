// ============================================================
// Notifikasi WhatsApp via Fonnte untuk pesanan self order.
//
// Token + template per tahap disimpan server-side per company di
// tabel runtime `fonnte_settings` (CREATE TABLE IF NOT EXISTS,
// pola sama dengan self_orders) — TIDAK masuk channel-settings
// dan token TIDAK pernah dikembalikan utuh ke klien (hanya status
// + 4 karakter terakhir).
//
// Tahap WA (satu per transisi kasir, template terpisah bisa
// diedit owner): diterima, ditolak, siap, lunasDiserahkan.
// Placeholder: {nama} {antrian} {total} {metode} {items} {alasan}
// {maps} (link Google Maps resto, sama dengan tombol Petunjuk Arah
// di halaman self order; template bawaan tahap siap memakainya)
// {catatan} (catatan global pelanggan; template bawaan tahap
// diterima + siap memakainya) {tracking} (link halaman tracking
// pesanan pelanggan; template bawaan semua tahap memakainya).
// Baris ber-{alasan}/{maps}/{catatan}/{tracking} dibuang bila
// nilainya kosong.
// Status kirim per tahap dicatat di self_orders.waLog (JSON);
// kegagalan kirim tidak menggagalkan transisi status.
//
// API Fonnte (docs.fonnte.com/api-send-message):
//   POST https://api.fonnte.com/send
//   Header: Authorization: TOKEN   (tanpa "Bearer")
//   Body form: target, message, countryCode=62
// Respons JSON { status: true|false, reason?, ... }.
// ============================================================

import { prisma } from "@/lib/prisma";
import {
  ensureSelfOrderTable,
  ensureSelfOrderTrackingToken,
  getResolvedSelfOrderLocation,
  getSelfOrderById,
  isValidIndonesianPhone,
  SELF_ORDER_WA_STAGES,
  type SelfOrder,
  type SelfOrderWaLog,
  type SelfOrderWaLogEntry,
  type SelfOrderWaStage,
} from "@/lib/self-order";

export type FonnteTemplates = Record<SelfOrderWaStage, string>;

export const FONNTE_DEFAULT_TEMPLATES: FonnteTemplates = {
  terkirim: [
    "Halo {nama}, pesanan kamu sudah kami terima di sistem dan sudah disampaikan ke resto.",
    "",
    "Nomor antrian: {antrian}",
    "{items}",
    "Total: {total}",
    "Pembayaran: {metode}",
    "Catatan kamu: {catatan}",
    "",
    "Mohon tunggu konfirmasi selanjutnya dari resto ya. Lacak status pesananmu di sini: {tracking}",
    "Terima kasih!",
  ].join("\n"),
  diterima: [
    "Halo {nama}, pesanan kamu sudah kami terima.",
    "",
    "Nomor antrian: {antrian}",
    "{items}",
    "Total: {total}",
    "Pembayaran: {metode}",
    "Catatan kamu: {catatan}",
    "",
    "Mohon menunggu, pesananmu sedang kami siapkan. Kami kabari lagi lewat WhatsApp ini kalau sudah siap diambil.",
    "Lacak pesananmu di sini: {tracking}",
    "Terima kasih!",
  ].join("\n"),
  ditolak: [
    "Halo {nama}, mohon maaf pesanan kamu (antrian {antrian}) tidak dapat kami terima dan terpaksa kami tolak.",
    "Alasan: {alasan}",
    "",
    "{items}",
    "Total: {total}",
    "",
    "Silakan pesan kembali atau hubungi kasir. Terima kasih atas pengertiannya.",
    "Detail pesanan: {tracking}",
  ].join("\n"),
  siap: [
    "Halo {nama}, pesanan kamu sudah siap!",
    "",
    "Nomor antrian: {antrian}",
    "{items}",
    "Total: {total}",
    "Catatan kamu: {catatan}",
    "",
    "Silakan ambil di kasir dengan menyebutkan nomor antrian {antrian}.",
    "Petunjuk arah ke resto: {maps}",
    "Lacak pesananmu di sini: {tracking}",
    "",
    "Terima kasih!",
  ].join("\n"),
  lunasDiserahkan: [
    "Halo {nama}, pesanan kamu (antrian {antrian}) sudah dibayar lunas dan telah diserahkan.",
    "",
    "{items}",
    "Total: {total}",
    "Pembayaran: {metode}",
    "",
    "Mohon cek kembali pesananmu. Bila ada yang kurang atau tidak sesuai, segera hubungi kasir.",
    "Detail pesanan: {tracking}",
    "Terima kasih!",
  ].join("\n"),
};

/** Template bawaan SEBELUM placeholder {tracking}: yang tersimpan
 *  persis ini diperlakukan sebagai bawaan (ikut template baru);
 *  ubahan owner tidak disentuh. */
const FONNTE_DEFAULT_TEMPLATES_TANPA_TRACKING: FonnteTemplates = {
  terkirim: "",
  diterima: [
    "Halo {nama}, pesanan kamu sudah kami terima.",
    "",
    "Nomor antrian: {antrian}",
    "{items}",
    "Total: {total}",
    "Pembayaran: {metode}",
    "Catatan kamu: {catatan}",
    "",
    "Mohon menunggu, pesananmu sedang kami siapkan. Kami kabari lagi lewat WhatsApp ini kalau sudah siap diambil. Terima kasih!",
  ].join("\n"),
  ditolak: [
    "Halo {nama}, mohon maaf pesanan kamu (antrian {antrian}) tidak dapat kami terima dan terpaksa kami tolak.",
    "Alasan: {alasan}",
    "",
    "{items}",
    "Total: {total}",
    "",
    "Silakan pesan kembali atau hubungi kasir. Terima kasih atas pengertiannya.",
  ].join("\n"),
  siap: [
    "Halo {nama}, pesanan kamu sudah siap!",
    "",
    "Nomor antrian: {antrian}",
    "{items}",
    "Total: {total}",
    "Catatan kamu: {catatan}",
    "",
    "Silakan ambil di kasir dengan menyebutkan nomor antrian {antrian}.",
    "Petunjuk arah ke resto: {maps}",
    "",
    "Terima kasih!",
  ].join("\n"),
  lunasDiserahkan: [
    "Halo {nama}, pesanan kamu (antrian {antrian}) sudah dibayar lunas dan telah diserahkan.",
    "",
    "{items}",
    "Total: {total}",
    "Pembayaran: {metode}",
    "",
    "Mohon cek kembali pesananmu. Bila ada yang kurang atau tidak sesuai, segera hubungi kasir. Terima kasih!",
  ].join("\n"),
};


/**
 * Template bawaan tahap siap SEBELUM ada placeholder {maps}. Bila
 * yang tersimpan persis ini (owner pernah menyimpan pengaturan
 * tanpa mengubah template siap), perlakukan sebagai bawaan supaya
 * ikut memakai template baru ber-{maps}. Template yang sudah diubah
 * owner tidak disentuh.
 */
const FONNTE_DEFAULT_TEMPLATE_SIAP_TANPA_MAPS = [
  "Halo {nama}, pesanan kamu sudah siap!",
  "",
  "Nomor antrian: {antrian}",
  "{items}",
  "Total: {total}",
  "",
  "Silakan ambil di kasir dengan menyebutkan nomor antrian {antrian}. Terima kasih!",
].join("\n");

/**
 * Template bawaan diterima + siap SEBELUM ada placeholder
 * {catatan} (siap versi ini sudah ber-{maps}). Pola sama seperti
 * FONNTE_DEFAULT_TEMPLATE_SIAP_TANPA_MAPS di atas: yang tersimpan
 * persis bawaan lama diperlakukan sebagai bawaan supaya ikut
 * template baru ber-{catatan}; ubahan owner tidak disentuh.
 */
const FONNTE_DEFAULT_TEMPLATE_DITERIMA_TANPA_CATATAN = [
  "Halo {nama}, pesanan kamu sudah kami terima.",
  "",
  "Nomor antrian: {antrian}",
  "{items}",
  "Total: {total}",
  "Pembayaran: {metode}",
  "",
  "Mohon menunggu, pesananmu sedang kami siapkan. Kami kabari lagi lewat WhatsApp ini kalau sudah siap diambil. Terima kasih!",
].join("\n");

const FONNTE_DEFAULT_TEMPLATE_SIAP_TANPA_CATATAN = [
  "Halo {nama}, pesanan kamu sudah siap!",
  "",
  "Nomor antrian: {antrian}",
  "{items}",
  "Total: {total}",
  "",
  "Silakan ambil di kasir dengan menyebutkan nomor antrian {antrian}.",
  "Petunjuk arah ke resto: {maps}",
  "",
  "Terima kasih!",
].join("\n");

/** Template lama tunggal = template tahap diterima (kompatibilitas). */
export const FONNTE_DEFAULT_TEMPLATE = FONNTE_DEFAULT_TEMPLATES.diterima;

export interface FonnteSettings {
  companyId: string;
  token: string;
  enabled: boolean;
  templates: FonnteTemplates;
  /** Alias templates.diterima untuk klien lama. */
  template: string;
}

interface FonnteRow {
  companyId: string;
  token: string | null;
  enabled: number;
  template: string | null;
  templateTerkirim: string | null;
  templateDiterima: string | null;
  templateDitolak: string | null;
  templateSiap: string | null;
  templateLunasDiserahkan: string | null;
}

const TEMPLATE_COLUMNS: Record<SelfOrderWaStage, string> = {
  terkirim: "templateTerkirim",
  diterima: "templateDiterima",
  ditolak: "templateDitolak",
  siap: "templateSiap",
  lunasDiserahkan: "templateLunasDiserahkan",
};

let ensurePromise: Promise<void> | null = null;
export function ensureFonnteTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "fonnte_settings" (
          "companyId" TEXT NOT NULL PRIMARY KEY,
          "token" TEXT,
          "enabled" INTEGER NOT NULL DEFAULT 0,
          "template" TEXT,
          "templateTerkirim" TEXT,
          "templateDiterima" TEXT,
          "templateDitolak" TEXT,
          "templateSiap" TEXT,
          "templateLunasDiserahkan" TEXT,
          "updatedAt" TEXT NOT NULL
        )`
      );
      // Kolom template per tahap untuk tabel lama (template tunggal).
      const cols = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
        `PRAGMA table_info("fonnte_settings")`
      );
      const names = new Set(cols.map((c: { name: string }) => c.name));
      for (const column of Object.values(TEMPLATE_COLUMNS)) {
        if (!names.has(column)) {
          await prisma.$executeRawUnsafe(
            `ALTER TABLE "fonnte_settings" ADD COLUMN "${column}" TEXT`
          );
        }
      }
    })().catch((err: unknown) => {
      // Cooldown 60 dtk: DDL yang gagal tidak diulang tiap request
      // (polling klien lama bisa jadi badai query). Promise gagal
      // tetap ter-cache selama cooldown, lalu dicoba lagi.
      setTimeout(() => { ensurePromise = null; }, 60_000);
      throw err;
    });
  }
  return ensurePromise;
}

function templatesFromRow(row: FonnteRow | null): FonnteTemplates {
  // Template tunggal lama yang sudah diedit owner dipakai sebagai
  // template diterima sampai owner menyimpan template per tahap.
  const storedDiterima = row?.templateDiterima || row?.template;
  return {
    terkirim: row?.templateTerkirim || FONNTE_DEFAULT_TEMPLATES.terkirim,
    diterima:
      !storedDiterima ||
      storedDiterima === FONNTE_DEFAULT_TEMPLATE_DITERIMA_TANPA_CATATAN ||
      storedDiterima === FONNTE_DEFAULT_TEMPLATES_TANPA_TRACKING.diterima
        ? FONNTE_DEFAULT_TEMPLATES.diterima
        : storedDiterima,
    ditolak:
      !row?.templateDitolak ||
      row.templateDitolak === FONNTE_DEFAULT_TEMPLATES_TANPA_TRACKING.ditolak
        ? FONNTE_DEFAULT_TEMPLATES.ditolak
        : row.templateDitolak,
    siap:
      !row?.templateSiap ||
      row.templateSiap === FONNTE_DEFAULT_TEMPLATE_SIAP_TANPA_MAPS ||
      row.templateSiap === FONNTE_DEFAULT_TEMPLATE_SIAP_TANPA_CATATAN ||
      row.templateSiap === FONNTE_DEFAULT_TEMPLATES_TANPA_TRACKING.siap
        ? FONNTE_DEFAULT_TEMPLATES.siap
        : row.templateSiap,
    lunasDiserahkan:
      !row?.templateLunasDiserahkan ||
      row.templateLunasDiserahkan ===
        FONNTE_DEFAULT_TEMPLATES_TANPA_TRACKING.lunasDiserahkan
        ? FONNTE_DEFAULT_TEMPLATES.lunasDiserahkan
        : row.templateLunasDiserahkan,
  };
}

export async function getFonnteSettings(
  companyId: string
): Promise<FonnteSettings | null> {
  await ensureFonnteTable();
  const rows = await prisma.$queryRawUnsafe<FonnteRow[]>(
    `SELECT "companyId", "token", "enabled", "template", "templateTerkirim", "templateDiterima",
            "templateDitolak", "templateSiap", "templateLunasDiserahkan"
     FROM "fonnte_settings" WHERE "companyId" = ?`,
    companyId
  );
  if (!rows[0]) return null;
  const templates = templatesFromRow(rows[0]);
  return {
    companyId: rows[0].companyId,
    token: rows[0].token ?? "",
    enabled: Number(rows[0].enabled) === 1,
    templates,
    template: templates.diterima,
  };
}

export async function saveFonnteSettings(input: {
  companyId: string;
  /** Undefined = token lama dipertahankan; string kosong = hapus token. */
  token?: string;
  enabled: boolean;
  /** Template per tahap; tahap yang tidak dikirim/kosong = default. */
  templates?: Partial<FonnteTemplates>;
  /** Legacy: template tunggal diperlakukan sebagai template diterima. */
  template?: string;
}): Promise<FonnteSettings> {
  await ensureFonnteTable();
  const existing = await getFonnteSettings(input.companyId);
  const token = input.token === undefined ? (existing?.token ?? "") : input.token.trim();
  const merged: Partial<FonnteTemplates> = {
    ...(existing?.templates ?? {}),
    ...(input.templates ?? {}),
  };
  if (input.template !== undefined && input.templates?.diterima === undefined) {
    merged.diterima = input.template;
  }
  const templates = {} as FonnteTemplates;
  for (const stage of SELF_ORDER_WA_STAGES) {
    templates[stage] = merged[stage]?.trim() || FONNTE_DEFAULT_TEMPLATES[stage];
  }
  // Simpan ulang tanpa perubahan tidak menulis apa pun (hemat
  // rows-written D1): token/enabled/template hasil merge sama
  // persis dengan yang tersimpan.
  if (
    existing &&
    existing.token === token &&
    existing.enabled === input.enabled &&
    SELF_ORDER_WA_STAGES.every((stage) => existing.templates[stage] === templates[stage])
  ) {
    return existing;
  }
  await prisma.$executeRawUnsafe(
    `INSERT INTO "fonnte_settings"
       ("companyId", "token", "enabled", "template", "templateTerkirim", "templateDiterima",
        "templateDitolak", "templateSiap", "templateLunasDiserahkan", "updatedAt")
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT("companyId") DO UPDATE SET
       "token" = excluded."token",
       "enabled" = excluded."enabled",
       "template" = excluded."template",
       "templateTerkirim" = excluded."templateTerkirim",
       "templateDiterima" = excluded."templateDiterima",
       "templateDitolak" = excluded."templateDitolak",
       "templateSiap" = excluded."templateSiap",
       "templateLunasDiserahkan" = excluded."templateLunasDiserahkan",
       "updatedAt" = excluded."updatedAt"`,
    input.companyId,
    token || null,
    input.enabled ? 1 : 0,
    templates.diterima,
    templates.terkirim,
    templates.diterima,
    templates.ditolak,
    templates.siap,
    templates.lunasDiserahkan,
    new Date().toISOString()
  );
  return {
    companyId: input.companyId,
    token,
    enabled: input.enabled,
    templates,
    template: templates.diterima,
  };
}

/** 0812… / +62812… / 62812… → 62812… ; null bila tidak valid. */
export function normalizeWhatsAppNumber(raw: string): string | null {
  if (!isValidIndonesianPhone(raw)) return null;
  const digits = raw.trim().replace(/[\s-]/g, "").replace(/^\+/, "");
  if (digits.startsWith("08")) return `62${digits.slice(1)}`;
  return digits; // sudah 628…
}

function formatRupiah(value: number): string {
  return `Rp ${Math.round(value || 0).toLocaleString("id-ID")}`;
}

/**
 * Render template satu tahap. `mapsUrl` = link Google Maps resto
 * ter-resolve (isian owner / fallback pencarian) untuk placeholder
 * {maps}; kosong = baris ber-{maps} dibuang, sama seperti {alasan}
 * dan {catatan} (catatan global pelanggan, kosong = barisnya
 * dibuang). Template lama tanpa placeholder itu tidak berubah.
 */
export function renderFonnteTemplate(
  template: string,
  order: SelfOrder,
  mapsUrl = "",
  trackingUrl = ""
): string {
  const items = order.items
    .map((it) => {
      const variant = it.variantsLabel ? ` (${it.variantsLabel})` : "";
      const note = it.note ? ` — ${it.note}` : "";
      return `- ${it.qty}x ${it.name}${variant}${note}`;
    })
    .join("\n");
  const values: Record<string, string> = {
    nama: order.customerName,
    antrian: `#${order.queueNo}`,
    total: formatRupiah(order.total),
    // QRIS di muka sudah lunas saat kasir menerima; KASIR dibayar
    // di kasir saat pesanan siap diserahkan.
    metode:
      order.paymentMethod === "QRIS"
        ? "QRIS (sudah dibayar lunas)"
        : "Bayar di kasir",
    items,
    alasan: order.rejectReason?.trim() ?? "",
    maps: mapsUrl.trim(),
    catatan: order.customerNote?.trim() ?? "",
    tracking: trackingUrl.trim(),
  };
  // Tanpa alasan / tanpa link maps / tanpa catatan, baris
  // ber-placeholder itu dibuang seluruhnya supaya pesan tidak
  // menggantung.
  const source = template
    .split("\n")
    .filter(
      (line) =>
        (values.alasan || !line.includes("{alasan}")) &&
        (values.maps || !line.includes("{maps}")) &&
        (values.catatan || !line.includes("{catatan}")) &&
        (values.tracking || !line.includes("{tracking}"))
    )
    .join("\n");
  return source.replace(
    /\{(nama|antrian|total|metode|items|alasan|maps|catatan|tracking)\}/g,
    (_, key: string) => values[key] ?? ""
  );
}

/** Kirim satu pesan via Fonnte. Melempar Error dengan pesan yang bisa ditampilkan. */
export async function sendFonnteMessage(
  token: string,
  targetPhone: string,
  message: string
): Promise<void> {
  const target = normalizeWhatsAppNumber(targetPhone);
  if (!target) throw new Error("Nomor telepon pelanggan tidak valid untuk WhatsApp.");
  if (!token.trim()) throw new Error("Token Fonnte belum diisi.");

  const form = new FormData();
  form.append("target", target);
  form.append("message", message);
  form.append("countryCode", "62");

  let res: Response;
  try {
    res = await fetch("https://api.fonnte.com/send", {
      method: "POST",
      headers: { Authorization: token.trim() },
      body: form,
    });
  } catch {
    throw new Error("Tidak bisa menghubungi server Fonnte.");
  }
  const data = (await res.json().catch(() => null)) as
    | { status?: boolean; reason?: string; detail?: string }
    | null;
  if (!res.ok || !data || data.status !== true) {
    const reason = data?.reason || data?.detail || `HTTP ${res.status}`;
    throw new Error(`Fonnte menolak kiriman: ${reason}`);
  }
}

/** Status pesanan minimum agar tahap WA ini boleh dikirim. */
const STAGE_ELIGIBLE_STATUSES: Record<SelfOrderWaStage, string[]> = {
  terkirim: ["MENUNGGU_KONFIRMASI", "DITERIMA", "SIAP", "SELESAI", "DITOLAK"],
  diterima: ["DITERIMA", "SIAP", "SELESAI"],
  ditolak: ["DITOLAK"],
  siap: ["SIAP", "SELESAI"],
  lunasDiserahkan: ["SELESAI"],
};

export function isWaStageEligible(order: SelfOrder, stage: SelfOrderWaStage): boolean {
  return STAGE_ELIGIBLE_STATUSES[stage].includes(order.status);
}

/**
 * Kirim WA satu tahap untuk pesanan. Idempoten per tahap: klaim
 * atomik di waLog (tahap belum ada -> "MENGIRIM"); kirim ulang
 * manual (`force`) hanya boleh setelah tahap itu GAGAL (atau belum
 * pernah dicoba, mis. Fonnte baru diaktifkan). Tahap yang sudah
 * TERKIRIM/MENGIRIM tidak dikirim lagi. Kegagalan dicatat di
 * waLog tahap itu, tidak melempar — transisi status tidak gagal.
 */
export async function sendSelfOrderStageWhatsApp(input: {
  companyId: string;
  order: SelfOrder;
  stage: SelfOrderWaStage;
  force?: boolean;
  /** Origin situs dari permintaan kasir (mis. https://www.geprekary.com)
   *  untuk link {tracking}; kosong = baris {tracking} dibuang. */
  origin?: string | null;
}): Promise<{ wa: SelfOrderWaLog; entry: SelfOrderWaLogEntry | null }> {
  const { companyId, order, stage } = input;
  await ensureSelfOrderTable();

  const currentEntry = order.wa[stage] ?? null;
  if (!isWaStageEligible(order, stage)) {
    return { wa: order.wa, entry: currentEntry };
  }
  if (currentEntry?.status === "TERKIRIM" || currentEntry?.status === "MENGIRIM") {
    return { wa: order.wa, entry: currentEntry };
  }

  const settings = await getFonnteSettings(companyId).catch(() => null);
  if (!settings || !settings.enabled || !settings.token) {
    return { wa: order.wa, entry: currentEntry };
  }

  // Klaim atomik per tahap lewat JSON1: hanya menang bila tahap ini
  // belum pernah dicoba, atau (kirim ulang manual) percobaan
  // terakhirnya GAGAL. `stage` dari whitelist SELF_ORDER_WA_STAGES.
  const claimEntry: SelfOrderWaLogEntry = {
    status: "MENGIRIM",
    error: null,
    at: new Date().toISOString(),
  };
  const claimable = input.force
    ? `(json_extract(COALESCE("waLog", '{}'), '$.${stage}.status') IS NULL
        OR json_extract(COALESCE("waLog", '{}'), '$.${stage}.status') = 'GAGAL')`
    : `(json_extract(COALESCE("waLog", '{}'), '$.${stage}.status') IS NULL)`;
  const mirrorClaim =
    stage === "lunasDiserahkan" ? `, "waStatus" = 'MENGIRIM', "waError" = NULL` : "";
  const claimed = await prisma.$executeRawUnsafe(
    `UPDATE "self_orders"
     SET "waLog" = json_set(COALESCE("waLog", '{}'), '$.${stage}', json(?)),
         "updatedAt" = ?${mirrorClaim}
     WHERE "id" = ? AND "companyId" = ? AND ${claimable}`,
    JSON.stringify(claimEntry),
    claimEntry.at,
    order.id,
    companyId
  );
  if (claimed === 0) {
    const fresh = await getSelfOrderById(companyId, order.id).catch(() => null);
    const wa = fresh?.wa ?? order.wa;
    return { wa, entry: wa[stage] ?? null };
  }

  let finalEntry: SelfOrderWaLogEntry;
  try {
    // Placeholder {maps}: link Google Maps yang sama dengan tombol
    // Petunjuk Arah pelanggan. Gagal resolve = "" (barisnya dibuang
    // render), kiriman WA tetap jalan.
    let mapsUrl = "";
    if (settings.templates[stage].includes("{maps}")) {
      const company = (await prisma.company
        .findUnique({
          where: { id: companyId },
          select: { name: true, address: true },
        })
        .catch(() => null)) as { name: string; address: string | null } | null;
      if (company) {
        mapsUrl = (
          await getResolvedSelfOrderLocation({
            companyId,
            companyName: company.name,
            companyAddress: company.address,
          }).catch(() => null)
        )?.mapsUrl ?? "";
      }
    }
    // Placeholder {tracking}: link halaman tracking pelanggan.
    // Token dibuat/di-backfill di sini supaya pesanan lama pun punya
    // link; origin mengikuti host permintaan kasir, tidak hardcode.
    let trackingUrl = "";
    const origin = input.origin?.trim().replace(/\/+$/, "") ?? "";
    if (origin && settings.templates[stage].includes("{tracking}")) {
      const withToken = await ensureSelfOrderTrackingToken(order).catch(() => order);
      if (withToken.trackingToken) {
        trackingUrl = `${origin}/tracking/${withToken.trackingToken}`;
      }
    }
    const message = renderFonnteTemplate(
      settings.templates[stage],
      order,
      mapsUrl,
      trackingUrl
    );
    await sendFonnteMessage(settings.token, order.customerPhone, message);
    finalEntry = { status: "TERKIRIM", error: null, at: new Date().toISOString() };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal mengirim WhatsApp.";
    finalEntry = {
      status: "GAGAL",
      error: message.slice(0, 300),
      at: new Date().toISOString(),
    };
  }
  const mirrorFinal =
    stage === "lunasDiserahkan" ? `, "waStatus" = ?, "waError" = ?` : "";
  const params: unknown[] = [JSON.stringify(finalEntry), finalEntry.at];
  if (stage === "lunasDiserahkan") params.push(finalEntry.status, finalEntry.error);
  params.push(order.id, companyId);
  await prisma
    .$executeRawUnsafe(
      `UPDATE "self_orders"
       SET "waLog" = json_set(COALESCE("waLog", '{}'), '$.${stage}', json(?)),
           "updatedAt" = ?${mirrorFinal}
       WHERE "id" = ? AND "companyId" = ?`,
      ...params
    )
    .catch(() => undefined);

  return { wa: { ...order.wa, [stage]: finalEntry }, entry: finalEntry };
}

/** Legacy: WA tahap akhir (lunasDiserahkan) untuk pemanggil lama. */
export async function sendSelfOrderWhatsApp(input: {
  companyId: string;
  order: SelfOrder;
  force?: boolean;
}): Promise<{ waStatus: string | null; waError: string | null }> {
  const { entry } = await sendSelfOrderStageWhatsApp({
    ...input,
    stage: "lunasDiserahkan",
  });
  return { waStatus: entry?.status ?? null, waError: entry?.error ?? null };
}
