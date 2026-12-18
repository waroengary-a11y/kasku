import { redirect } from "next/navigation";

// Dashboard resmi di /home; /beranda hanya pengalihan.
export default function BerandaRedirectPage() {
  redirect("/home");
}
