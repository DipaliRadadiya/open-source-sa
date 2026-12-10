<?php

namespace App\Http\Controllers\API\Server;

use App\Actions\Central\IssueCentralLoginLink;
use App\Http\Controllers\Controller;
use App\Http\Requests\Central\IssueCentralLoginLinkRequest;
use Illuminate\Http\JsonResponse;

/**
 * Central's "Open panel": a one-time sign-in link for the panel's main administrator.
 * `central.only`, so nobody but Central's token reaches it (404 for everyone else).
 */
class CentralLoginLinkController extends Controller
{
    public function store(IssueCentralLoginLinkRequest $request, IssueCentralLoginLink $action): JsonResponse
    {
        $panelUrl = trim((string) config('server.storage.panel_url', ''));

        // A relative link would send Central's user nowhere; say so rather than hand one out.
        if (! preg_match('#\Ahttps?://[^/\s]+#i', $panelUrl)) {
            return response()->json(['code' => 'central_login_panel_url_missing', 'message' => __('auth.magic_link_panel_url_missing')], 503);
        }

        $link = $action->execute($panelUrl, $request->validated('redirect'));

        if ($link === null) {
            return response()->json(['code' => 'central_login_no_admin', 'message' => __('auth.magic_link_no_admin')], 409);
        }

        return response()->json([
            'url' => $link['url'],
            'expires_at' => $link['expires_at']->toIso8601String(),
        ], 201);
    }
}
