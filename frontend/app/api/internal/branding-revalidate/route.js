import { revalidateTag } from "next/cache";
import { isAuthorizedRevalidate } from "@/lib/branding/revalidate-auth";

export const dynamic = "force-dynamic";

const notFound = () => new Response(null, { status: 404 });

// Called by the panel backend on the same server after it stores new branding from Central.
export function POST(request) {
  if (!isAuthorizedRevalidate(request.headers, process.env.BRANDING_REVALIDATE_SECRET)) return notFound();

  // expire 0: the next page load fetches the new branding instead of being served the old copy once more.
  revalidateTag("branding", { expire: 0 });
  return new Response(null, { status: 204 });
}

export { notFound as GET, notFound as PUT, notFound as PATCH, notFound as DELETE, notFound as OPTIONS };
