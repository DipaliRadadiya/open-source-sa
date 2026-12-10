import { CentralSignIn } from "@/components/forms/central-sign-in";

export const dynamic = "force-dynamic";

// Central's "Open panel" lands here with a one-time code in the URL fragment.
export default function MagicLoginPage() {
  return <CentralSignIn />;
}
