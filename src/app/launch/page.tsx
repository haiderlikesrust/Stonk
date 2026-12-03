import type { Metadata } from "next";
import { LaunchView } from "@/views/launch";

export const metadata: Metadata = { title: "Launch" };

export default function Page() {
  return <LaunchView />;
}
