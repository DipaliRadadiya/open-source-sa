<?php

namespace App\Http\Controllers\API\Server;

use App\Http\Controllers\Controller;
use App\Http\Requests\Server\Application\WebConfigActionRequest;
use App\Http\Requests\Server\Application\WebConfigFilesRequest;
use App\Models\Application;
use App\Models\WebConfigurationRevision;
use App\Services\ActivityLogger;
use App\Services\Server\WebConfig\WebConfigFiles;
use App\Services\Server\WebConfig\WebConfigHistory;
use App\Services\Server\WebConfig\WebConfigPublisher;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Web Configuration: an application's own vhost, edited by hand, tested before it is saved, with
 * every version kept (View / Restore / Delete) and a reset to the panel's default.
 *
 * `app_web_config` gates it (view to read, manage to change); Administrator only by default.
 */
class ApplicationWebConfigController extends Controller
{
    public function __construct(
        private WebConfigFiles $files,
        private WebConfigHistory $history,
        private WebConfigPublisher $publisher,
        private ActivityLogger $activity,
    ) {}

    /**
     * The vhost as it is on disk now, and the panel's default for comparison. Opening it records
     * the first version, or a change made outside the panel since the last one.
     */
    public function show(Request $request, Application $application): JsonResponse
    {
        $this->viewable($request, $application);

        $current = $this->history->syncWithDisk($application, $request->user()?->id);

        if ($current === null) {
            return response()->json(['message' => __('web_config.errors.unreadable')], 409);
        }

        $generated = rescue(fn () => $this->files->generated($application), [], report: false);
        $latest = $this->history->latest($application);

        return response()->json(['web_config' => [
            'mode' => $this->history->mode($application),
            'web_server' => $latest?->web_server,
            'current_revision_id' => $latest?->id,
            'files' => $this->fileList($current),
            // What "Reset to default" would write, so the screen can show the difference first.
            'default_files' => $this->fileList($generated),
        ]]);
    }

    public function test(WebConfigFilesRequest $request, Application $application): JsonResponse
    {
        $result = $this->publisher->test($application, $request->vhostFiles());

        return response()->json(['test' => $result]);
    }

    public function update(WebConfigFilesRequest $request, Application $application): JsonResponse
    {
        $revision = $this->publisher->save($application, $request->vhostFiles(), $request->user()?->id);
        $this->activity->log('application.web_config_saved', $application, ['name' => $application->name]);

        return $this->saved($application, $revision);
    }

    public function reset(WebConfigActionRequest $request, Application $application): JsonResponse
    {
        $revision = $this->publisher->reset($application, $request->user()?->id);
        $this->activity->log('application.web_config_reset', $application, ['name' => $application->name]);

        return $this->saved($application, $revision);
    }

    public function revisions(Request $request, Application $application): JsonResponse
    {
        $this->viewable($request, $application);
        $latestId = $this->history->latest($application)?->id;

        $revisions = WebConfigurationRevision::query()
            ->where('application_id', $application->id)
            ->with('user:id,name,username')
            ->latest('id')
            ->get()
            ->map(fn (WebConfigurationRevision $revision) => $this->summary($revision, $latestId));

        return response()->json(['revisions' => $revisions]);
    }

    public function revision(Request $request, Application $application, WebConfigurationRevision $revision): JsonResponse
    {
        $this->viewable($request, $application);
        $this->belongs($application, $revision);

        return response()->json(['revision' => $this->summary($revision, $this->history->latest($application)?->id) + [
            'files' => $this->fileList($revision->files),
        ]]);
    }

    public function restore(WebConfigActionRequest $request, Application $application, WebConfigurationRevision $revision): JsonResponse
    {
        $this->belongs($application, $revision);

        $restored = $this->publisher->restore($application, $revision, $request->user()?->id);
        $this->activity->log('application.web_config_restored', $application, ['name' => $application->name, 'revision' => $revision->id]);

        return $this->saved($application, $restored);
    }

    public function destroy(WebConfigActionRequest $request, Application $application, WebConfigurationRevision $revision): JsonResponse
    {
        $this->belongs($application, $revision);

        // The live version stays: deleting it would leave History unable to say what is serving.
        if ($revision->id === $this->history->latest($application)?->id) {
            return response()->json([
                'message' => __('web_config.errors.current_revision'),
                'errors' => ['revision' => [__('web_config.errors.current_revision')]],
            ], 422);
        }

        $revision->delete();
        $this->activity->log('application.web_config_revision_deleted', $application, ['name' => $application->name, 'revision' => $revision->id]);

        return response()->json(null, 204);
    }

    private function saved(Application $application, WebConfigurationRevision $revision): JsonResponse
    {
        return response()->json([
            'web_config' => [
                'mode' => $this->history->mode($application),
                'current_revision_id' => $revision->id,
                'files' => $this->fileList($revision->files),
            ],
            'revision' => $this->summary($revision, $revision->id),
        ]);
    }

    /**
     * @param  array<string, string>  $files
     * @return array<int, array{path: string, name: string, kind: string, kind_title: string, contents: string}>
     */
    private function fileList(array $files): array
    {
        ksort($files);

        return collect($files)->map(fn (string $contents, string $path) => [
            'path' => $path,
            'name' => basename($path),
            'kind' => $this->files->label($path),
            'kind_title' => __('web_config.files.'.$this->files->label($path)),
            'contents' => $contents,
        ])->values()->all();
    }

    /** @return array<string, mixed> */
    private function summary(WebConfigurationRevision $revision, ?int $latestId): array
    {
        return [
            'id' => $revision->id,
            'source' => $revision->source,
            'source_title' => __('web_config.sources.'.$revision->source),
            'mode' => $revision->mode,
            'current' => $revision->id === $latestId,
            'restored_from_id' => $revision->restored_from_id,
            'web_server' => $revision->web_server,
            'user' => $revision->user === null ? null : ['id' => $revision->user->id, 'name' => $revision->user->name],
            'file_names' => array_map('basename', array_keys($revision->files ?? [])),
            'created_at' => $revision->created_at?->format('d-m-Y H:i:s'),
            'created_at_human' => $revision->created_at?->diffForHumans(),
        ];
    }

    private function viewable(Request $request, Application $application): void
    {
        abort_unless($application->supports('app_web_config'), 404);
        abort_unless($request->user()?->canView('app_web_config') ?? false, 403);
    }

    private function belongs(Application $application, WebConfigurationRevision $revision): void
    {
        abort_unless($revision->application_id === $application->id, 404);
    }
}
