<?php

namespace App\Services\Server\Migrations;

use App\Models\Application;

/**
 * The source site's folders in a moved value (a PHP setting, a cron command, a worker's folder)
 * become the target's: `/home/a/shop/x` → `/home/b/shop-2/x`.
 *
 * Whole path prefixes only (`/home/a` never touches `/home/ab`), and in one pass, so a path that
 * was just moved is never moved again (the target's root can start with the source's home).
 */
final class SitePaths
{
    /**
     * Source folder → target folder, the longest first so the site's root wins over its home.
     *
     * @param  array<string, mixed>  $source  the facts file's `paths` (`root`, `home`)
     * @return array<string, string>
     */
    public static function moves(array $source, Application $target): array
    {
        $pairs = [
            [(string) ($source['root'] ?? ''), rescue(fn () => $target->rootPath(), '', false)],
            [(string) ($source['home'] ?? ''), (string) $target->systemUser?->home_path],
        ];

        $moves = [];

        foreach ($pairs as [$from, $to]) {
            $from = rtrim($from, '/');
            $to = rtrim((string) $to, '/');

            if ($from !== '' && $to !== '' && $from !== $to && str_starts_with($from, '/') && ! array_key_exists($from, $moves)) {
                $moves[$from] = $to;
            }
        }

        uksort($moves, fn (string $a, string $b) => strlen($b) <=> strlen($a));

        return $moves;
    }

    /**
     * @param  array<string, string>  $moves  from {@see moves()}
     */
    public static function move(string $value, array $moves): string
    {
        if ($moves === []) {
            return $value;
        }

        $alternatives = implode('|', array_map(fn (string $from) => preg_quote($from, '#'), array_keys($moves)));

        return (string) preg_replace_callback(
            '#(?<![A-Za-z0-9._/-])(?:'.$alternatives.')(?=$|[/:\s,;"\'])#m',
            fn (array $match) => $moves[$match[0]],
            $value,
        );
    }
}
