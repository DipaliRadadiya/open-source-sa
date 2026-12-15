<?php

namespace App\Support;

use Illuminate\Support\Facades\App;

/**
 * A message rendered once in every locale the panel speaks, for text that is only available as an
 * already-translated string at the moment it is produced (a validation message from another
 * screen's rules) but is read later, by someone whose language is not known yet (a migration
 * warning Central polls for).
 *
 * Stored as `['en' => …, 'de' => …]`; {@see pick()} chooses the reader's.
 */
final class LocalizedText
{
    /**
     * @param  callable(): string  $render  called once per locale, with that locale active
     * @return array<string, string>
     */
    public static function capture(callable $render): array
    {
        $current = App::getLocale();
        $texts = [];

        try {
            foreach ((array) config('app.available_locales', ['en']) as $locale) {
                App::setLocale($locale);
                $texts[$locale] = (string) $render();
            }
        } finally {
            App::setLocale($current);
        }

        return $texts;
    }

    /**
     * The reader's text: their locale, else English, else whatever there is. A plain string (stored
     * before this existed, or never translated) is returned as it is.
     */
    public static function pick(mixed $value): string
    {
        if (! is_array($value)) {
            return (string) $value;
        }

        return (string) ($value[App::getLocale()] ?? $value['en'] ?? reset($value) ?: '');
    }
}
