# Prüfung 1.0.32: Schalten, Ansagen und Bedienung

Ausgangspunkt: `develop`, Commit `1d1a77b` (1.0.31). Lokal geprüft mit Testkonfigurationen, ohne Zugriff auf einen produktiven Miniserver oder ein Amazon-Konto.

| Bereich | Prüfung und Ergebnis |
| --- | --- |
| Alexa → Hue → Loxone | HTTP-Test mit zwölf verschiedenen Aus-Zielen: jeder Pfad genau einmal, ohne auf das langsamste Licht zu warten. Im Standardmodus, im Dry-Run und bei unerwarteter HTML-Antwort erfolgt kein LoxEvo-„OK“. Ein separater Test prüft Phrase und OK bei einer Gruppe mit überlappendem Einzelziel: nur ein Auftrag pro erkanntem Echo. Auftrag und TTS-Ergebnis teilen eine Ablauf-ID. |
| TTS, Alarm und Anmeldung | Standard-/Fallback-Ziele, überlappende Gruppen, Teilerfolge, Timeout, 401/403, Cookie-Persistenz und Proxy-Lebenszyklus mit simulierten Antworten geprüft. Normale TTS-Aufträge werden nicht über Auftragsgrenzen hinweg zusammengefasst. |
| Konfiguration und UI | Browserprüfung für alle sechs Ansichten bei Desktop-, Tablet- und Mobilbreite. Speichern und Neuladen des neuen Modus belassen die Rückmeldetexte einzelner Befehle unverändert. Bestehende Tests decken Entwürfe, Konflikte, Loxone-Auswahl und Backup-Vorschau ab. |
| Betrieb und Diagnose | HTTP-Routen, geschützte Verwaltung, Backup/Restore, flüchtiges Protokoll und bereinigter Export im Testserver geprüft. Der Helper-Client akzeptiert kein HTML als Bereitschaftsmeldung und folgt keinen Weiterleitungen. |

Prüfbefehle: `npm run check`, `npm test`, `npm run test:ui`, `python -m unittest discover -s test-python`, `npm audit --omit=dev`. Die Laufzeit der Tests ist **kein** Mass für die Schalt- oder Sprachlatenz auf einem LoxBerry.

## Verzögerte Ansage vor Ort eingrenzen

1. Nach einem regulären Sprachbefehl im Protokoll den Filter **Alexa** wählen. Die Einträge `alexa-command` zeigen je Licht die Wartezeit in LoxEvo und die Dauer bis zur Antwort des Miniservers. Ein erfolgreicher Aufruf ist keine physische Zustandsmessung.
2. `alexa-confirmation` mit `sent` bedeutet, dass die TTS-Anfrage bestätigt wurde. Die Zeit bis zum hörbaren Ton ist darin nicht enthalten. Fehlt der Eintrag bei deaktiviertem LoxEvo-Rückmeldetext, stammt ein dennoch hörbares „OK“ nicht aus diesem Bestätigungspfad.
3. Bei **Gewählte Texte und Phrasen, kein Standard-„OK“** bleibt ein einfacher OK-Text stumm. **Wie im einzelnen Befehl eingestellt (auch „OK“)** lässt ihn zu. Dafür sind weder eine neue Alexa-Gerätesuche noch ein Amazon-Login erforderlich.
4. Zum Vergleich einen Befehl mit gespeichertem „OK“ auf **Alexa-Bestätigungsphrase** stellen. Im Protokoll darf für diesen Auftrag nur die Phrase als LoxEvo-Ausgabe erscheinen. Nach dem Zurückstellen auf **Eigener Text** steht das ursprüngliche „OK“ wieder im Feld. Das Prüfen der hörbaren Amazon-Antwort erfordert einen echten Echo.

Die [GitHub Actions auf develop](https://github.com/herdan75/loxevo/actions/workflows/ci.yml?query=branch%3Adevelop) prüfen Linux-Regressionen, die Browseroberfläche, die Helper sowie den Containerstart, Healthcheck und Shutdown für AMD64 und ARM64. Das Ergebnis ist beim Lauf zum jeweiligen Commit einsehbar. Nicht abgedeckt: reale akustische Verzögerung, Miniserver- und Amazon-Antwortzeiten am Standort sowie mehrtägiger Betrieb auf einem physischen LoxBerry.

Zusätzliche Regressionen: konkurrierende Konfigurationsstände (HTTP 412), sofortige Speicherbestätigung trotz langsamer Statusabfrage, alter und neuer Port bei Umgebungs-Override, Rücknahme nach simuliertem Schreibfehler, unbekannte Alarmlautstärke gegenüber echter Null und weiterhin nutzbares Echo nach einem fehlenden Ziel.
