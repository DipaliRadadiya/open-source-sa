<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Web Configuration: an application's own vhost, edited by hand, with every version kept.
 *
 * `application_web_configurations` says whether the panel still generates the vhost (`managed`) or
 * a user's edit is live and must not be overwritten by a routine resync (`custom`). No row = managed.
 *
 * `application_web_configuration_revisions` is the history: every version of the vhost files seen
 * by the panel (a user's save, a restore, a reset, a write by another panel screen, a change made
 * outside the panel), with the full text of each file. Bounded per application on write.
 *
 * Tables only: no existing vhost is read or changed by this migration.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('application_web_configurations', function (Blueprint $table) {
            $table->id();
            $table->foreignId('application_id')->unique()->constrained()->cascadeOnDelete();
            $table->string('mode', 16)->default('managed');
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });

        Schema::create('application_web_configuration_revisions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('application_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            // user | restore | reset | panel | outside | initial
            $table->string('source', 16);
            $table->string('mode', 16);
            // {path: contents}, the application's own vhost files only.
            $table->longText('files');
            $table->string('checksum', 64);
            $table->foreignId('restored_from_id')->nullable();
            $table->string('web_server', 32)->nullable();
            $table->timestamp('created_at')->nullable();
            $table->index(['application_id', 'id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('application_web_configuration_revisions');
        Schema::dropIfExists('application_web_configurations');
    }
};
