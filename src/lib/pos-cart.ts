// Kunci baris keranjang POS: produk + kombinasi variasi + catatan.
// Kombinasi sama (urutan pilihan apa pun) dan catatan sama (abaikan
// besar-kecil/spasi berlebih) menggabung qty; variasi atau catatan
// beda menjadi baris terpisah. Dipakai mobile + desktop sama persis.
export function normalizeItemNote(note?: string | null): string | undefined {
  const cleaned = (note ?? "").trim().replace(/\s+/g, " ");
  return cleaned || undefined;
}

export function buildVariantCartKey(
  productId: string,
  optionIds: string[],
  note?: string | null
): string {
  const sortedIds = [...optionIds].sort().join(",");
  const base = sortedIds ? `${productId}__${sortedIds}` : productId;
  const itemNote = normalizeItemNote(note);
  return itemNote
    ? `${base}__note:${encodeURIComponent(itemNote.toLowerCase())}`
    : base;
}

// Pilihan tersimpan di baris keranjang -> state popup per grup, agar
// tombol + membuka popup dengan pilihan lama terisi.
export function selectionsFromOptionIds(
  groups: { id: string; options: { id: string }[] }[],
  optionIds: string[] | undefined
): Record<string, string[]> {
  const wanted = new Set(optionIds ?? []);
  const selections: Record<string, string[]> = {};
  for (const g of groups) {
    const picked = g.options.filter((o) => wanted.has(o.id)).map((o) => o.id);
    if (picked.length > 0) selections[g.id] = picked;
  }
  return selections;
}
