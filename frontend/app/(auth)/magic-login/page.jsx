import { CentralSignIn } from "@/components/forms/central-sign-in";

export const dynamic = "force-dynamic";

// Central passes the one-time sign-in code in the URL fragment.
export default function MagicLoginPage() {
  return <CentralSignIn />;
}
