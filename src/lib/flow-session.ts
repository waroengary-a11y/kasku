import { getSession, type AuthSession } from "@/lib/auth";
import { hasPagePermission } from "@/lib/permissions";
import { FLOW_CONFIG, isFlowKind, type FlowKind } from "@/lib/document-flow-core";

// Sesi + izin dokumen alur: sales untuk penjualan, purchases untuk
// pembelian — sama dengan gerbang halaman/bootstrap modulnya.
export type FlowSessionResult =
  | { kind: FlowKind; session: AuthSession }
  | { error: string; status: 401 | 403 | 404 };

export async function flowSession(kindParam: string): Promise<FlowSessionResult> {
  if (!isFlowKind(kindParam)) return { error: "Jenis dokumen tidak dikenal.", status: 404 as const };
  const kind = kindParam as FlowKind;
  const session = await getSession();
  if (!session) return { error: "Unauthorized", status: 401 as const };
  const permission = FLOW_CONFIG[kind].module === "penjualan" ? "sales" : "purchases";
  if (session.roleName !== "Owner" && !hasPagePermission(session.permissions, permission)) {
    return { error: "Tidak memiliki akses halaman ini.", status: 403 as const };
  }
  return { kind, session };
}
