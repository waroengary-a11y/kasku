import { TrackingClient } from "@/components/TrackingClient";

// Shell statis tracking: _redirects me-rewrite /tracking/[token]
// ke halaman ini (URL browser tidak berubah), TrackingClient
// membaca token dari URL lalu fetch
// GET /api/self-order/tracking/[token] ke Worker (same-origin).
export default function TrackingShellPage() {
  return <TrackingClient />;
}
