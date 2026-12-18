"use client";

import { NextIntlClientProvider } from "next-intl";
import { getMessageFallback, onError } from "@/i18n/message-fallback";

// Import the fallback callbacks here because React can't serialize them as props.
export function IntlProvider({ locale, messages, children }) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messages}
      getMessageFallback={getMessageFallback}
      onError={onError}
    >
      {children}
    </NextIntlClientProvider>
  );
}
