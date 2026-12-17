<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Whether the panel still generates an application's vhost (`managed`) or a user's hand edit is live
 * and must not be overwritten by a routine resync (`custom`). No row = managed.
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
    }

    public function down(): void
    {
        Schema::dropIfExists('application_web_configurations');
    }
};
