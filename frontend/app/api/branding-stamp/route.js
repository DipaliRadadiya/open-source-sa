import { getBranding } from "@/lib/branding/get-branding";
import { brandingStamp } from "@/lib/branding/stamp";

export const dynamic = "force-dynamic";

export async function GET() {
  const stamp = brandingStamp(await getBranding());
  return Response.json({ stamp }, { headers: { "Cache-Control": "no-store" } });
}
