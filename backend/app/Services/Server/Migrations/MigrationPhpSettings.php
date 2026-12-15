<?php

namespace App\Services\Server\Migrations;

use App\Actions\Server\Application\SavePhpSettings;
use App\Exceptions\Server\PhpSettingsRefused;
use App\Http\Requests\Server\Application\SavePhpSettingsRequest;
use App\Models\Application;
use App\Models\SiteMigration;
use App\Support\LocalizedText;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * A site's PHP settings, carried from the SOURCE panel to the TARGET one.
 *
 *  - Source: only what the owner set on the PHP Settings screen (a value left at the default stays
 *    the target's default), plus the site's root and home so paths in them can be moved.
 *  - Target: every value goes through the target's own PHP Settings rules and is saved through
 *    the same action as the screen ({@see SavePhpSettings}), so its own driver writes the pool
 *    (PHP-FPM) or the site's ini (OpenLiteSpeed) and tests it before a reload. A value the target
 *    refuses (above its RAM, a directive it does not allow) is left out with a warning that names
 *    it and gives the target's own reason; the migration goes on.
 *
 * Pool sizing (`pm_*`) is not carried: the worker count is chosen for the server's memory when the
 * site is created there, and the source's was chosen for another machine.
 */
class MigrationPhpSettings
{
    /** What is carried, in the order the screen shows it. */
    public const KEYS = [
        'memory_limit', 'upload_max_filesize', 'post_max_size',
        'max_execution_time', 'max_input_time', 'max_input_vars', 'session_gc_maxlifetime',
        'php_timezone', 'disable_functions', 'allow_url_fopen',
        'open_basedir_enabled', 'open_basedir_paths', 'auto_prepend_file', 'additional_directives',
    ];

    /** The settings that may hold a path inside the site, moved to the target's root and home. */
    private const PATH_KEYS = ['open_basedir_paths', 'auto_prepend_file', 'additional_directives'];

    public function __construct(private SavePhpSettings $save) {}

    /**
     * SOURCE: the values the owner set, nothing else.
     *
     * @return array<string, mixed>
     */
    public function export(Application $application): array
    {
        $settings = $application->phpSettings;

        if ($settings === null) {
            return [];
        }

        $values = [];

        foreach (self::KEYS as $key) {
            $value = $settings->getAttribute($key);

            if ($value !== null && $value !== '') {
                $values[$key] = $value;
            }
        }

        return $values;
    }

    /**
     * SOURCE: where the site lives, so the target can move paths in the settings.
     *
     * @return array{root: string, home: string}
     */
    public function paths(Application $application): array
    {
        return [
            'root' => rescue(fn () => $application->rootPath(), '', false),
            'home' => (string) $application->systemUser?->home_path,
        ];
    }

    /**
     * TARGET: put the source's settings in force here. Never throws: the worst case is the target's
     * defaults and a warning.
     *
     * @param  array<string, mixed>  $facts  the source's facts file (`php_settings`, `paths`)
     */
    public function apply(SiteMigration $migration, Application $application, array $facts): void
    {
        $values = array_intersect_key((array) ($facts['php_settings'] ?? []), array_flip(self::KEYS));

        if ($values === []) {
            return;
        }

        $application = $application->fresh(['phpSettings', 'systemUser']);
        $values = $this->movePaths($values, (array) ($facts['paths'] ?? []), $application);
        $skipped = [];

        // One refused value must not take the others with it: drop what the rules name and ask
        // again (a cross-field rule such as post_max_size ≥ upload_max_filesize can name another
        // one once the first is gone). Bounded by the number of keys.
        foreach (self::KEYS as $_) {
            $errors = SavePhpSettingsRequest::check($application, $values)->errors();

            if ($errors->isEmpty()) {
                break;
            }

            $named = array_values(array_intersect($errors->keys(), array_keys($values)));

            // An error on no field we sent cannot be pinned on a value: keep none rather than guess.
            $named = $named !== [] ? $named : array_keys($values);
            $current = $values;

            foreach ($named as $key) {
                $skipped[$key] = [
                    'value' => $values[$key],
                    'reason' => LocalizedText::capture(fn () => (string) SavePhpSettingsRequest::check($application, $current)->errors()->first($key)),
                ];
                unset($values[$key]);
            }

            if ($values === []) {
                break;
            }
        }

        if ($values !== []) {
            $values = $this->save($migration, $application, $values, $skipped);
        }

        foreach ($skipped as $key => $skip) {
            $migration->addWarning('php_setting_skipped', [
                'setting' => $key,
                'value' => self::shown($skip['value']),
                'reason' => $skip['reason'],
            ]);
        }

        $this->log($migration, $values, array_keys($skipped));
        $migration->save();
    }

    /**
     * Saved through the screen's own action. A pool the target's PHP-FPM refuses as a whole
     * (`php-fpm -t`) is most often the free-text directives: tried once more without them.
     *
     * @param  array<string, mixed>  $values
     * @param  array<string, array{value: mixed, reason: array<string, string>}>  $skipped
     * @return array<string, mixed> what is in force now
     */
    private function save(SiteMigration $migration, Application $application, array $values, array &$skipped): array
    {
        try {
            $this->save->execute($application, $values);
            $migration->addWarning('php_settings_copied', ['settings' => self::listed($values)]);

            return $values;
        } catch (PhpSettingsRefused $refused) {
            if (array_key_exists('additional_directives', $values) && count($values) > 1) {
                $skipped['additional_directives'] = [
                    'value' => $values['additional_directives'],
                    'reason' => LocalizedText::capture(fn () => __('php_settings.errors.'.$refused->reason)),
                ];
                unset($values['additional_directives']);

                return $this->save($migration, $application->fresh(['phpSettings', 'systemUser']), $values, $skipped);
            }

            $migration->addWarning('php_settings_not_applied', [
                'settings' => self::listed($values),
                'reason' => LocalizedText::capture(fn () => __('php_settings.errors.'.$refused->reason)),
            ]);
        } catch (Throwable $failure) {
            report($failure);
            $migration->addWarning('php_settings_not_applied', [
                'settings' => self::listed($values),
                'reason' => LocalizedText::capture(fn () => __('errors/migration.php_settings_unexpected')),
            ]);
        }

        return [];
    }

    /**
     * The source's root and home in a path setting become the target's: `/home/a/shop/x` →
     * `/home/b/shop-2/x`. Matched as whole path prefixes only (`/home/a` never touches `/home/ab`).
     *
     * @param  array<string, mixed>  $values
     * @param  array<string, mixed>  $paths
     * @return array<string, mixed>
     */
    private function movePaths(array $values, array $paths, Application $application): array
    {
        $moves = array_filter([
            (string) ($paths['root'] ?? '') => rescue(fn () => $application->rootPath(), '', false),
            (string) ($paths['home'] ?? '') => (string) $application->systemUser?->home_path,
        ], fn ($to, $from) => $from !== '' && $to !== '' && $from !== $to && str_starts_with($from, '/'), ARRAY_FILTER_USE_BOTH);

        foreach (self::PATH_KEYS as $key) {
            if (! is_string($values[$key] ?? null)) {
                continue;
            }

            foreach ($moves as $from => $to) {
                $values[$key] = (string) preg_replace(
                    '#(?<![A-Za-z0-9._/-])'.preg_quote(rtrim($from, '/'), '#').'(?=$|[/:\s,;"\'])#m',
                    rtrim($to, '/'),
                    $values[$key],
                );
            }
        }

        return $values;
    }

    /** `memory_limit 512M, max_execution_time 120` — the names as the API and docs use them. */
    private static function listed(array $values): string
    {
        return implode(', ', array_map(fn ($key) => $key.' '.self::shown($values[$key]), array_keys($values)));
    }

    private static function shown(mixed $value): string
    {
        $text = is_bool($value) ? ($value ? 'on' : 'off') : (string) $value;

        return mb_strimwidth(preg_replace('/\s+/', ' ', $text) ?? $text, 0, 60, '…');
    }

    /**
     * @param  array<string, mixed>  $applied
     * @param  list<string>  $skipped
     */
    private function log(SiteMigration $migration, array $applied, array $skipped): void
    {
        // Names only: a value can be a free-text directive.
        Log::channel('server-ops')->info('site migration: php settings applied', [
            'feature' => 'site_migration',
            'role' => 'target',
            'migration' => $migration->uuid,
            'application' => $migration->application_id,
            'applied' => array_keys($applied),
            'skipped' => $skipped,
        ]);
    }
}
