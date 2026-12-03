import type { Metadata } from "next";
import { IdentityView } from "@/views/identity";

export const metadata: Metadata = { title: "Your identity" };

export default function Page() {
  return <IdentityView />;
}
