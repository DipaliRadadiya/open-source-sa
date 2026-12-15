<?php

namespace App\Http\Controllers\API\Server;

use App\Actions\Server\Application\SavePhpSettings;
use App\Exceptions\Server\PhpSettingsRefused;
use App\Http\Controllers\Controller;
use App\Http\Requests\Server\Application\SavePhpSettingsRequest;
use App\Http\Requests\Server\Application\TranslateV7ExtraConfRequest;
use App\Http\Resources\ApplicationPhpSettingsResource;
use App\Models\Application;
use App\Services\ActivityLogger;
use App\Services\Server\Cron\CronPhpBinary;
use App\Services\Server\Php\PoolIsolator;
use App\Services\Server\Php\V7PhpExtraConf;
use App\Support\ActivityChanges;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

/**
 * One site's PHP: its version, its limits, and the pool that enforces them.
 *
 * Limits cannot be enforced per site until the site has its own pool, so isolation comes first.
 */
class ApplicationPhpController extends Controller
{
    public function show(Application $application): JsonResponse
    {
        return response()->json([
            'php' => ApplicationPhpSettingsResource::make($application->load('phpSettings', 'systemUser'))->resolve(),
        ]);
    }

    /**
     * Give this site its own pool, running as its own user.
     *
     * Provisioning already does this for sites the panel creates; this repairs the others (adopted,
     * made before isolation, or left behind by a failed pool step). There is no way back onto the
     * shared pool: it would let one compromised site read every other site's `.env`.
     */
    public function isolate(
        Request $request,
        Application $application,
        PoolIsolator $isolator,
        ActivityLogger $activity,
    ): JsonResponse {
        abort_unless($request->user()?->canManage('app_php') ?? false, 403);

        if (! $isolator->supported()) {
            // OpenLiteSpeed spawns LSPHP itself and has no pools at all.
            throw ValidationException::withMessages([
                'application' => [__('php_settings.errors.unsupported_stack')],
            ]);
        }

        if ($application->isolated_at !== null) {
            throw ValidationException::withMessages([
                'application' => [__('php_settings.errors.already_isolated')],
            ]);
        }

        $result = $isolator->isolate($application);

        if (! $result['ok']) {
            throw ValidationException::withMessages([
                'application' => [__('php_settings.errors.'.$result['reason'])],
            ]);
        }

        $activity->log('application.php_isolated', $application, ['name' => $application->name]);

        return response()->json([
            'php' => ApplicationPhpSettingsResource::make($application->fresh(['phpSettings', 'systemUser']))->resolve(),
        ]);
    }

    public function update(
        SavePhpSettingsRequest $request,
        Application $application,
        SavePhpSettings $save,
        ActivityLogger $activity,
    ): JsonResponse {
        try {
            $saved = $save->execute($application, $request->validated());
        } catch (PhpSettingsRefused $refused) {
            throw ValidationException::withMessages([
                'settings' => [__('php_settings.errors.'.$refused->reason)],
            ]);
        }

        $activity->log('application.php_settings_updated', $application, [
            'name' => $application->name,
            'changes' => ActivityChanges::between($saved['before'], $saved['after'], $saved['keys']),
        ]);

        return response()->json([
            'php' => ApplicationPhpSettingsResource::make($application->fresh(['phpSettings', 'systemUser']))->resolve(),
            // The site's cron jobs not on its PHP: offered, not changed; the user picks which to switch.
            'cronjobs_to_review' => $application->php_version
                ? app(CronPhpBinary::class)->review($application, (string) $application->php_version)
                : [],
        ]);
    }

    /**
     * A v7 site's "extra pool lines" as the body of a PHP settings save
     * (v7 importer helper). Saves nothing: the caller sends `settings` to
     * PUT /php, the one path that tests the pool before it reloads.
     *
     * `valid`/`errors` are the PHP screen's own rules run on that body now,
     * so a preview never promises a save that will be refused.
     */
    public function translateV7(TranslateV7ExtraConfRequest $request, Application $application, V7PhpExtraConf $translator, PoolIsolator $isolator): JsonResponse
    {
        $result = $translator->translate((string) $request->validated('extra_conf'), $application->loadMissing('systemUser'), fpm: $isolator->supported());

        $check = SavePhpSettingsRequest::create($request->url(), 'PUT', $result['settings']);
        $check->setContainer(app())->setRedirector(app('redirect'))->setUserResolver(fn () => $request->user());
        $check->forApplication = $application;

        $errors = [];

        try {
            $check->validateResolved();
        } catch (ValidationException $e) {
            $errors = $e->errors();
        }

        return response()->json([
            'settings' => $result['settings'],
            'refused' => array_map(fn (array $r): array => $r + [
                'message' => __('php_settings.errors.'.$r['reason'], ['line' => mb_strimwidth($r['line'], 0, 80, '…'), 'name' => $r['name']]),
            ], $result['refused']),
            'valid' => $errors === [],
            'errors' => $errors,
        ]);
    }
}
