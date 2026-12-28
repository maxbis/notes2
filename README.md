# Notes

Remote read-only MCP for Codex: use `https://notes.qool.ovh/mcp/`. The `public/mcp/index.php` directory wrapper uses the same routing pattern as `/api/notes/`, without a dedicated nginx route. See [implementation, tests, deployment and cutover checklist](docs/api/mcp.md).

Een kleine webapplicatie voor het schrijven, ordenen en delen van notities.

## Groepen en subgroepen

- `ROC.Planning` staat direct in de groep ROC.
- `ROC.React.Les 1` staat in de subgroep React van ROC. Punten na de tweede scheiding blijven in de titel staan.
- `ROC.Versie 2.0` blijft direct onder ROC. Gebruik twee punten achter elkaar zoals `ROC..Node.js` om alle punten in de titel te behouden.
- Typ `ROC.` om bestaande subgroepen te zien. Kies met de pijltjestoetsen en Enter of Tab. Escape sluit de lijst.
- De schrijf-API accepteert ook een subgroep, bijvoorbeeld `"group": "ROC.React"`.

In de weergave **Groups** kun je op de computer een notitie naar een groep of subgroep slepen. Houd de notitie even boven een ingeklapte groep om deze te openen. Via **•••** naast de notitie kun je ook op je telefoon een bestemming zoeken. Kies **Other** om de notitie uit de groep te halen. Met **Undo** kun je de laatste verplaatsing tien seconden lang terugdraaien.

Op de computer kun je met de rechtermuisknop op een groep of subgroep klikken en **Rename** kiezen. De nieuwe naam mag geen punt bevatten. Als die naam al bestaat, vraagt de app eerst of de groepen samengevoegd mogen worden.

## Externe API

`GET /api/notes` biedt alleen-lezen zoeken en ophalen met `NOTES_READ_API_TOKEN`. `POST /api/notes` maakt met het afzonderlijke `NOTES_API_TOKEN` vanuit een vertrouwde server-to-servertool één nieuwe notitie aan. De bestaande webinterface blijft `api.php` en cookie-authenticatie gebruiken.

### Configuratie

1. Genereer op Ubuntu twee verschillende cryptografisch sterke tokens (voer dit commando tweemaal uit):

   ```sh
   openssl rand -hex 32
   ```

2. Maak in de project-root een niet-gecommit `.env`-bestand:

   ```sh
   NOTES_API_TOKEN=YOUR_NOTES_WRITE_TOKEN
   NOTES_READ_API_TOKEN=YOUR_NOTES_READ_TOKEN
   ```

3. Zorg dat PHP-FPM het bestand kan lezen, maar andere servergebruikers niet:

   ```sh
   chown max:www-data .env
   chmod 640 .env
   ```

De applicatie leest uitsluitend de benodigde `NOTES_API_TOKEN` en `NOTES_READ_API_TOKEN` uit `.env`; overige regels worden genegeerd. Een reeds ingestelde procesvariabele heeft voorrang. Wereldleesbare `.env`-bestanden worden geweigerd. `.env` staat in `.gitignore`; neem het echte token nooit op in Git, frontendcode, URL's of queryparameters.

Het endpoint vereist HTTPS en `Authorization: Bearer <token>`. POST vereist ook `Content-Type: application/json`. De leestoken geeft nooit schrijfrechten; identieke tokens schakelen POST uit. GET accepteert uitsluitend de leestoken, POST uitsluitend de schrijftoken. Beide antwoorden krijgen `Cache-Control: no-store, private`. Het token wordt timing-safe vergeleken. De maximale requestgrootte is 128 KiB; `content_html` mag maximaal 60.000 bytes bevatten.

### Voorbeeld

```sh
curl --request POST 'https://notes.qool.ovh/api/notes' \
  --header 'Authorization: Bearer YOUR_NOTES_API_TOKEN' \
  --header 'Content-Type: application/json' \
  --header 'Accept: application/json' \
  --data '{
    "title": "Coachgesprek – 25 november 2026",
    "content_html": "<h2>Studievoortgang</h2><p>Alles ligt op schema.</p>",
    "group": "ROC"
  }'
```

