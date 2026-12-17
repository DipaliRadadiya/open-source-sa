<?php

namespace App\Http\Controllers\API;

use App\Http\Controllers\Controller;
use App\Services\Central\CentralBranding;
use Illuminate\Http\JsonResponse;

class BrandingController extends Controller
{
    /**
     * The panel's branding, Central's where Central publishes it.
     *
     * Same shape as before, so nothing that reads it has to change: Central's
     * name, logo, icon, favicon and colour replace the panel's own one by one,
     * and only where Central has a usable value. Dark mode: Central's own dark
     * logo / icon (`logo_dark_url` / `icon_dark_url`) when it sends one;
     * otherwise its light one stands in, rather than pairing a reseller's light
     * logo with ours in dark mode. Neither set: the panel's own pair.
     *
     * Added, for screens that want them: `tag_line`, `links`,
     * `display_message`, and `source` (`central` | `panel`).
     */
    public function index(CentralBranding $central): JsonResponse
    {
        $branding = config('branding');
        $fromCentral = $central->fetch();

        if ($fromCentral !== null) {
            foreach (['name', 'logo', 'icon', 'favicon', 'primary_color'] as $key) {
                if (isset($fromCentral[$key])) {
                    $branding[$key] = $fromCentral[$key];
                }
            }

            foreach (['logo', 'icon'] as $key) {
                $dark = $fromCentral[$key.'_dark'] ?? $fromCentral[$key] ?? null;

                if ($dark !== null) {
                    $branding[$key.'_dark'] = $dark;
                }
            }
        }

        return response()->json([
            'branding' => [
                ...$branding,
                'tag_line' => $fromCentral['tag_line'] ?? null,
                'links' => $fromCentral['links'] ?? null,
                'display_message' => $fromCentral['display_message'] ?? null,
                'source' => $fromCentral === null ? 'panel' : 'central',
            ],
        ]);
    }
}
