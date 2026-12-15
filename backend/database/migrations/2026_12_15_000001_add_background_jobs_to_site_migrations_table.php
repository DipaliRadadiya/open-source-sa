<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The cron jobs and workers a TARGET migration recreated from the source (2026-12-15): which rows
 * are its own (cancel removes exactly those), and the counts Central shows ("the old site's cron
 * jobs and workers are still running on the source").
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('site_migrations', function (Blueprint $table) {
            $table->json('background_jobs')->nullable()->after('warnings');
        });
    }

    public function down(): void
    {
        Schema::table('site_migrations', function (Blueprint $table) {
            $table->dropColumn('background_jobs');
        });
    }
};
