import { getBasicInfo } from "@/lib/basic-info/get-basic-info";

// The current path isn't available in the request headers here.
export async function signedOutPath() {
  const { registration_open: registrationOpen } = await getBasicInfo();
  return registrationOpen ? "/register" : "/login";
}
