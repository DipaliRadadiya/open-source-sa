<?php

namespace App\Services\Server\WebConfig;

use App\Actions\Server\Application\ApplyVhost;
use App\Exceptions\Server\Application\ProvisioningFailedException;
use App\Models\Application;
use App\Models\WebConfiguration;
use App\Models\WebConfigurationRevision;
use App\Services\Server\ManagedFile;
use App\Services\Server\WebServers\WebServerManager;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Validation\ValidationException;

/**
 * Test, save, restore and reset an application's own vhost.
 *
 * Every write goes the same way: check the paths and the lines (DirectiveGuard), keep what is on
 * disk, put the new text in place, run the web server's own config test. A test only ever puts the
 * previous text back and reloads nothing, so visitors never see it. A save reloads, checks the
 * reload, and on any failure puts the previous text back (and reloads that), so a refused edit
 * cannot take the site down.
 *
 * One at a time per server: two edits tested at once would each see the other's half-written file.
 */
class WebConfigPublisher
{
    public function __construct(
        private WebConfigFiles $files,
        private WebConfigHistory $history,
        private DirectiveGuard $guard,
        private WebServerManager $webServers,
        private ManagedFile $managedFile,
        private ApplyVhost $applyVhost,
    ) {}

    /**
     * Put the text in place, run the config test, put the old text back. Nothing is reloaded.
     *
     * @param  array<string, string>  $files
     * @return array{ok: bool, output: string}
     */
    public function test(Application $application, array $files): array
    {
        return $this->locked(function () use ($application, $files) {
            $previous = $this->prepare($application, $files);

            try {
                $this->write($application, $files);
                $test = $this->webServers->driver()->test();
            } finally {
                $this->write($application, $previous);
            }

            return ['ok' => $test->ok, 'output' => self::output($test->output()."\n".$test->errorOutput())];
        });
    }

    /**
     * Test, then make it live. The site becomes custom: routine resyncs leave it alone.
     *
     * @param  array<string, string>  $files
     *
     * @throws ValidationException when the test refuses it (nothing changed)
     * @throws ProvisioningFailedException when the reload failed (the previous text is back)
     */
    public function save(Application $application, array $files, ?int $userId, string $source = WebConfigurationRevision::SOURCE_USER, ?int $restoredFrom = null, array $trusted = []): WebConfigurationRevision
    {
        return $this->locked(function () use ($application, $files, $userId, $source, $restoredFrom, $trusted) {
            $previous = $this->prepare($application, $files, $trusted);
            $driver = $this->webServers->driver();

            $this->write($application, $files);
            $test = $driver->test();

            if ($test->failed()) {
                $this->write($application, $previous);

                throw ValidationException::withMessages([
                    'files' => [__('web_config.errors.test_failed')],
                    'test_output' => [self::output($test->output()."\n".$test->errorOutput())],
                ]);
            }

            $reload = $driver->reload();

            if ($reload->failed()) {
                $this->write($application, $previous);

                if ($driver->test()->ok) {
                    $driver->reload();
                }

                throw new ProvisioningFailedException('reload', $reload->reference);
            }

            $this->history->setMode($application, WebConfiguration::CUSTOM, $userId);

            // Every file of the vhost, not only the ones sent: a version is the whole vhost.
            $whole = $this->files->current($application) ?? $files;

            return $this->history->record($application, $whole, $source, $userId, $restoredFrom);
        });
    }

    /**
     * Apply an earlier version again, as a new version.
     *
     * Only its files the site still has: a version from before a certificate change names an
     * HTTPS file the site no longer uses, and writing it back would serve a removed certificate.
     */
    public function restore(Application $application, WebConfigurationRevision $revision, ?int $userId): WebConfigurationRevision
    {
        $current = $this->files->current($application) ?? [];
        $files = array_intersect_key($revision->files, $current);

        if ($files === []) {
            throw ValidationException::withMessages(['revision' => [__('web_config.errors.revision_files_gone')]]);
        }

        // A version the panel itself wrote (from an earlier certificate, domain or setting) is the
        // panel's text: the guard checks only what a person added.
        $trusted = in_array($revision->source, [WebConfigurationRevision::SOURCE_PANEL, WebConfigurationRevision::SOURCE_RESET], true)
            ? array_values($revision->files)
            : [];

        return $this->save($application, $files, $userId, WebConfigurationRevision::SOURCE_RESTORE, $revision->id, $trusted);
    }

