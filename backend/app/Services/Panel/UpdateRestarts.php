<?php

namespace App\Services\Panel;

/**
 * Apply Ubuntu's library updates to PHP-FPM and the web server once, gently, instead of after
 * every package.
 *
 * unattended-upgrades installs one package at a time and needrestart restarts every service still
 * using an old library after each one: on a fresh server panel-fpm restarted 20 times in about five
 * minutes, and each restart is a moment of 502s for the panel and
 * the sites. Now needrestart leaves PHP-FPM and the web server alone, and an apt hook starts one
 * run of the refresh script, which waits until apt has gone quiet: PHP-FPM is reloaded (USR2 starts
 * a new master on the new libraries and keeps its socket open, so nothing is refused), a web server
 * still on an old library is restarted once. A failed reload falls back to a restart, so a library
 * fix is never left out.
 *
 * install.sh writes the same four files (`keep_web_from_needrestart`, `install_apply_updates`);
 * `panel:update-restarts` writes them on servers installed before, and a test keeps both in step.
 */
class UpdateRestarts
{
    public static function needrestartConfPath(string $slug): string
    {
        return "/etc/needrestart/conf.d/{$slug}-web.conf";
    }

    public static function scriptPath(string $slug): string
    {
        return "/usr/local/sbin/{$slug}-apply-updates";
    }

    public static function unitPath(string $slug): string
    {
        return "/etc/systemd/system/{$slug}-apply-updates.service";
    }

    public static function aptHookPath(string $slug): string
    {
        return "/etc/apt/apt.conf.d/99{$slug}-apply-updates";
    }

    public static function needrestartConf(string $slug): string
    {
        return <<<CONF
            # Managed by the control panel. needrestart leaves PHP-FPM and the web server alone after each
            # package; /usr/local/sbin/{$slug}-apply-updates refreshes them once, when apt is done.
            \$nrconf{override_rc}{qr(^\\Q{$slug}-fpm.service\\E$)} = 0;
            \$nrconf{override_rc}{qr(^php[0-9.]+-fpm\\.service$)} = 0;
            \$nrconf{override_rc}{qr(^(nginx|apache2|lshttpd)\\.service$)} = 0;
            # Never the helper itself: it waits for apt to finish, so a synchronous restart from inside apt
            # would make each wait for the other (dpkg lock held for up to the helper's 2 hours).
            \$nrconf{override_rc}{qr(^\\Q{$slug}-apply-updates.service\\E$)} = 0;

            CONF;
    }

    public static function script(string $slug): string
    {
        return <<<SCRIPT
            #!/bin/bash
            # Managed by the control panel; do not edit by hand.
            #
            # Applies library updates to PHP-FPM and the web server once apt is done, instead of
            # needrestart restarting them after every package (each restart is a moment of 502s).
            # Started by /etc/apt/apt.conf.d/99{$slug}-apply-updates through {$slug}-apply-updates.service.
            set -u

            busy() { pgrep -x 'apt|apt-get|aptitude|dpkg' >/dev/null 2>&1 || pgrep -f 'bin/unattended-upgrade( |$)' >/dev/null 2>&1; }

            # unattended-upgrades pauses between packages: wait for 30 quiet seconds, at most 2 hours.
            quiet=0
            for _ in \$(seq 1 720); do
                if busy; then
                    quiet=0
                else
                    quiet=\$((quiet + 1))
                    [ "\$quiet" -ge 3 ] && break
                fi
                sleep 10
            done

            command -v needrestart >/dev/null 2>&1 || exit 0

            for unit in \$(needrestart -b 2>/dev/null | sed -n 's/^NEEDRESTART-SVC: *//p'); do
                case "\$unit" in
                    {$slug}-fpm.service|php[0-9]*-fpm.service)
                        # USR2: a new master on the new libraries, the socket stays open.
                        if systemctl reload "\$unit"; then
                            echo "reloaded \$unit"
                        elif systemctl restart "\$unit"; then
                            echo "restarted \$unit (reload failed)"
                        fi
                        ;;
                    nginx.service|apache2.service|lshttpd.service)
                        systemctl restart "\$unit" && echo "restarted \$unit"
                        ;;
                esac
            done

            exit 0

            SCRIPT;
    }

    public static function unit(string $slug): string
    {
        return <<<UNIT
            [Unit]
            Description=Control panel: apply library updates to PHP-FPM and the web server once apt is done

            [Service]
            Type=oneshot
            ExecStart=/usr/local/sbin/{$slug}-apply-updates
            TimeoutStartSec=3h

            UNIT;
    }

    /**
     * Skipped for the installer's own apt runs, which set NEEDRESTART_SUSPEND.
     *
     * No double quote inside the command: apt's config strings cannot escape one, and a `\"` cut
     * the command in half (apt then reports an error after every package).
     */
    public static function aptHook(string $slug): string
    {
        return <<<HOOK
            // Managed by the control panel: once apt is done, apply library updates to PHP-FPM and the web server.
            DPkg::Post-Invoke { "if [ -z \${NEEDRESTART_SUSPEND:+x} ] && [ -d /run/systemd/system ]; then systemctl start --no-block {$slug}-apply-updates.service >/dev/null 2>&1 || true; fi"; };

            HOOK;
    }

    /**
     * The panel master's [global] section with a reload grace, or null when it already has one.
     *
     * Without process_control_timeout a reload kills the requests in flight (502), so the reload
     * this whole class relies on would not be gentle for the panel itself. The hosted-site master
     * already has it (FpmReloadGrace).
     */
    public static function masterWithGrace(string $master): ?string
    {
        if (preg_match('/^\s*process_control_timeout\s*=/m', $master) === 1) {
            return null;
        }

        $updated = preg_replace('/^\[global\][^\n]*\n/m', "\$0process_control_timeout = 30s\n", $master, 1, $count);

        return $count === 1 ? $updated : null;
    }

    public static function masterConfPath(string $phpVersion, string $slug): string
    {
        return "/etc/php/{$phpVersion}/fpm/php-fpm-{$slug}.conf";
    }
}