Bij succes antwoordt de API met `201 Created`:

```json
{
  "ok": true,
  "note": {
    "id": "AbCdEf0123456789GhIjKl",
    "title": "Coachgesprek – 25 november 2026",
    "group": "ROC",
    "url": "https://notes.qool.ovh/app.php?note=AbCdEf0123456789GhIjKl"
  }
}
```

Fouten gebruiken steeds dezelfde JSON-vorm met `ok: false`, een machineleesbare foutcode en een veilige melding. Mogelijke statussen zijn:

- `400 Bad Request` voor ongeldige JSON, velden of content type.
- `401 Unauthorized` voor een ontbrekend, verkeerd gevormd of ongeldig Bearer-token.
- `403 Forbidden` is gereserveerd voor groepsautorisatieregels; de applicatie heeft momenteel geen zulke regels.
- `404 Not Found` voor een ontbrekende notitie bij GET.
- `405 Method Not Allowed` voor andere HTTP-methodes.
- `413 Payload Too Large` voor te grote requests of HTML-inhoud.
- `500 Internal Server Error` voor ontbrekende serverconfiguratie of onverwachte fouten, zonder interne details.

### Token vervangen

1. Genereer een nieuw token met `openssl rand -hex 32`.
2. Vervang `NOTES_API_TOKEN` in het beveiligde `.env`-bestand.
3. Een PHP-FPM-reload is niet vereist; de API leest `.env` per request wanneer geen procesvariabele is ingesteld.
4. Werk de vertrouwde externe tool bij met het nieuwe token.
5. Controleer met een request dat het oude token `401` en het nieuwe token `201` oplevert.

Er is één actief token per functie. Roteer de leestoken onafhankelijk via `NOTES_READ_API_TOKEN`; controleer daarbij een GET met de nieuwe en oude token. Rotatie trekt bestaande lees-cursors in. Bij procesvariabelen moet je de PHP-FPM-pool bijwerken en herladen.


### Alleen-lezen zoeken en ophalen

```sh
curl --get 'https://notes.example.com/api/notes' \
  --header 'Authorization: Bearer YOUR_NOTES_READ_TOKEN' \
  --data-urlencode 'q=planning' \
  --data-urlencode 'tags=werk,project' \
  --data-urlencode 'limit=20'
```

```json
{
  "ok": true,
  "notes": [{
    "id": "AbCdEf0123456789GhIjKl",
    "title": "ROC. Planning",
    "excerpt": "De planning voor volgende week.",
    "tags": ["project", "werk"],
    "updated_at": "2026-12-28 10:30:00",
    "url": "https://notes.example.com/app.php?note=AbCdEf0123456789GhIjKl"
  }],
  "has_more": false,
  "next_cursor": null,
  "query": {"q": "planning", "tags": ["project", "werk"], "limit": 20}
}
```

Volg bij `has_more: true` de `next_cursor` met dezelfde `q` en `tags`, via `--data-urlencode 'cursor=RETURNED_CURSOR'`. De cursor is ondoorzichtig en versleuteld. De sortering is vastgezet, laatst bijgewerkt en interne volgorde, aflopend. Verwijdering van de laatste notitie maakt de cursor niet ongeldig. Bewerkingen tijdens bladeren kunnen een nieuwe zoekopdracht nodig maken.

`q` zoekt zoals de browser in titel, volledige HTML-inhoud en tags (maximaal 200 tekens). Alle geselecteerde tags moeten overeenkomen: maximaal tien komma-gescheiden tags van elk 1–64 tekens, genormaliseerd naar kleine letters. `limit` is standaard 50, minimaal 1 en maximaal 100. Excerpts zijn leesbare tekst tot 180 tekens plus eventuele ellipsen; zonder zoekterm wordt de gewone preview gebruikt. De titels behouden hun opgeslagen groepsprefix. Tijdstempels gebruiken de bestaande databasetijdzone en hebben geen UTC-aanduiding.

