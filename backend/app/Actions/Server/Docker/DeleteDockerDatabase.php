<?php

namespace App\Actions\Server\Docker;

use App\Models\DockerDatabase;
use App\Services\ActivityLogger;
use App\Services\Server\Docker\DatabaseContainerFailedException;
use App\Services\Server\Docker\DatabaseContainerManager;
use App\Services\Server\Docker\DockerResources;

/**
 * Remove a containerised database.
 *
 * The data is a separate decision from the container, and it defaults to keeping
 * it. Deleting a site does the same: a plain delete removes what the panel manages
 * and leaves the volume, because the one irreversible thing here is somebody's
 * data and the panel should not be the thing that guesses.
 *
 * Containers first, volume second, and that order is not cosmetic: `docker volume
 * rm` refuses a volume any container references, running or not, so a removal
 * attempted before `compose down` fails — which the site path already learned on a
 * real box.
 */
class DeleteDockerDatabase
{
    public function __construct(
        private ActivityLogger $activityLogger,
        private DatabaseContainerManager $containers,
        private DockerResources $docker,
    ) {}

    /**
     * The row goes last, and only when the server side really went: a row
     * deleted over a failure is a running container the panel no longer lists.
     * A retry after a failure is safe — `down` on a container already gone,
     * and `volume rm` on a volume already gone, both count as done.
     *
     * The image is last and never fails the delete: the database is gone by then, and an image left
     * behind costs disk space, not data. What happened to it is returned for the response.
     *
     * @return array{name: string, removed: bool, reason?: string, used_by?: list<string>}|null null when not asked
     *
     * @throws DatabaseContainerFailedException
     */
    public function execute(DockerDatabase $database, bool $removeData = false, bool $removeImage = false): ?array
    {
        $volume = $database->volume();

        $this->containers->remove($database);

        if ($removeData) {
            $removed = $this->docker->removeVolume($volume);

            if ($removed->failed() && ! str_contains(strtolower($removed->errorOutput()), 'no such volume')) {
                throw new DatabaseContainerFailedException('volume_remove', $removed->reference);
            }
        }

        $image = $removeImage ? $this->removeImage($database) : null;

        $properties = [
            'name' => $database->name,
            'engine' => $database->engine,
            // The question asked after an incident is whether the data went, so
            // that is what the row records.
            'data_removed' => $removeData,
        ];

        if ($image !== null) {
            $properties['image'] = $image;
        }

        $this->activityLogger->log('docker_database.deleted', $database, $properties);

        $database->delete();

        return $image;
    }

    /**
     * Remove the image the database ran, unless any other container on the server uses it.
     *
     * Asked of Docker after `down`, so this database's own container is already gone and any
     * container still found is someone else's: another database on the same engine version, or a
     * site. Stopped ones count, since starting them again needs the image. Docker not answering
     * keeps the image: "unknown" is not "unused". Never `--force`, so Docker refuses one in use even
     * if the check raced a new container.
     *
     * @return array{name: string, removed: bool, reason?: string, used_by?: list<string>}|null
     */
    private function removeImage(DockerDatabase $database): ?array
    {
        $image = $database->image();

        if ($image === null) {
            return null;
        }

        $users = $this->docker->containersUsingImage($image);

        if ($users === null) {
            return ['name' => $image, 'removed' => false, 'reason' => 'unknown'];
        }

        if ($users !== []) {
            return ['name' => $image, 'removed' => false, 'reason' => 'in_use', 'used_by' => $users];
        }

        $removed = $this->docker->removeImage($image);

        // Already gone (removed by hand, or never pulled under this name) is what was asked for.
        if ($removed->failed() && ! str_contains(strtolower($removed->errorOutput()), 'no such image')) {
            return ['name' => $image, 'removed' => false, 'reason' => 'remove_failed'];
        }

        return ['name' => $image, 'removed' => true];
    }
}
