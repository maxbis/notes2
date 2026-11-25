# Notes

Een kleine webapplicatie voor het schrijven, ordenen en delen van notities.

## Externe schrijf-API

`POST /api/notes` maakt vanuit een vertrouwde server-to-servertool één nieuwe notitie aan. De bestaande webinterface blijft `api.php` en cookie-authenticatie gebruiken.

### Configuratie

1. Genereer een cryptografisch sterk token:

   ```sh
   openssl rand -hex 32
   ```

2. Stel dit token in als environmentvariabele van PHP-FPM of de applicatieservice:

   ```sh
   NOTES_API_TOKEN=plaats-hier-het-gegenereerde-token
   ```

3. Herstart of reload PHP-FPM zodat workerprocessen de nieuwe environmentvariabele ontvangen.

`.env.example` documenteert de variabelenaam, maar de applicatie leest geen gecommit `.env`-bestand in. Neem het echte token nooit op in Git, frontendcode, URL's of queryparameters.

Het endpoint accepteert uitsluitend HTTPS, `POST`, `Content-Type: application/json` en `Authorization: Bearer <token>`. Het token wordt timing-safe vergeleken. De maximale requestgrootte is 128 KiB; `content_html` mag maximaal 60.000 bytes bevatten.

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
- `405 Method Not Allowed` voor andere HTTP-methodes.
- `413 Payload Too Large` voor te grote requests of HTML-inhoud.
- `500 Internal Server Error` voor ontbrekende serverconfiguratie of onverwachte fouten, zonder interne details.

### Token vervangen

1. Genereer een nieuw token met `openssl rand -hex 32`.
2. Vervang `NOTES_API_TOKEN` in de geheime runtimeconfiguratie.
3. Reload PHP-FPM of de applicatieservice.
4. Werk de vertrouwde externe tool bij met het nieuwe token.
5. Controleer met een request dat het oude token `401` en het nieuwe token `201` oplevert.

Er is bewust maar één actief token; roteren trekt het oude token direct in.
