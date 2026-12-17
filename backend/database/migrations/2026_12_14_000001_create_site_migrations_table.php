<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Site migrations between two servers, coordinated by Central (2026-12-14).
 *
 * One table for both ends: a TARGET row is the copy being built here (what it created, where it
 * pulls from, how far it got); a SOURCE row is the read-only access this server granted for one of
 * its sites (key, expiry, database dump, whether the migration put the site into maintenance).
 * `uuid` is the id Central uses on both panels for the same migration.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('site_migrations', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid');
            $table->string('role', 10);
            $table->string('status', 20)->index();
            $table->string('step', 40)->nullable();

            // The site: the new one here (target) or the one being copied (source).
            $table->foreignId('application_id')->nullable()->constrained()->nullOnDelete();

            // Target: what the migration created, so cancel removes exactly that and nothing else.
            $table->foreignId('system_user_id')->nullable()->constrained()->nullOnDelete();
            $table->boolean('created_system_user')->default(false);
            $table->foreignId('database_id')->nullable()->constrained()->nullOnDelete();
            $table->json('request')->nullable();
            $table->json('source')->nullable();
            $table->text('host_keys')->nullable();
            $table->text('public_key')->nullable();
            $table->text('private_key')->nullable();
            $table->json('warnings')->nullable();
            // The cron jobs and workers a target migration recreated (cancel removes exactly those).
            $table->json('background_jobs')->nullable();
            $table->timestamp('connected_at')->nullable();
            $table->timestamp('synced_at')->nullable();
            $table->timestamp('cancel_requested_at')->nullable();

            // Source: the access granted for this migration.
            $table->string('key_fingerprint')->nullable();
            $table->json('allowed_from')->nullable();
            $table->timestamp('expires_at')->nullable()->index();
            $table->timestamp('revoked_at')->nullable();
            $table->boolean('maintenance_by_migration')->default(false);
            $table->string('dump_status', 20)->nullable();
            $table->unsignedBigInteger('dump_bytes')->nullable();
            $table->string('dump_sha256', 64)->nullable();
            $table->boolean('dump_frozen')->default(false);
            $table->timestamp('dumped_at')->nullable();

            // Both: why the last step failed, as a stable code plus the server-ops log reference.
            $table->string('error_code', 60)->nullable();
            $table->string('error_reference', 64)->nullable();
            $table->json('error_params')->nullable();
            $table->timestamp('finished_at')->nullable();
            $table->timestamps();

            $table->unique(['uuid', 'role']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('site_migrations');
    }
};
