import { mock } from "node:test";
import { createTranslator } from "use-intl";
import messages from "@/messages/en.json";

export const getTranslations = async (namespace) => createTranslator({ locale: "en", messages, namespace });
export const getCurrentUser = mock.fn(async () => ({ is_admin: false }));
export const getServerCapabilities = async () => ({ servingProfiles: ["docker"] });
