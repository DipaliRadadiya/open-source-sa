<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * One-time sign-in codes Central asks for, so "Open panel" in Central lands signed in without a
 * password (2026-12-10). Only the SHA-256 of a code is kept; a row lives 60 seconds and is deleted
 * when it is used. Expired rows are deleted whenever a new code is issued.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('central_login_codes', function (Blueprint $table) {
            $table->id();
            $table->string('code_hash', 64)->unique();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('redirect')->nullable();
            $table->timestamp('expires_at')->index();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('central_login_codes');
    }
};
