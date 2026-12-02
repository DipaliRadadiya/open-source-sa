<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Whether browsers trust an uploaded certificate.
 *
 * An upload was checked against its key and its dates, never against who signed it, so a
 * self-signed upload showed as secured while every visitor's browser warned. Null = not known
 * (uploads made before this column, certificates adopted from the server). Let's Encrypt and
 * the panel's own self-signed certificates do not use it: their type says it.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('certificates', function (Blueprint $table) {
            $table->boolean('trusted')->nullable()->after('auto_renew');
        });
    }

    public function down(): void
    {
        Schema::table('certificates', function (Blueprint $table) {
            $table->dropColumn('trusted');
        });
    }
};