    /**
     * Back to the panel's vhost, generated from the application's current settings. The custom
     * version stays in History.
     */
    public function reset(Application $application, ?int $userId): WebConfigurationRevision
    {
        return $this->locked(function () use ($application, $userId) {
            $this->history->syncWithDisk($application);
            $wasCustom = $application->hasCustomVhost();
            $this->history->setMode($application, WebConfiguration::MANAGED, $userId);

            try {
                $this->history->quietly(fn () => $this->applyVhost->execute($application->fresh(['domains', 'certificate', 'systemUser'])));
            } catch (\Throwable $e) {
                if ($wasCustom) {
                    $this->history->setMode($application, WebConfiguration::CUSTOM, $userId);
                }

                throw $e;
            }

            return $this->history->record(
                $application,
                $this->files->current($application) ?? [],
                WebConfigurationRevision::SOURCE_RESET,
                $userId,
            );
        });
    }

    /**
     * Refuse paths that are not this application's vhost, empty files and refused lines. Returns
     * the files' current text, to put back.
     *
     * @param  array<string, string>  $files
     * @return array<string, string>
     */
    private function prepare(Application $application, array $files, array $trusted = []): array
    {
        $current = $this->files->current($application);

        if ($current === null) {
            throw ValidationException::withMessages(['files' => [__('web_config.errors.unreadable')]]);
        }

        // Only files the site has: the set is the driver's, never the client's.
        $unknown = array_diff(array_keys($files), array_keys($current));

        if ($files === [] || $unknown !== []) {
            throw ValidationException::withMessages(['files' => [__('web_config.errors.unknown_file')]]);
        }

        foreach ($files as $path => $contents) {
            if (trim($contents) === '') {
                throw ValidationException::withMessages(['files' => [__('web_config.errors.empty_file', ['file' => basename($path)])]]);
            }
        }

        // Only what a person adds is checked: lines the panel would write, lines already live on this
        // server (a v7 vhost's older lines; refusing them would block every small edit and protect
        // nothing, they already run), and on restore a panel-written version's own lines.
        $refusals = $this->guard->refusals($application, $files, [
            ...array_values($this->files->generated($application)),
            ...array_values($current),
            ...$trusted,
        ]);

        if ($refusals !== []) {
            throw ValidationException::withMessages([
                'files' => array_map(fn (array $refusal) => __('web_config.refused.'.$refusal['reason'], [
                    'file' => basename($refusal['path']),
                    'line' => $refusal['line'],
                    'text' => mb_strimwidth($refusal['text'], 0, 120, '…'),
                ]), $refusals),
            ]);
        }

        return array_intersect_key($current, $files);
    }

    /** @param  array<string, string>  $files */
    private function write(Application $application, array $files): void
    {
        $context = ['feature' => 'web_config', 'application' => $application->id];

        foreach ($files as $path => $contents) {
            $written = $this->managedFile->put($path, $contents, $context);

            if ($written->failed()) {
                throw new ProvisioningFailedException('write_config', $written->reference);
            }
        }
    }

    /**
     * @template T
     *
     * @param  callable(): T  $callback
     * @return T
     */
    private function locked(callable $callback): mixed
    {
        try {
            return Cache::lock('web-config:publish', 120)->block(15, $callback);
        } catch (LockTimeoutException) {
            throw ValidationException::withMessages(['files' => [__('web_config.errors.busy')]]);
        }
    }

    /** The test's own words, without the noise, at most 40 lines. */
    private static function output(string $output): string
    {
        $lines = array_filter(array_map('trim', preg_split('/\R/', $output) ?: []), fn (string $line) => $line !== '');

        return implode("\n", array_slice(array_values($lines), 0, 40));
    }
}
