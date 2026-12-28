# Nginx Document Root

## Purpose

Deploy Notes where nginx serves the project's `public/` directory.

## Location

- Document root: `/Users/maxbisschop/dev/www/notes2/public` in this checkout; use the equivalent path on the server.
- Web entrypoints: `public/index.php`, `public/app.php`, `public/api.php`, `public/api/notes.php`, `public/mcp/index.php`, `public/mcp.php`, `public/login/index.php`, and `public/public/index.php`.
- PHP implementations and configuration: project root and `api/` and `login/` directories outside the document root.

## Inputs/Outputs

- Browser URLs: `/`, `/app.php`, `/api.php`, `/api/notes`, `/login/`, and `/public/?id=...`.
- Static URLs: `/app.js`, `/js/`, `/style.css`, `/css/`, `/warm-paper/`, `/vendor/`, `/icons/`, `/manifest.webmanifest`, and `/login/login.css`.
- Private files such as `config.php` and `login/validkeys.txt` are not reachable as static files from the document root.

## Flow/Behavior

1. Point nginx's `root` at the project `public/` directory and set `index index.php`.
2. Pass the PHP entrypoints to PHP-FPM, with `SCRIPT_FILENAME` resolving to the PHP file inside that document root.
3. Allow PHP to read the parent project directory, because each web entrypoint includes its implementation there.
4. Preserve query strings for the API and public note URL. Directory requests to `/login/` and `/public/` should run their nested `index.php` files.
5. Keep the app and all files together in the same deployed checkout. Do not publish only the `public/` directory.
6. Route the extensionless endpoint to its PHP entrypoint before the general PHP location:

   ```nginx
   location = /api/notes {
       rewrite ^ /api/notes.php last;
   }
   ```

7. Keep `/api/notes.php` as an internal implementation path; trusted clients use `/api/notes`.
8. Pass HTTPS state to PHP so `$_SERVER['HTTPS']` is set for TLS requests; the external GET/POST endpoint rejects requests when PHP cannot verify HTTPS.

The existing route supports authenticated GET and POST without changes. Preserve query strings during the rewrite and forward `Authorization` to PHP-FPM (normally supplied by nginx's FastCGI request-header handling; if your setup strips it, use `fastcgi_param HTTP_AUTHORIZATION $http_authorization;` in the PHP location). Preserve trusted HTTPS status via the deployment's existing TLS/FastCGI settings. The app deliberately ignores client-supplied `X-Forwarded-Proto`. Disable any upstream cache for this endpoint and honor its `Cache-Control: no-store, private` response.

On Ubuntu, configure the separate `NOTES_READ_API_TOKEN` alongside the existing write token in the protected project-root `.env`, outside `public/`. Use distinct values and owner/group permissions such as `640`. See [API configuration](../api/notes-api.md#ubuntu-configuration-and-verification). No new nginx location, database migration or production configuration change is part of this source change.

For remote MCP, use the canonical HTTPS URL `/mcp/`. The `public/mcp/index.php` wrapper loads `public/mcp.php` through the same directory index and PHP-FPM handling used by `/api/notes/`. Deploy the root Composer `vendor/` dependencies as well; the wrapper alone cannot provide the MCP SDK. Configure clients with the trailing slash so MCP POST requests need no redirect. See [MCP deployment and verification](../api/mcp.md).

## Edge Cases/Failure Modes

- When PHP is disabled for nested directories, `/login/` and `/public/` will not run their entrypoints.
- When PHP-FPM is restricted to the document root by `open_basedir` or filesystem permissions, the entrypoints cannot include the application code or configuration.
- When nginx serves a different root, the relative asset and API URLs will fail.
- When the app is mounted under a URL prefix rather than the site root, review the relative URLs and manifest scope against that prefix.

## Related Files

- `public/index.php`
- `public/app.php`
- `public/api.php`
- `public/login/index.php`
- `public/public/index.php`
- `app.php`
- `api.php`
- `public.php`
