<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Every version of an application's vhost files the panel has seen (a save, a restore, a reset, a
 * write by another panel screen, a change made outside the panel), with the full text of each file.
 * Bounded per application on write.
 */
return new class extends Migration
{
    public function up(): void
    {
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
    }
};
