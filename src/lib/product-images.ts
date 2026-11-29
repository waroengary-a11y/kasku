import { getCloudflareContext } from "@opennextjs/cloudflare";

export async function getProductImagesBucket(): Promise<ProductImagesBinding | null> {
  try {
    const context = await getCloudflareContext({ async: true });
    return context.env.PRODUCT_IMAGES ?? null;
  } catch {
    return null;
  }
}

export function imageContentType(file: File) {
  const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
  return allowed.has(file.type) ? file.type : null;
}
