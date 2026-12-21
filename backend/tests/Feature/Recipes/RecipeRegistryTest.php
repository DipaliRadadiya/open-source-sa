<?php

use App\Services\Applications\SiteTypeManager;
use App\Services\Applications\Types\RecipeSiteType;
use App\Services\Recipes\Exceptions\InvalidRecipeException;
use App\Services\Recipes\RecipeRegistry;
use Illuminate\Support\Facades\File;

it('memoizes the sorted registry and supports explicit flushing', function () {
    config(['recipes.path' => base_path('tests/Fixtures/recipes/valid'), 'recipes.hook_namespaces' => ['App\\Services\\Recipes\\Hooks\\', 'Tests\\Support\\Recipes\\']]);
    $r = app(RecipeRegistry::class);
    $r->flush();
    expect(array_keys($r->all()))->toBe(['demo_multi', 'demo_single', 'demo_claim', 'demo_hook'])->and($r->has('demo_single'))->toBeTrue()->and($r->find('missing'))->toBeNull()->and(app(RecipeRegistry::class))->toBe($r);
    $empty = sys_get_temp_dir().'/recipe-registry-'.bin2hex(random_bytes(6));
    mkdir($empty);
    try {
        // Shipped recipes now exist; use an explicitly empty directory instead.
        config(['recipes.path' => $empty]);
        expect($r->has('demo_single'))->toBeTrue();
        $r->flush();
        expect($r->all())->toBe([]);
    } finally {
        rmdir($empty);
    }
});
it('accepts an empty directory and rejects a recipe-less folder', function () {
    $dir = sys_get_temp_dir().'/recipe-'.bin2hex(random_bytes(6));
    mkdir($dir);
    try {
        config(['recipes.path' => $dir]);
        $r = app(RecipeRegistry::class);
        $r->flush();
        expect($r->all())->toBe([]);
        mkdir($dir.'/missing');
        $r->flush();
        expect(fn () => $r->all())->toThrow(InvalidRecipeException::class, 'recipe_json_missing');
    } finally {
        rmdir($dir.'/missing');
        rmdir($dir);
    }
});

/** A folder with one good recipe beside one that cannot be read: reading them all throws. */
function registryWithABrokenNeighbour(): string
{
    $root = storage_path('framework/testing/recipe-registry-'.bin2hex(random_bytes(6)));
    File::copyDirectory(base_path('tests/Fixtures/recipes/valid/demo_single'), $root.'/demo_single');
    File::makeDirectory($root.'/broken');
    config(['recipes.path' => $root]);
    app(RecipeRegistry::class)->flush();

    return $root;
}

it('reads only the recipe asked for, never the whole catalog', function () {
    // Every application on a page looks its recipe up. Reading all 86 for that took about half a
    // second per request. A broken neighbour shows what is read: all() trips over it.
    $root = registryWithABrokenNeighbour();

    try {
        $registry = app(RecipeRegistry::class);
        expect($registry->find('demo_single')?->slug)->toBe('demo_single')
            ->and($registry->has('demo_single'))->toBeTrue()
            ->and($registry->slugs())->toEqualCanonicalizing(['demo_single', 'broken'])
            ->and($registry->find('missing'))->toBeNull();

        $types = app(SiteTypeManager::class);
        expect($types->find('demo_single'))->toBeInstanceOf(RecipeSiteType::class)
            ->and($types->find('wordpress')?->name())->toBe('wordpress')
            ->and($types->find('missing'))->toBeNull()
            ->and($types->names())->toContain('wordpress', 'docker', 'demo_single');

        expect(fn () => $registry->all())->toThrow(InvalidRecipeException::class);
    } finally {
        File::deleteDirectory($root);
    }
});

it('finds nothing for a name that is not a recipe folder', function (string $name) {
    // `site_type` comes from the request, so a name must never lead out of the recipes folder.
    config(['recipes.path' => base_path('tests/Fixtures/recipes/valid')]);
    $registry = app(RecipeRegistry::class);
    $registry->flush();

    expect($registry->has($name))->toBeFalse()->and($registry->find($name))->toBeNull();
})->with(['', '.', '..', '../valid/demo_single', 'demo_single/', '/etc', "demo_single\0"]);

it('gives the same recipe one at a time as in the whole catalog, for every shipped one', function () {
    config(['recipes.path' => resource_path('recipes')]);
    $registry = app(RecipeRegistry::class);
    $registry->flush();

    $slugs = $registry->slugs();
    $single = array_map(fn (string $slug) => $registry->find($slug), array_combine($slugs, $slugs));
    $registry->flush();
    $all = $registry->all();

    expect($slugs)->toEqualCanonicalizing(array_keys($all))->and(count($slugs))->toBeGreaterThan(50);

    foreach ($all as $slug => $recipe) {
        expect($single[$slug])->toEqual($recipe);
    }

    // No recipe hides behind a built-in type of the same name.
    $builtIn = array_map(fn (string $class) => app($class)->name(), config('server.site_types'));
    expect(array_intersect($builtIn, $slugs))->toBe([]);
});
