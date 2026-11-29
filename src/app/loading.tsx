import { AppShell } from "@/components/AppShell";
import { AppLoadingContent } from "@/components/AppLoadingContent";

export default function Loading() {
  return (
    <AppShell companyName="KASKU" userName="Memuat" isDemo={false} isOwner={false}>
      <AppLoadingContent />
    </AppShell>
  );
}
