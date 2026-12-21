<?php

namespace App\Services\Recipes;

final class RecipeRegistry
{
    /** The whole catalog, once all() has read it. */
    private ?array $recipes = null;

    /** @var array<string, Recipe|null> recipes read one at a time by find() */
    private array $found = [];

    public function __construct(private RecipeLoader $loader) {}

    public function path(): string
    {
        return config('recipes.path', resource_path('recipes'));
    }

    public function flush(): void
    {
        $this->recipes = null;
        $this->found = [];
    }

    /**
     * Every recipe, read and checked: about half a second for the shipped catalog. For the
     * catalog screens; anything about one application uses find(), has() or slugs().
     */
    public function all(): array
    {
        if ($this->recipes !== null) {
            return $this->recipes;
        }
        $recipes = [];
        foreach ($this->slugs() as $slug) {
            $recipes[$slug] = $this->loader->load($this->path().'/'.$slug);
        }
        uasort($recipes, fn ($a, $b) => [$a->catalogOrder, $a->slug] <=> [$b->catalogOrder, $b->slug]);

        return $this->recipes = $recipes;
    }

    /**
     * The recipes' names, from the folder names alone: a recipe's slug is its folder's name
     * (RecipeLoader), so listing them reads no recipe.
     *
     * @return list<string>
     */
    public function slugs(): array
    {
        if ($this->recipes !== null) {
            return array_keys($this->recipes);
        }

        return array_values(array_filter(
            array_map(basename(...), glob($this->path().'/*', GLOB_ONLYDIR) ?: []),
            fn (string $slug): bool => ! str_starts_with($slug, '.'),
        ));
    }

    /** One recipe, reading only its own folder. */
    public function find(string $slug): ?Recipe
    {
        if ($this->recipes !== null) {
            return $this->recipes[$slug] ?? null;
        }

        if (! array_key_exists($slug, $this->found)) {
            $this->found[$slug] = $this->has($slug) ? $this->loader->load($this->path().'/'.$slug) : null;
        }

        return $this->found[$slug];
    }

    /**
     * Compared with the real folder names, never joined into a path first: the name can come
     * from a request (`site_type`).
     */
    public function has(string $slug): bool
    {
        return in_array($slug, $this->slugs(), true);
    }
}
