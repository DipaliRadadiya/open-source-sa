<?php

use Illuminate\Support\Arr;
use Illuminate\Support\Facades\File;

/*
 * Every key in English exists in every other language, so no screen or message falls back to
 * English (or shows a raw key) for a user who chose another language.
 */
it('has every English key in every other locale', function () {
    $keys = function (string $locale): array {
        $all = [];
        foreach (File::allFiles(lang_path($locale)) as $file) {
            if ($file->getExtension() !== 'php') {
                continue;
            }
            $group = str_replace(['/', '.php'], ['/', ''], $file->getRelativePathname());
            $all = array_merge($all, array_map(fn ($k) => $group.'.'.$k, array_keys(Arr::dot((array) require $file->getPathname()))));
        }

        return $all;
    };

    $english = $keys('en');

    foreach (['de', 'es', 'fr', 'hi', 'ja', 'pt', 'ru'] as $locale) {
        expect(array_values(array_diff($english, $keys($locale))))->toBe([], "missing in {$locale}");
    }
});
