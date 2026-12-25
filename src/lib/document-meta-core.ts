// Tipe meta dokumen (client-safe, tanpa prisma).

export interface DocumentMeta {
  email: string | null;
  warehouseId: string | null;
  warehouseName: string | null;
  salespersonId: string | null;
  salespersonName: string | null;
  shippingAddress: string | null;
  shippingCourier: string | null;
  attachmentName: string | null;
  itemTags: string[];
}

export const EMPTY_META: DocumentMeta = {
  email: null,
  warehouseId: null,
  warehouseName: null,
  salespersonId: null,
  salespersonName: null,
  shippingAddress: null,
  shippingCourier: null,
  attachmentName: null,
  itemTags: [],
};

