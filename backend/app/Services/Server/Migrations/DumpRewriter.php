<?php

namespace App\Services\Server\Migrations;

use App\Exceptions\Server\MigrationFailed;

/**
 * Adapts a MySQL/MariaDB dump to the engine it is imported into, streamed line by line (a dump
 * can be bigger than PHP's memory).
 *
 * Always:
 *  - `DEFINER=…` clauses are dropped, so views, triggers and routines are owned by the site's own
 *    database user (the source's user does not exist here, and only SUPER may name another).
 *  - GTID and binlog statements (`SET @@GLOBAL.GTID_PURGED`, `SET @@SESSION.SQL_LOG_BIN`) are
 *    dropped: they need SUPER and mean nothing on another server.
 *
 * MySQL → MariaDB (MariaDB before 11.4.5 does not know MySQL 8's UCA 9.0.0 collations):
 *  - `utf8mb4_0900_*` → `utf8mb4_unicode_520_ci` (closest collation both know: case- and
 *    accent-insensitive UCA); the case-sensitive ones (`_0900_bin`, `_0900_as_cs`) →
 *    `utf8mb4_bin`, so a unique key that told `A` from `a` still does.
 *  - MySQL-only version comments (`/*!80016 … *\/`, e.g. `DEFAULT ENCRYPTION='N'`) are removed: MariaDB
 *    reads the five-digit 8.0.x version as older than its own and would run them.
 *
 * MariaDB → MySQL:
 *  - The sandbox line of newer mariadb-dump (`/*M!999999\- enable the sandbox mode *\/`) is removed.
 *  - MariaDB's six-digit version comments (`/*!100616 SET @OLD_NOTE_VERBOSITY… *\/`) are removed:
 *    MySQL reads only five digits and would run "6 SET …".
 *  - `utf8mb4_uca1400_*` (MariaDB 11) → `utf8mb4_0900_ai_ci`; `utf8mb3_uca1400_*` →
 *    `utf8mb3_general_ci`.
 */
class DumpRewriter
{
    /**
     * @return array{lines: int, changed: int}
     */
    public function rewrite(string $from, string $to, string $sourceEngine, string $targetEngine): array
    {
        $in = @fopen($from, 'rb');
        $out = @fopen($to, 'wb');

        if ($in === false || $out === false) {
            throw new MigrationFailed('dump_unreadable_local');
        }

        @chmod($to, 0600);

        $lines = 0;
        $changed = 0;
        $skipping = false;

        try {
            while (($line = fgets($in)) !== false) {
                $lines++;

                // A multi-line `SET @@GLOBAL.GTID_PURGED=/*!80000 '+'*/ '…',\n'…';` ends at its `;`.
                if ($skipping) {
                    $changed++;
                    $skipping = ! str_ends_with(rtrim($line), ';');

                    continue;
                }

                if (preg_match('/^SET @@GLOBAL\.GTID_PURGED/i', $line) === 1) {
                    $changed++;
                    $skipping = ! str_ends_with(rtrim($line), ';');

                    continue;
                }

                $rewritten = $this->line($line, $sourceEngine, $targetEngine);

                if ($rewritten !== $line) {
                    $changed++;
                }

                if ($rewritten !== '' && fwrite($out, $rewritten) === false) {
                    throw new MigrationFailed('target_disk_full');
                }
            }
        } finally {
            fclose($in);
            fclose($out);
        }

        return ['lines' => $lines, 'changed' => $changed];
    }

    /** One line of the dump, adapted ('' drops it). */
    public function line(string $line, string $sourceEngine, string $targetEngine): string
    {
        // Data is never rewritten: a row is one `INSERT` line (mysqldump escapes newlines inside
        // values), and a post that mentions `DEFINER=` or a collation must arrive as written — an
        // edit inside a serialized PHP value would also break its length prefix. The clauses this
        // class removes only ever stand in DDL and comment lines, as ImportSanitizer assumes too.
        if (preg_match('/^(INSERT|REPLACE)\s/i', $line) === 1) {
            return $line;
        }

        if (preg_match('/^SET @@SESSION\.SQL_LOG_BIN\s*=/i', $line) === 1
            || preg_match('/^SET @MYSQLDUMP_TEMP_LOG_BIN\s*=/i', $line) === 1) {
            return '';
        }

        // `/*!50013 DEFINER=`u`@`h` SQL SECURITY DEFINER */` (views), `/*!50017 DEFINER=… */`
        // (triggers), `CREATE DEFINER=… PROCEDURE/FUNCTION/EVENT`.
        $line = (string) preg_replace('/\/\*!5001[37] DEFINER=`(?:[^`]|``)*`@`(?:[^`]|``)*`\s*\*\/\s?/', '', $line);
        $line = (string) preg_replace('/\/\*!50013 DEFINER=`(?:[^`]|``)*`@`(?:[^`]|``)*` (SQL SECURITY \w+) \*\//', '/*!50013 $1 */', $line);
        $line = (string) preg_replace('/\bDEFINER=`(?:[^`]|``)*`@`(?:[^`]|``)*`\s?/', '', $line);
        $line = (string) preg_replace("/\\bDEFINER='(?:[^']|'')*'@'(?:[^']|'')*'\\s?/", '', $line);

        if ($targetEngine === 'mariadb' && $sourceEngine === 'mysql') {
            // Case-sensitive stays case-sensitive: `_as_cs` (and `_bin`) → `utf8mb4_bin`.
            $line = (string) preg_replace('/\butf8mb4_(?:[a-z]{2}_)?0900_(?:bin|as_cs)\b/', 'utf8mb4_bin', $line);
            $line = (string) preg_replace('/\butf8mb4_0900_\w+\b/', 'utf8mb4_unicode_520_ci', $line);
            $line = (string) preg_replace('/\butf8mb4_[a-z]{2}_0900_\w+\b/', 'utf8mb4_unicode_520_ci', $line);
            $line = (string) preg_replace('/\/\*!80\d{3}\s[^*]*\*\/\s?/', '', $line);
        }

        if ($targetEngine === 'mysql' && $sourceEngine === 'mariadb') {
            if (str_starts_with($line, '/*M!999999')) {
                return '';
            }

            // A whole-statement six-digit comment (`/*!100616 SET … */;`) goes with its line; an
            // inline one (`/*!100100 … */`) only itself.
            if (preg_match('/^\/\*!\d{6}\s.*\*\/;\s*$/', $line) === 1) {
                return '';
            }

            $line = (string) preg_replace('/\/\*!\d{6}\s[^*]*\*\/\s?/', '', $line);
            $line = (string) preg_replace('/\butf8mb4_uca1400_\w+\b/', 'utf8mb4_0900_ai_ci', $line);
            $line = (string) preg_replace('/\butf8mb3_uca1400_\w+\b/', 'utf8mb3_general_ci', $line);
        }

        return $line;
    }
}
