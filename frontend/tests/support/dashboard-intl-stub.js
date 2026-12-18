import { createFormatter, createTranslator } from "use-intl";
import messages from "../../messages/en.json";

const config = { locale: "en", timeZone: "UTC" };

export const getLocale = async () => config.locale;
export const getFormatter = async () => createFormatter(config);
export const getTranslations = async (namespace) => createTranslator({ ...config, messages, namespace });