```sh
curl --get 'https://notes.example.com/api/notes' \
  --header 'Authorization: Bearer YOUR_NOTES_READ_TOKEN' \
  --data-urlencode 'id=AbCdEf0123456789GhIjKl'
```

```json
{
  "ok": true,
  "note": {
    "id": "AbCdEf0123456789GhIjKl",
    "title": "ROC. Planning",
    "content_html": "<p>De planning voor volgende week.</p>",
    "content_text": "De planning voor volgende week.",
    "tags": ["project", "werk"],
    "updated_at": "2026-12-28 10:30:00",
    "url": "https://notes.example.com/app.php?note=AbCdEf0123456789GhIjKl"
  }
}
```

`id` is de openbare notitie-ID van 22 letters/cijfers en mag niet met zoekparameters worden gecombineerd. Onbekende parameters, arrays, ongeldige UTF-8, stuurtekens en ongeldige cursors geven `400` met bijvoorbeeld `{"ok":false,"error":{"code":"invalid_parameters","message":"Invalid notes cursor."}}`. Een ontbrekende notitie geeft `404 not_found`. De leestoken geeft toegang tot de gehele privécollectie: bewaar hem in de beveiligde serverconfiguratie en de private clientconfiguratie. Codex gebruikt de remote MCP op `/mcp/`; de REST-API blijft beschikbaar voor bestaande integraties.

### Ubuntu installeren en lokaal controleren

Installeer PHP met `mysqli`/mysqlnd, DOM, mbstring en OpenSSL (op Ubuntu bijvoorbeeld `php-fpm php-mysql php-xml php-mbstring`; controleer OpenSSL met `php -m`). Gebruik de bestaande database met de [schema-upgrades](docs/database/schema-and-migrations.md); deze wijziging voegt geen migratie toe. Bewaar bestaande `.env`-waarden en voeg alleen de afzonderlijke leestoken toe. Gebruik de werkelijke deployment-eigenaar in plaats van `max` bij het bovenstaande `chown`-voorbeeld.

De bestaande nginx-root `public/` en `/api/notes`-rewrite blijven gelijk. PHP-FPM moet HTTPS-status en de Authorization-header ontvangen; stuur geen tokens in URL's. Zie [nginx-configuratie](docs/public/nginx-document-root.md). Controleer na het later uitrollen dat HTTP wordt geweigerd, GET met de leestoken werkt, POST met die token `401` geeft en de bestaande schrijftoken blijft werken. Bij een TLS-proxy moet de vertrouwde serverconfiguratie de HTTPS-status correct vaststellen; de applicatie vertrouwt geen clientheader `X-Forwarded-Proto`.

Lokale tests (gebruik alleen een lokale testdatabase en tijdelijke placeholder-tokens):

```sh
php tests/environment_test.php
php tests/external_notes_guards.php
php tests/notes_pagination.php
# Terminal 1: simuleer TLS uitsluitend in de lokale test-router
NOTES_API_TOKEN=write-test-placeholder NOTES_READ_API_TOKEN=read-test-placeholder \
  NOTES_TEST_ASSUME_HTTPS=1 php -S 127.0.0.1:8765 -t public tests/router.php
# Terminal 2: gebruikt config.php voor de lokale database en een lokale login-cookie
NOTES_TEST_BASE_URL=http://127.0.0.1:8765 NOTES_API_TOKEN=write-test-placeholder \
  NOTES_READ_API_TOKEN=read-test-placeholder php tests/api_notes_integration.php
```

De integratietest ruimt eigen fixtures op. De paginatietest gebruikt tijdelijke tabellen en accepteert `NOTES_TEST_USER`, `NOTES_TEST_PASSWORD` en `NOTES_TEST_DB`. Gebruik de TLS-simulatie nooit buiten lokaal testen.
