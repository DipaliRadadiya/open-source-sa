import { apiMessage } from "@/lib/api/error-message";
import { testDestination, testDestinationDetails } from "@/lib/api/storage";
import { storageTestResponseSchema } from "@/lib/schemas/storage";

// The endpoint returns 200 either way; read test.success.
export async function probeDestination(id, fallbackMessage, notRunMessage = fallbackMessage) {
  try {
    const { data } = await testDestination(id);
    const parsed = storageTestResponseSchema.safeParse(data);
    if (!parsed.success) return { ok: false, message: fallbackMessage };

    const { success, message, latency_ms: latency } = parsed.data.test;
    return { ok: success, message: message || fallbackMessage, latency };
  } catch (error) {
    return { ok: false, notRun: true, message: apiMessage(error, notRunMessage) };
  }
}

// The same verdict for details not added yet. A 422 is rethrown so the form can put it on its fields.
export async function probeDetails(payload, fallbackMessage, notRunMessage = fallbackMessage) {
  try {
    const { data } = await testDestinationDetails(payload);
    const parsed = storageTestResponseSchema.safeParse(data);
    if (!parsed.success) return { ok: false, notRun: true, message: notRunMessage };

    const { success, message, latency_ms: latency } = parsed.data.test;
    return { ok: success, message: message || fallbackMessage, latency };
  } catch (error) {
    if (error?.response?.status === 422) throw error;
    return { ok: false, notRun: true, message: apiMessage(error, notRunMessage) };
  }
}
