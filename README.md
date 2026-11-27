# LoxEvo

[![CI](https://github.com/herdan75/loxevo/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/herdan75/loxevo/actions/workflows/ci.yml)
[![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)](Dockerfile)
[![License: Source available](https://img.shields.io/badge/License-source--available-orange.svg)](LICENSE)

> **Version 1.0.32 auf develop: Rückmeldungen nach Alexa-Schaltbefehlen**
>
> Pro Befehl fordert LoxEvo entweder einen eigenen Text, eine Alexa-Phrase oder keine zusätzliche Ansage an. Alexas eigene Schaltantwort bleibt unabhängig. [Prüfumfang und Grenzen](docs/validation-confirmations.md) · [Update auf dem LoxBerry](INSTALL.md#updates).

Eigene LoxBerry-Zentrale für Alexa, Echo-TTS und Loxone.

### Update 1.0.32

Gespeicherte Befehlstexte und Gerätezuordnungen bleiben erhalten. Ohne expliziten Rückmeldemodus spricht LoxEvo ein einfaches „OK“ nach dem Schalten nicht mehr. Wer es weiterhin hören möchte, wählt unter **Konfiguration → Alexa TTS → Ansageregel für alle Alexa-Befehle** den Modus **Befehlseinstellung inklusive „OK“**. Bei normalen Lichtbefehlen verhindert **Keine zusätzliche Ansage** in der Befehlskarte eine zweite Antwort von LoxEvo. Normale TTS-Meldungen und Alarme sind davon nicht betroffen.

### Update 1.0.31

Der Loxone-Auswahlassistent unterstützt jetzt Dimmer und einzelne Schalt-/Dimmkreise einer LightControllerV2. Ein-/Aus-Pfade wie `UUID/AI1/on` und `UUID/AI1/off` bleiben vollständig erhalten. Die Liste zeigt die Zuordnung zum übergeordneten Baustein; fehlende Unterstützung wird ausdrücklich erklärt. Gesicherte, eingeschränkte und nicht geprüfte Ziele bleiben gesperrt. Farb- und Zentralsteuerungen werden nicht pauschal freigegeben. Bestehende Befehle, Alexa-IDs, TTS und gespeicherte Einstellungen werden nicht verändert. Nur `develop` wird aktualisiert.

### Update 1.0.30

Bei einer bestehenden bereiten TTS-Verbindung übernehmen Kandidaten die Cookie-Persistenz erst nach erfolgreichem Verbindungswechsel. Veraltete Inventarabfragen verändern keine neue Verbindung; ein endgültiger Auth-Fehler beendet die Bereitschaftsanzeige. Lautstärken werden über die tatsächliche AlexaRemote-Callback-API gelesen. Speichern, Verwerfen, mehrere Entwürfe und ältere Befehlsschlüssel sind mit Regressionstests abgesichert. Für bestehende Installationen zuerst die [Update- und Migrationshinweise](INSTALL.md#updates) lesen. Nur `develop` wird aktualisiert; `main` und `pre-develop` bleiben unverändert.

Unter **Konfiguration → Befehle und Sprachnamen → Aus Loxone hinzufügen** lassen sich unterstützte Bausteine nach Raum und Name auswählen. Der Abruf liest nur die Struktur des gespeicherten Miniservers. Die Vorschau zeigt die erzeugten Befehle; übernommen wird ein inaktiver, ungespeicherter Entwurf. Details zu Profilen und Grenzen: [Loxone-Auswahlassistent](docs/loxone-picker.md).

Weitere Bedienungsverbesserungen: Befehle duplizieren, Rubrik-/Raumvorschläge, erweiterte Felder bei Bedarf, kompakte mobile Tabs, Importvorschau und bleibende Testergebnisse. TTS-Tests zeigen Ziele und Gruppenauflösung aus dem vorhandenen Inventar; ein einzelnes Testziel überschreibt keine gespeicherte Liste. Ein Alarmtest verlangt eine Bestätigung mit Empfängern und Lautstärke. Die Inventarliste wird nur über den Suchbutton aktiv erneuert, nicht bei jeder Hintergrundanzeige.

- Der Docker-Build nutzt Node 24 und `npm ci` mit Lockfile. `alexa-remote2` ist mit Version `8.1.1` gebündelt und hat Vorrang vor lokalen Installationen im Datenordner. Diese bleiben unverändert und dienen nur als Fallback in der unterstützten Version. Die Wartung bietet diese Version an; andere Versionen benötigen zuerst entsprechende Vertragstests. Sicherheitskorrekturen für die transitiven Pakete `cookie` und `qs` sind im Lockfile festgelegt.
- `data/alexa-device-ids.json` gehört zur Installation und zum Backup. Nicht löschen: Die Datei reserviert auch frühere Geräte-IDs. Die erstmalige Migration erhält die Zuordnung des vorhandenen Befehlsbestands; neue Befehle danach anlegen. Befehlsschlüssel nicht zum Umbenennen eines Geräts ändern, sondern Anzeige-/Sprachnamen verwenden.
- Ein bestätigter TTS-Aufruf bedeutet eine erfolgreiche Amazon-API-Rückmeldung, keinen akustischen Nachweis am Echo. Timeout oder Teilerfolg werden als solche gemeldet. Vor einem Neustart bei Gerätefehlern Status und Inventar sichern.
- Das Protokoll bleibt flüchtig: maximal 300 Ereignisse, höchstens 8192 JSON-Bytes je Eintrag, bis zu 200 Einträge im Diagnosebericht und 50 zusammengefasste Einträge in der Oberfläche. Es gibt weiterhin keine dauerhafte Ereignisdatei.

Passiver 48-Stunden-Test nach einem kontrollierten Update und manueller Prüfung von normaler TTS sowie Alarm-TTS:

```bash
cd /mnt/docker/loxevo
docker compose exec -T loxevo node tools/tts-soak.mjs http://127.0.0.1:8080 48
```

Das Werkzeug fragt minütlich den Status ab und gibt nur Änderungen aus. Beim ersten Zustand und bei Fehlern erfasst es das bestehende Inventar über `/api/tts/devices?refresh=false`; es erneuert dabei weder Inventar noch Anmeldung und sendet keine Ansage. Gerätekennungen werden für den Vergleich gehasht, Zugangsdaten werden nicht ausgegeben. Es schreibt selbst keine Datei. Der produktive Langzeittest wurde nicht durch lokale Simulation ersetzt.

Die Ziele von LoxEvo:

- Alexa-Sprachbefehle sollen einfach bleiben
- Loxone bleibt die Automationszentrale
- Echo-TTS soll direkt aus Loxone auslösbar sein
- Wartung soll über eine zentrale Konfiguration und Web-UI erfolgen

## In 5 Minuten starten

1. Repository auf dem LoxBerry oder Docker-Host ablegen.
2. Container starten:

   ```bash
   docker compose up -d --build
   ```

3. Web-UI öffnen:

   ```text
   http://<loxberry>:8080
   ```

4. In der `Statuskontrolle` den Einrichtungsassistenten starten oder direkt zu `Konfiguration` wechseln.
5. Loxone-Miniserver, Zugangsdaten und erste Befehle eintragen.
6. Zuerst im Dry-Run testen, danach bewusst auf Live-Modus wechseln.
7. Optional Alexa TTS, virtuelle Alexa-Geräte, Admin-Schutz und Backup einrichten.

Die ausführliche Installation, LoxBerry-Hinweise und Gerätesuche stehen in [INSTALL.md](INSTALL.md).

## Zielarchitektur

```text
Alexa
  -> Alexa-Geräte-/Bridge-Eingang
  -> LoxEvo
  -> Loxone

Loxone
  -> LoxEvo TTS
  -> Echo spricht
```

Der aktuelle Stand ist eine Docker-fähige Basis mit HTTP-API, Web-UI, generischen Loxone-Befehlen und integriertem TTS-Modul.
Loxone-Befehle laufen standardmässig im Dry-Run-Modus, damit lokal gefahrlos getestet werden kann.
Wenn TTS aktiviert wird, aber noch keine gültige Alexa-Anmeldung vorliegt, startet die HTTP-Oberfläche trotzdem weiter und zeigt den TTS-Status in der Web-UI an.
Optional kann LoxEvo virtuelle Alexa-Geräte im lokalen Netzwerk bereitstellen. Alexa findet diese Geräte über die lokale Gerätesuche; ein Einschaltbefehl wie `Alexa, <Gerätename> an` löst dann den passenden LoxEvo-Befehl aus.

## Setup

Ausführliche Installationsschritte stehen in [INSTALL.md](INSTALL.md).

```bash
mkdir -p data
docker compose up -d --build
```

Falls `data/config.json` noch nicht existiert, legt LoxEvo sie beim ersten Start automatisch aus `config.example.json` an.

Web-UI:

```text
http://<loxberry>:8080
```

In `data/config.json` ist `loxone.dryRun` standardmässig `true`. Dann erzeugt LoxEvo den Aufruf, sendet aber noch nichts an Loxone. Das Protokoll zeigt einen bereinigten Eintrag; vollständige konfigurierte Aufrufe stehen unter `Aufrufe & Geräte`.
Der Modus kann auch direkt oben in der Web-UI umgeschaltet werden.

TTS braucht eine gültige Alexa-Anmeldung. Das getestete Paket `alexa-remote2@8.1.1` ist bereits im Docker-Image enthalten; eine Erstinstallation über die Web-UI ist nicht nötig. Ohne Docker wird Node 24 mit `npm ci` und dem mitgelieferten Lockfile verwendet. Andere AlexaRemote-Versionen werden nicht automatisch aktiviert.
Als Cookie-Datei kann eine reine Cookie-Zeile oder eine JSON-Datei mit `localCookie` verwendet werden. Für stabilen Dauerbetrieb ist die vollständige JSON-CookieData aus dem Amazon-Login-Proxy besser. Bei JSON-Dateien übergibt LoxEvo die gespeicherte CookieData-Struktur vollständig an `alexa-remote2`, nutzt Felder wie `csrf`, `macDms`, `refreshToken` und `deviceSerial`, falls vorhanden, und speichert echte Cookie-Updates wieder in die Datei. TTS nutzt standardmässig keine Alexa-PushConnection und führt stattdessen einen eigenen geplanten Auth-Refresh aus. Bei einem Alexa-Auth-Fehler versucht LoxEvo zuerst einen Refresh der bestehenden Verbindung, aktualisiert dabei auch die internen AlexaRemote-Cookie- und Header-Daten und wiederholt den TTS-Befehl. Wenn danach weiterhin `401 Unauthorized` kommt, erneuert LoxEvo die gespeicherten Cookie-Daten nochmals, baut ausdrücklich eine neue `AlexaRemote`-Instanz auf und ersetzt die alte Verbindung erst nach erfolgreicher Initialisierung. Danach wird der TTS-Befehl ein letztes Mal wiederholt.
Wenn Amazon trotzdem eine neue Anmeldung verlangt, nutzt `alexa-remote2` einen lokalen Login-Proxy. LoxEvo setzt dafür automatisch die LAN-IP des LoxBerry; bei Bedarf kann `tts.proxyOwnIp` und `tts.proxyPort` in der Web-UI angepasst werden. Nach erfolgreichem Amazon-Login verbindet sich LoxEvo automatisch neu; dabei kann die laufende Proxy-Session auch dann abgeschlossen werden, wenn `alexa-remote2` keinen finalen Callback liefert, aber neue CookieData auf derselben Proxy-Verbindung bereitstellt. Falls das nicht sofort klappt, kann in der TTS-Konfiguration der Button `Alexa TTS neu verbinden` genutzt werden.
Normale TTS-Ausgaben verwenden zuerst `defaultDevices`, danach `allDevices` und zuletzt `alarmDevices`. Dadurch funktionieren normale Meldungen auch dann weiter, wenn keine Standardgeräte gepflegt sind, aber andere Alexa-Gerätelisten vorhanden sind.
Für den LoxBerry-Test siehe [docs/loxberry-deploy.md](docs/loxberry-deploy.md).

Die Web-UI startet mit einer kompakten `Statuskontrolle`. Dort sieht man auf einen Blick, ob Loxone, Alexa TTS, virtuelle Alexa-Geräte, Gerätesuche, Backup, Admin-Schutz und Systemprüfung in einem sinnvollen Zustand sind.
Offene Punkte wie Fehler, Prüfbedarf oder optionale Empfehlungen werden zuerst angezeigt. Ein Klick auf eine Statuszeile öffnet direkt den passenden Konfigurations- oder Wartungsbereich; der Info-Button erklärt den jeweiligen Status.
Auf der Statuskontrolle steht ausserdem ein überspringbarer Einrichtungsassistent bereit. Er führt Schritt für Schritt durch Loxone-Zugang, erste Befehle, Dry-Run/Live-Modus, virtuelle Alexa-Geräte, optionale Gerätesuche, TTS und Backup. Der Assistent ändert nichts automatisch; Aktionen wie `Gerätesuche aktivieren` müssen bewusst geklickt werden.
Unter `Wartung` gibt es zusätzlich eine lokale Systemprüfung für Konfiguration, Loxone-Zugang, TTS, virtuelle Alexa-Geräte, Gerätesuche und Backup. Diese Prüfung läuft beim Öffnen des Registers oder per Button und erzeugt keine dauernde Hintergrundlast. Bereiche mit Fehlern oder Hinweisen werden aufgeklappt, reine OK-/Info-Bereiche bleiben kompakt.
Im gleichen Register zeigt LoxEvo die verwendete `alexa-remote2`-Version. Die Paketauswahl ist auf die getestete Version `8.1.1` beschränkt. Eine Wartungsinstallation im Datenordner ersetzt das gebündelte Paket nicht; sie ist nur ein kompatibler Fallback. Versionswechsel des gebündelten Pakets erfolgen mit einem geprüften LoxEvo-Update und neuem Image-Build.
Im gleichen Register können die Einstellungen als Backup exportiert und später wieder importiert werden. Der Export enthält standardmässig die LoxEvo-Konfiguration und die reservierten Alexa-Geräte-IDs; die Alexa-Cookie-Datei kann bei Bedarf bewusst mit exportiert werden. LoxEvo merkt sich serverseitig den letzten Backup-Stand und empfiehlt ein neues Backup, wenn backup-relevante Einstellungen geändert wurden.
Zusätzlich kann dort ein Diagnosepaket exportiert werden. Es enthält Health-Status, Systemprüfung, Versionsinformationen, eine zusammengefasste Konfiguration und die letzten Ereignisse. Zugangsdaten, Admin-Passwort, Token und Hostnamen werden dabei nicht im Klartext ausgegeben.
Backup-Dateien können sensible Daten wie Loxone-Zugangsdaten, UUIDs und optional Amazon-Cookies enthalten und sollten deshalb privat bleiben.

Private Daten gehören in `data/`:

- `data/config.json`
- `data/Node.txt`
- `data/alexa-device-ids.json`
- `data/admin-token.json`, wenn der Admin-Schutz über die Web-UI aktiviert wurde

Dieser Ordner ist absichtlich von Git ausgenommen, damit keine Loxone-Zugangsdaten, UUIDs oder Alexa-Geräte-IDs veröffentlicht werden.
Alle privaten Werte werden nach der Installation über die Web-UI oder direkt in `data/config.json` gepflegt.
Bei einer Neuinstallation reicht es normalerweise, den Ordner `data/` zu sichern und später wieder in den Projektordner zu legen.

`data/Node.txt` enthält sensible Amazon-Sessiondaten für Alexa TTS. `data/config.json` enthält unter anderem Loxone-Zugangsdaten. LoxEvo setzt beim Schreiben dieser Dateien sowie beim Admin-Token best-effort private Dateirechte. Auf Docker-/LoxBerry-Systemen ist zusätzlich diese lokale Absicherung empfohlen:

```bash
chmod 700 data
chmod 600 data/Node.txt
chmod 600 data/config.json
```

Wenn der Container nicht als `root` läuft, muss der Besitzer der Dateien zum Container-Benutzer passen, sonst kann LoxEvo die Dateien nicht lesen oder aktualisieren. Die Systemprüfung zeigt für die Alexa-Cookie-Datei an, wenn sie für Gruppe oder andere Benutzer lesbar ist. `Node.txt` und Backups mit Cookie sollten nie ins GitHub-Repository geladen und nur bewusst exportiert werden.

Wichtig für Live-Tests: Die Web-UI zeigt und speichert Loxone-Zugangsdaten. LoxEvo sollte deshalb nur im eigenen LAN oder per VPN erreichbar sein und nicht direkt ins Internet freigegeben werden.

Optional kann in der Web-UI unter `Wartung` ein Admin-Passwort für sensible Bereiche aktiviert werden.

Wenn das Admin-Passwort gesetzt ist, verlangt LoxEvo für Konfiguration, Backup/Restore, Neustart, `alexa-remote2`-Update, TTS-Neuverbindung, Dry-Run-Umschaltung und Alexa-Gerätesuche-Start/Stopp technisch den Header `X-LoxEvo-Admin-Token`. Die Web-UI fragt das Admin-Passwort bei Bedarf ab und merkt es nur für die aktuelle Browser-Sitzung. Alexa-/Hue-Bridge, Loxone-Befehle, normale TTS-Endpunkte, Health, Protokoll, Einrichtung und Systemprüfung bleiben offen, damit bestehende Alexa- und Loxone-Aufrufe nicht brechen.

Das über die Web-UI gesetzte Admin-Passwort wird nicht im Klartext gespeichert. LoxEvo legt nur einen Hash im Datenordner ab. Der normale Backup-Export enthält diesen Hash nicht. Eine beschädigte oder unlesbare Schutzdatei schaltet den Schutz nicht ab: Geschützte Aktionen bleiben gesperrt, bis die Datei lokal wiederhergestellt oder `LOXEVO_ADMIN_TOKEN` gesetzt wird. Dieser Umgebungswert hat Vorrang und wird ausserhalb der Web-UI verwaltet.

Die Web-UI ist der empfohlene Konfigurationsweg. Aktuell können dort gepflegt werden:

- Loxone-Miniserver URL, Benutzer und Passwort
- Dry-Run/Live-Modus
- virtuelle Alexa-Geräte aus aktiven Befehlen
- frei definierbare Rubriken und Befehle mit Sprachname, Raum, Funktion, Aktion, Alexa-Modus, Loxone-Typ, UUID, Wert oder Pfad
- TTS-Aktivierung, Cookie-Datei, Lautstärken und Alexa-Gerätelisten
- TTS-Status mit klarer Fehlermeldung, falls Alexa noch nicht bereit ist

Die Oberfläche ist in klare Bereiche gegliedert:

- `Statuskontrolle`: kompakter Schnellcheck, Einrichtungsassistent und Hinweise zu Backup, Alexa und Loxone
- `Konfiguration`: Loxone, frei definierbare Befehle und TTS pflegen
- `Testen`: Loxone-Befehle und Alexa-TTS direkt aus der Web-UI prüfen
- `Aufrufe & Geräte`: fertige Schnittstellen aus der Konfiguration ansehen, Loxone-Befehle testen, URLs kopieren, TTS-Aufrufe prüfen und virtuelle Alexa-Geräte kontrollieren
- `Wartung`: Systemprüfung ausführen, Diagnose exportieren, Paketversionen prüfen, `alexa-remote2` verwalten, Backup exportieren und Backup importieren
- `Protokoll`: zuletzt simulierte oder gesendete Aktionen filtern, durchsuchen und bei Bedarf leeren; direkt wiederholte gleichartige Meldungen werden kompakt zusammengefasst

Die JSON-Ansicht bleibt als Expertenmodus erhalten.

Empfohlener Ablauf für neue Installationen:

1. LoxEvo starten und die Web-UI öffnen.
2. Loxone-Zugang eintragen und `Dry-Run aktiv` eingeschaltet lassen.
3. Erste Befehle in `Konfiguration -> Befehle und Sprachnamen` anlegen.
4. Unter `Aufrufe & Geräte` die Loxone-Aufrufe prüfen und unter `Testen` im Dry-Run ausführen.
5. Erst danach den Live-Modus aktivieren.
6. Optional TTS und virtuelle Alexa-Geräte einrichten. Wenn neue Alexa-Geräte gesucht werden sollen und SSDP/UDP 1900 belegt ist, kann der Assistent zur temporären Gerätesuche führen: Gerätesuche aktivieren, in der Alexa-App suchen, danach die Gerätesuche wieder beenden.

## Backup und Deinstallation

Backups werden in der Web-UI unter `Wartung` erstellt. Der normale Export enthält `config.json` mit Loxone-, Alexa-Bridge-, Befehls- und TTS-Einstellungen sowie `alexaDeviceIds` mit den reservierten Gerätezuordnungen. Alte Backups ohne diesen Block bleiben importierbar; kollidierende IDs werden nicht über bestehende Zuordnungen geschrieben. Die Alexa-Cookie-Datei `Node.txt` wird nur exportiert, wenn der entsprechende Haken gesetzt ist, weil diese Datei Zugriffsdaten für das Amazon-Konto enthalten kann. Der Admin-Passwort-Hash wird nicht im normalen Backup exportiert. Backup-Dateien enthalten private Installationsdaten und sollten nicht veröffentlicht werden.

Nach einem Export schreibt LoxEvo im Datenordner zusätzlich einen kleinen Backup-Status. Darin wird kein Klartext-Passwort gespeichert, sondern ein Hash der backup-relevanten Einstellungen. Als backup-relevant gelten Loxone-Zugang, Befehle, Räume, Alexa-Bridge, Gerätesuche, TTS-Einstellungen, Geräteauswahl, Lautstärken und Server-Einstellungen. Reine Betriebszustände wie Dry-Run/Live-Modus werden bewusst ignoriert. Die Statuskontrolle zeigt dadurch an, ob seit dem letzten Export ein neues Backup empfohlen ist und welche Bereiche betroffen sind.

Beim Import legt LoxEvo zuerst eine Sicherung der aktuellen Konfiguration im lokalen Datenordner an und schreibt danach die importierte Konfiguration. Wenn im Backup ein Cookie enthalten ist, wird es ebenfalls in den konfigurierten Cookie-Pfad geschrieben.
Installierte npm-Pakete werden nicht in die Backup-Datei aufgenommen. Das getestete AlexaRemote-Paket kommt aus dem Docker-Image beziehungsweise aus `npm ci`; nach einer frischen Wiederherstellung ist dafür keine Wartungsinstallation nötig. Vorhandene Zusatzinstallationen im Ordner `data/` bleiben unverändert.

Eine normale Deinstallation entfernt den Container:

```bash
docker compose down
```

Damit bleiben der vollständige Ordner `data/`, die Geräte-ID-Zuordnungen, die Admin-Datei und lokal installierte Wartungspakete bewusst erhalten. Für eine vollständige Entfernung danach den Projektordner `/mnt/docker/loxevo` nur nach privater Sicherung löschen und bei Bedarf das lokale Image `loxevo:local` sowie ungenutzten Docker-Build-Cache entfernen.

Wenn der optionale Discovery-Helper installiert wurde, kann er so entfernt werden:

```bash
sudo systemctl disable --now loxevo-discovery-helper.service
sudo rm -f /etc/systemd/system/loxevo-discovery-helper.service
sudo rm -f /usr/local/sbin/loxevo-discovery-helper
sudo rm -f /etc/loxevo-discovery-helper.env
sudo systemctl daemon-reload
```

Echte Loxone-Requests aktivieren:

```json
"loxone": {
  "dryRun": false
}
```

## Befehls-API

```text
POST http://<loxberry>:8080/api/command
Content-Type: application/json

{"command":"beispiel_befehl"}
```

Die Befehle werden in der Web-UI frei angelegt. Der Name `beispiel_befehl` steht hier nur als Platzhalter; in deiner Installation kann jeder aktive Befehl einen eigenen Schlüssel, Anzeigenamen, Sprachnamen, Raum, Funktion und Aktion bekommen.

Unterstützte Loxone-Befehlstypen:

- `changeTo`: `/jdev/sps/io/<uuid>/changeTo/<wert>` für Szenen, Werte oder Zustände
- `direct`: `/jdev/sps/io/<uuid>/<wert>` für Befehle wie `FullUp`, `FullDown`, `on`, `off` oder Nummernwerte
- `pulse`: `/jdev/sps/io/<uuid>/pulse` für Taster
- `raw`: frei definierter Pfad, optional mit `{uuid}`, `{value}` oder `{command}`

Für `changeTo`, `direct` und `pulse` prüft LoxEvo die Loxone UUID formal. Gültig sind Loxone UUIDs im üblichen Loxone-Format `8-4-4-16`, zum Beispiel `2030c0ad-02a5-5919-ffffba27bfcae6ca`, im Standardformat `8-4-4-4-12` sowie als 32 Hex-Zeichen ohne Bindestriche. In der Web-UI wird ein ungültiges UUID-Feld direkt markiert; beim Speichern wird die Konfiguration ebenfalls geprüft. Bestehende fehlerhafte Befehle blockieren den Start der Web-UI nicht, müssen aber vor dem Speichern korrigiert werden.

Letzte Aktionen:

```text
GET http://<loxberry>:8080/api/events
```

Dry-Run per API umschalten:

```text
PUT http://<loxberry>:8080/api/dry-run
Content-Type: application/json

{"enabled":true}
```

Kurzform:

```text
POST http://<loxberry>:8080/command/beispiel_befehl
```

Die alte Kurzform `/light/<raum>/<szene>` bleibt vorerst als Legacy-Einstieg erhalten, wenn eine alte `rooms`-Konfiguration vorhanden ist.

## Virtuelle Alexa-Geräte

Wenn `alexaBridge.enabled` aktiv ist, bietet LoxEvo jeden aktiven Befehl als virtuelles Alexa-Gerät an, bei dem `Als Alexa-Gerät anbieten` aktiv ist. In der Web-UI unter `Konfiguration -> Alexa-Geräte` kann die lokale Brücke aktiviert werden.

Technisch ist das ein lokaler Hue-kompatibler V1-Bridge-Eingang nur für Alexa-Discovery und Ein/Aus-Befehle. Es wird keine Hue-Bridge und keine Hue-Lampe benötigt; LoxEvo nutzt nur das lokale Discovery/API-Verhalten, damit Alexa ohne eigene Cloud-Skill-Entwicklung virtuelle Geräte finden kann.
Alexa merkt sich bereits gefundene Geräte und deren Typ teilweise dauerhaft. Wenn Gerätenamen, Befehle oder der Gerätetyp geändert wurden, sollten die alten LoxEvo-Geräte in der Alexa-App gelöscht und danach neu gesucht werden.
Wenn Alexa gelöschte alte Geräte trotz bereinigter LoxEvo-Geräteliste wiederfindet, kann unter `Konfiguration -> Alexa-Geräte` eine neue Alexa-Bridge-ID erzeugt werden. Danach die Konfiguration speichern, LoxEvo neu starten, alte LoxEvo-Geräte in Alexa löschen und die Gerätesuche erneut starten.
Für die Fehlersuche kann im Register `Protokoll` das `Alexa-Bridge Debug-Protokoll` aktiviert werden. Dann protokolliert LoxEvo einzelne Alexa/Hue-Abfragen und Antworten. Im Normalbetrieb sollte die Option deaktiviert bleiben, damit das Protokoll übersichtlich bleibt.

Für die Gerätesuche muss LoxEvo im gleichen LAN wie die Echo-Geräte erreichbar sein. Im Docker/LoxBerry-Betrieb ist `network_mode: host` deshalb der empfohlene Modus, weil SSDP/UDP 1900 sonst oft nicht sauber bis in den Container gelangt.
Für neuere Echo-Geräte sollte die Alexa-Bridge über Port 80 erreichbar sein. Die Web-UI kann weiter auf Port 8080 laufen; LoxEvo startet bei abweichendem `alexaBridge.advertisePort` einen zusätzlichen Alexa/Hue-HTTP-Listener.
SSDP/UDP 1900 wird nur für die Suche neuer Alexa-Geräte gebraucht. Bereits gefundene Geräte können danach normalerweise weiter über den Alexa/Hue-HTTP-Port bedient werden. Wenn LoxBerry-`ssdpd` oder ein anderer SSDP-Dienst den Port 1900 belegt, zeigt LoxEvo pro Prozesslauf einmal eine Info: vorhandene Geräte funktionieren weiter, neue Geräte werden aber wahrscheinlich nicht gefunden, bis die Gerätesuche kurz aktiviert wird.

Optional kann auf dem LoxBerry-Host ein enger Discovery-Helper installiert werden. Er pausiert für die Gerätesuche nur die Dienste `ssdpd` und `lbssdpd` und startet sie danach wieder. Der Helper führt keine freien Shell-Befehle aus und ist nur lokal auf `127.0.0.1` erreichbar.
Dieser Schritt wird nicht automatisch durch den Docker-Container ausgeführt, weil dafür bewusst Host-/Root-Rechte nötig sind. Er ist nur erforderlich, wenn UDP 1900 belegt ist und neue Alexa-Geräte gesucht werden sollen.

```bash
cd /mnt/docker/loxevo
sudo sh tools/install-discovery-helper.sh
```

Danach kann die Gerätesuche in der Web-UI per Button gesteuert werden:

1. `Konfiguration -> Alexa-Gerätesuche` öffnen.
2. `Gerätesuche aktivieren` klicken.
3. In der Alexa-App nach neuen Geräten suchen.
4. Nach der Suche `Gerätesuche beenden` klicken.

Damit wird dem LoxBerry der SSDP-Dienst nicht dauerhaft weggenommen. Die Buttons funktionieren nur, wenn der optionale Host-Helper installiert und gestartet ist.

Typischer Ablauf:

```text
Alexa-App -> Geräte -> + -> Gerät hinzufügen -> Andere -> Geräte suchen
```

Danach kann ein Befehl über den angezeigten Gerätenamen ausgelöst werden:

```text
Alexa, <Gerätename> an
```

LoxEvo bietet zwei Alexa-Modi pro Befehl. Ohne Angabe gilt `switch`: `an` löst den Befehl aus, `aus` sucht einen passenden Aus-Befehl mit gleichem Raum und gleicher Funktion. Für einzelne Auslöser ohne dauerhaften Ein/Aus-Zustand kann in der Web-UI `action` gewählt werden. Dann löst nur `an` den Befehl aus, `aus` wird bewusst ignoriert und der interne virtuelle Zustand wird kurz danach wieder zurückgesetzt.
Wichtig: Wegen der lokalen Hue-Emulation sieht Alexa auch `action` weiterhin als On/Off-Gerät. Ein echter Alexa-Button oder Skill-Gerätetyp kann über diese Schnittstelle nicht übergeben werden.

Pro Befehl kann ausserdem gesteuert werden, ob er als eigenes Alexa-Gerät angeboten wird. Das ist vor allem für interne Aus-Befehle praktisch: Ein Befehl wie `kueche_licht_aus` kann aktiv bleiben, muss aber nicht als separates Gerät in der Alexa-App erscheinen. Sichtbare `switch`-Befehle können über `Aus-Befehl (optional)` explizit auf diesen internen Aus-Befehl verweisen; ohne Angabe sucht LoxEvo weiterhin automatisch nach einem aktiven Aus-Befehl mit gleichem Raum und gleicher Funktion. `action`-Befehle nutzen keinen Aus-Befehl, damit einzelne Auslöser nicht versehentlich beim Ausschalten erneut reagieren.

Wenn ein Aus-Befehl nicht als Alexa-Gerät angeboten wird, braucht Alexa trotzdem ein sichtbares Ziel für die Sprache. Für Sätze wie `Alexa, Licht Küche aus` empfiehlt sich entweder ein sichtbares Basis-Gerät `Licht Küche` mit passendem Aus-Befehl oder eine Alexa-Gruppe `Küche`, in der die sichtbaren Küchen-Geräte liegen.

**Wer sagt „OK“?** Alexas eigene Antwort und die optionale Sprachausgabe von LoxEvo sind unabhängig. Unter **Konfiguration → Alexa TTS → Ansageregel für alle Alexa-Befehle** legst du fest, welche Ansagen aus den Befehlskarten erlaubt sind:

- **Befehlseinstellung ohne reines „OK“** (Standard): Ein einfacher Text wie „OK“ oder „Okay“ bleibt gespeichert, wird aber nicht gesprochen. Ein individueller Text wie „Nachtbeleuchtung aktiviert“ oder eine ausdrücklich gewählte Phrase wird ausgegeben.
- **Befehlseinstellung inklusive „OK“**: Wähle diesen Modus, wenn ein als eigener Text eingetragenes „OK“ gesprochen werden soll.
- **Keine LoxEvo-Ansage**: LoxEvo sendet nach dem Schalten keine zusätzliche Ansage. Ob Alexa selbst spricht oder einen Ton ausgibt, bestimmt Alexa.

Unter **LoxEvo-Ansage für diesen Befehl** ist genau eine Auswahl aktiv: **Keine zusätzliche Ansage**, **Eigener Text** oder **Alexa-Bestätigungsphrase**. Beide Sprachvarianten werden von LoxEvo angefordert. Bei der Phrase wählt Alexa den Wortlaut; dein gespeicherter Text wird nicht mitgesendet. Als Ziel kannst du ein Echo wählen oder die Standard-TTS-Ziele verwenden.

**Ausgabe auf (Echo oder Gruppe)** zeigt benannte Echos, erkannte Gruppen aus den Standard-, Alle- oder Alarm-Gerätelisten und das bereits gewählte Ziel. **Weitere Geräte anzeigen** blendet für diesen Befehl auch App-Geräte wie „This Device“ und andere Ziele ein. Gleichnamige Einträge werden durch ihre Gerätekennung unterschieden. Ein gespeichertes Ziel bleibt selbst dann ausgewählt, wenn das Inventar gerade nicht verfügbar ist.

Bei gleichgerichteten Hue-Aufträgen innerhalb von zwei Sekunden fordert LoxEvo pro erkanntem Echo nur die erste generische Bestätigung an: „OK“ oder Phrase. Das gilt auch für eine Gruppe und eines ihrer Mitglieder, wenn das lokale Alexa-Inventar die Gruppe auflösen kann. Ohne vollständiges Inventar lassen sich nur gleiche Zielkennungen erkennen. Die Ansage bestätigt den ersten erfolgreichen Auftrag, nicht die ganze Gruppe.

Die lokale Hue-Schnittstelle liefert LoxEvo weder die Seriennummer des mithörenden Echos noch eine Rückmeldung über dessen Lautsprecher. Eine zweite TTS-Ausgabe „nur wenn Alexa nichts gesagt hat“ ist deshalb nicht zuverlässig möglich. Im [Amazon-Kurzmodus](https://digprjsurvey.amazon.com/csad/help/node/GG8YE9UVRUGMH29Z) kann ein kurzer Ton die gesprochene Bestätigung ersetzen. Im Protokoll verbindet **Ablauf** den einzelnen Schaltauftrag mit seiner optionalen TTS-Antwort. Eine native Alexa-Ansage erscheint dort nicht.

Das Schalten wartet nie auf diese Ansage. Im Dry-Run erfolgt keine LoxEvo-Schaltbestätigung. Explizite TTS-Meldungen (auch mit dem Text „OK“) und Alarme werden durch diese Einstellung nicht unterdrückt. Im **Protokoll → Alexa** zeigt `alexa-command` die Wartezeit vor dem Schalten und die Loxone-Anfragedauer; `alexa-confirmation` zeigt die Dauer der TTS-Anfrage. Der tatsächliche Beginn der Wiedergabe am Echo ist nicht messbar.

## Praxisbeispiele

Die folgenden Beispiele zeigen typische LoxEvo-Konfigurationen aus der Web-UI. Sie sind als Nachbauhilfe gedacht: Die UUIDs, Werte und Namen müssen zur eigenen Loxone-Installation passen.

### Lichtszene als eigenes Alexa-Gerät

Typisch für einzelne Lichtszenen wie `Licht Essbereich Ambient` oder `Licht Essbereich Hell`. Alexa sieht jede Szene als eigenes virtuelles Gerät. Beim Einschalten wird die Szene aktiviert, beim Ausschalten wird direkt der hinterlegte Aus-Wert gesendet.

![Praxisbeispiel Lichtszene Ambient](docs/Images/praxis-licht-ambient.png)

```text
Befehl-Schlüssel: essbereich_licht_ambient
Anzeigename:       Licht Essbereich Ambient
Sprachname:        Licht Essbereich Ambient an
Rubrik:            Licht
Raum:              essbereich
Funktion:          licht
Aktion/Szene:      ambient
Befehlstyp:        changeTo
Loxone UUID:       <uuid-des-lichtbausteins>
Wert/Befehl:       2
Aus-Wert/Pfad:     778
Alexa-Modus:       Schalter: Ein/Aus
Befehl verwenden:  aktiv
Als Alexa-Gerät:   aktiv
Rückmeldung:       optional
```

Für eine helle Szene bleibt die Struktur gleich, nur `Aktion/Szene` und `Wert/Befehl` wechseln, zum Beispiel `hell` und `777`. Der Vorteil dieser Variante ist, dass jede Szene direkt per Sprache, App oder Routine erreichbar ist. Der Nachteil: Pro Szene erscheint ein eigenes Alexa-Gerät.

![Praxisbeispiel Lichtszene Hell](docs/Images/praxis-licht-hell.png)

### Licht mit einfachem Raum-Aus

Wenn der kurze Satz `Alexa, Licht Küche aus` funktionieren soll, ist meist ein sichtbares Basis-Gerät pro Raum am einfachsten. Dieses Gerät schaltet bei `ein` eine Standardszene, zum Beispiel Ambient, und bei `aus` den zentralen Aus-Wert des Lichtbausteins.

![Praxisbeispiel Licht mit Raum-Aus](docs/Images/praxis-licht-raum-aus.png)

```text
Befehl-Schlüssel:  kueche_licht
Anzeigename:       Licht Küche
Sprachname:        Licht Küche
Rubrik:            Licht
Raum:              kueche
Funktion:          licht
Aktion/Szene:      ambient
Befehlstyp:        changeTo
Loxone UUID:       <uuid-des-lichtbausteins>
Wert/Befehl:       1
Aus-Wert/Pfad:     778
Alexa-Modus:       Schalter: Ein/Aus
Befehl verwenden:  aktiv
Als Alexa-Gerät:   aktiv
```

Damit gilt:

```text
Alexa, Licht Küche ein  -> sendet Wert 1
Alexa, Licht Küche aus  -> sendet Aus-Wert 778
```

Für diesen einfachen Fall ist kein separater Hilfsbefehl `kueche_licht_aus` nötig. Ein separater interner Aus-Befehl ist nur noch sinnvoll, wenn mehrere sichtbare Befehle denselben komplexeren Aus-Ablauf nutzen sollen.

### Lüftung als Ein/Aus-Schalter

Für Lüfter oder einfache digitale Loxone-Befehle reicht ein einziges Alexa-Gerät. `Wert/Befehl` schaltet ein, `Aus-Wert/Pfad` schaltet aus.

![Praxisbeispiel Lüftung](docs/Images/praxis-lueftung.png)

```text
Befehl-Schlüssel:  lueftung_bad
Anzeigename:       Lüftung Bad
Sprachname:        Lüftung Bad
Rubrik:            Lüftung
Raum:              bad
Funktion:          lueftung
Aktion/Szene:      ein
Befehlstyp:        direct
Loxone UUID:       <uuid-des-lüfters>
Wert/Befehl:       on
Aus-Wert/Pfad:     off
Alexa-Modus:       Schalter: Ein/Aus
Befehl verwenden:  aktiv
Als Alexa-Gerät:   aktiv
```

Damit gilt:

```text
Alexa, Lüftung Bad ein  -> sendet on
Alexa, Lüftung Bad aus  -> sendet off
```

Ein separater Befehl `lueftung_bad_aus` wird in dieser Variante nicht mehr benötigt.

### Rollladen mit Auf und Zu

Rollläden passen gut als Schalter, auch wenn Alexa sie technisch als lokales On/Off-Gerät sieht. `ein` kann für `FullUp` verwendet werden, `aus` für `FullDown`.

![Praxisbeispiel Rollladen](docs/Images/praxis-rollladen.png)

```text
Befehl-Schlüssel:  rollladen_essbereich
Anzeigename:       Rollladen Essbereich
Sprachname:        Rollladen Essbereich
Rubrik:            Rollladen
Raum:              essbereich
Funktion:          rollladen
Aktion/Szene:      auf
Befehlstyp:        raw
Spezialpfad:       /jdev/sps/io/<uuid>/FullUp
Aus-Wert/Pfad:     /jdev/sps/io/<uuid>/FullDown
Alexa-Modus:       Schalter: Ein/Aus
Befehl verwenden:  aktiv
Als Alexa-Gerät:   aktiv
```

Damit gilt:

```text
Alexa, Rollladen Essbereich ein  -> FullUp
Alexa, Rollladen Essbereich aus  -> FullDown
```

Für natürlichere Sprache können Alexa-Routinen genutzt werden:

```text
Routine "Rollladen Essbereich auf" -> Rollladen Essbereich einschalten
Routine "Rollladen Essbereich zu"  -> Rollladen Essbereich ausschalten
```

### Einmalaktion oder Ausführungsbefehl

Für Befehle, die keinen echten Ein/Aus-Zustand haben, wird `Alexa-Modus: Aktion` verwendet. Das ist passend für Pulse, Szenen, Reinigungsbereiche, einzelne Auslöser oder andere Befehle, bei denen nur das Einschalten relevant ist.

![Praxisbeispiel Einmalaktion](docs/Images/praxis-aktion.png)

```text
Befehl-Schlüssel:  roboter_bad
Anzeigename:       Reinigung Bad
Sprachname:        Reinigung Bad
Rubrik:            Reinigung
Raum:              bad
Funktion:          reinigung
Aktion/Szene:      bad
Befehlstyp:        direct
Loxone UUID:       <uuid-des-befehls>
Wert/Befehl:       10
Alexa-Modus:       Aktion: nur Einschalten ausführen
Befehl verwenden:  aktiv
Als Alexa-Gerät:   aktiv
```

Damit gilt:

```text
Alexa, Reinigung Bad ein -> sendet Wert 10
Alexa, Reinigung Bad aus -> wird bewusst ignoriert
```

Eine Aktion wird von Alexa wegen der lokalen Hue-Emulation trotzdem als On/Off-Gerät angezeigt. LoxEvo setzt den internen Zustand danach wieder zurück, damit die Aktion später erneut ausgelöst werden kann.

### TTS aus Loxone

TTS-Meldungen werden in Loxone über einen virtuellen Ausgang an LoxEvo gesendet. Wichtig ist der LoxEvo-Port `8080`, nicht der alte Node-RED-Port `1880`.

```text
Virtueller Ausgang:
Adresse: http://<loxberry-ip>:8080/
Verbindung nach Senden schliessen: aktiv
```

Für eine normale Meldung:

```text
Befehl bei EIN:     /kochen
HTTP-Methode bei EIN: POST
HTTP-Body bei EIN: Ist die Schlafzimmer- und Bürotür geschlossen? Viel Spass beim Kochen!
Befehl bei AUS:     leer lassen
```

Der Pfad nach dem Slash ist nur der Name des Aufrufs und hilft im LoxEvo-Protokoll. Gesprochen wird der Text aus dem HTTP-Body. Reservierte Kurzpfade sind:

```text
/alarm       -> Alarm-Geräte und Alarm-Lautstärke
/lautstaerke -> Body ist eine Zahl von 0 bis 100
```

Wenn während der Entwicklung Geräte mehrfach gefunden wurden, alte LoxEvo-Testgeräte in der Alexa-App löschen und danach erneut suchen. Die aktuellen Geräte-IDs sind pro Befehl stabil, damit spätere Konfigurationsänderungen weniger Durcheinander erzeugen.

## TTS-API

Echo-Geräte müssen nicht manuell geraten werden: In der Web-UI unter `Konfiguration -> TTS-Geräte` kann LoxEvo die Geräteliste aus dem verbundenen Alexa-Konto laden. Dabei werden Name und Seriennummer angezeigt und per Checkbox in Standard-, Alle- oder Alarm-Geräte übernommen. Standardmässig zeigt LoxEvo nur echte Echo-Geräte an; weitere Alexa-Gerätetypen wie Gruppen, TV oder App-Geräte können bei Bedarf eingeblendet werden.

Normale Sprachausgabe:

```text
POST http://<loxberry>:8080/tts/speak
Body: Dies ist eine Beispielmeldung.
```

Alarm:

```text
POST http://<loxberry>:8080/tts/alarm
Body: Achtung, Alarm wurde ausgelöst.
```

Lautstärke:

```text
POST http://<loxberry>:8080/tts/volume
Body: 70
```

`/tts/speak` spricht schnell mit der aktuell am Echo eingestellten Lautstärke. `/tts/alarm` nutzt immer die Alarm-Lautstärke und übersteuert damit die aktuelle Echo-Lautstärke für diese Ausgabe. Der separate Lautstärke-Aufruf setzt die Lautstärke der Alle-Geräte, sonst der Standard-Geräte. `/tts/lautstaerke` bleibt als Alias für bestehende Aufrufe nutzbar.

Loxone-Kurzpfade für virtuelle Ausgangsbefehle:

```text
POST http://<loxberry>:8080/meldung
Body: Dies ist eine Beispielmeldung.

POST http://<loxberry>:8080/alarm
Body: Achtung, Alarm wurde ausgelöst.

POST http://<loxberry>:8080/lautstaerke
Body: 70
```

Das Prinzip ist bewusst einfach: `alarm` nutzt die Alarm-Geräte, `lautstaerke` setzt die Lautstärke, alle anderen Namen sprechen den Text aus dem Body auf den Standard-Geräten. LoxEvo beantwortet diese Kurzpfade sofort und sendet die Alexa-Ausgabe im Hintergrund, damit Loxone nicht auf die TTS-Ausführung warten muss.

## Loxone TTS einrichten

Der empfohlene Weg in Loxone ist ein zentraler virtueller Ausgang für LoxEvo und darunter mehrere virtuelle Ausgangsbefehle.

### Zentraler virtueller Ausgang

In Loxone Config einen virtuellen Ausgang anlegen, zum Beispiel `LoxEvo TTS`.

```text
Adresse:
http://<loxberry-ip>:8080/

Verbindung nach Senden schliessen:
aktiviert
```

Beispiel:

```text
Adresse:
http://<loxberry-ip>:8080/
```

Die Web-UI von LoxEvo läuft standardmässig auf Port `8080`. Der Alexa/Hue-Port `80` ist nur für die virtuelle Alexa-Gerätesuche relevant, nicht für diese Loxone-TTS-Aufrufe.

### Normale Sprachausgabe

Für jede Meldung einen virtuellen Ausgangsbefehl unter dem LoxEvo-Ausgang anlegen.

```text
Befehl bei EIN:
/hinweis

HTTP-Header bei EIN:
leer lassen

HTTP-Methode bei EIN:
POST

HTTP-Body bei EIN:
Dies ist eine Beispielmeldung aus Loxone.

Befehl bei AUS:
leer lassen
```

Der Pfad nach dem Slash ist frei wählbar. LoxEvo nutzt ihn als Namen im Protokoll. Gesprochen wird der Text aus `HTTP-Body bei EIN`.
Alternativ kann in `Befehl bei EIN` auch die komplette URL stehen, zum Beispiel `http://<loxberry-ip>:8080/hinweis`. Übersichtlicher ist aber der zentrale virtuelle Ausgang mit kurzer Pfadangabe.

Weitere rein beispielhafte Meldungen:

```text
Befehl bei EIN: /luefter_dusche_manuell_aus
HTTP-Body bei EIN: Lüfter Dusche wurde manuell ausgeschaltet. Bitte Lüfter wieder einschalten oder Fenster öffnen.

Befehl bei EIN: /abwesenheit_aktiv
HTTP-Body bei EIN: Abwesenheitsmodus aktiviert. Alle Fenster sind geschlossen.

Befehl bei EIN: /waschmaschine
HTTP-Body bei EIN: Wäsche ist fertig. Bitte Wäsche entnehmen.
```

Normale Meldungen werden auf den in LoxEvo konfigurierten `Standard-Geräten` gesprochen.

### Alarm aus Loxone

Für Alarmmeldungen den reservierten Pfad `/alarm` verwenden.

```text
Befehl bei EIN:
/alarm

HTTP-Header bei EIN:
leer lassen

HTTP-Methode bei EIN:
POST

HTTP-Body bei EIN:
Achtung, Alarm wurde ausgelöst.

Befehl bei AUS:
leer lassen
```

Alarm nutzt die in LoxEvo konfigurierten `Alarm-Geräte` und setzt für diese Ausgabe die `Alarm-Lautstärke`. Wenn Alexa die vorherige Lautstärke liefert, stellt LoxEvo sie nach der Alarm-Ausgabe wieder her. Der Alarm wird pro Loxone-Aufruf genau einmal gesendet.

SSML kann ebenfalls als Body verwendet werden, wenn Alexa es akzeptiert:

```xml
<speak><prosody pitch="high">Please leave the house. The police has already been called.</prosody><audio src="soundbank://soundlibrary/scifi/amzn_sfx_scifi_alarm_03"/></speak>
```

Solche Alarmtexte unbedingt live testen, bevor sie für einen echten Alarm verwendet werden. Amazon kann SSML- oder Soundbank-Unterstützung je nach Gerät, Region oder Alexa-API-Verhalten unterschiedlich behandeln.

### Lautstärke aus Loxone setzen

Für eine reine Lautstärke-Änderung den reservierten Pfad `/lautstaerke` verwenden. Der Body muss eine Zahl zwischen `0` und `100` enthalten.

```text
Befehl bei EIN:
/lautstaerke

HTTP-Header bei EIN:
leer lassen

HTTP-Methode bei EIN:
POST

HTTP-Body bei EIN:
70

Befehl bei AUS:
leer lassen
```

Dieser Aufruf setzt die Lautstärke der `Alle-Geräte`, falls dort Geräte konfiguriert sind. Wenn `Alle-Geräte` leer ist, nutzt LoxEvo die `Standard-Geräte`.

Wenn die Lautstärke in Loxone über Radiotasten, Status oder einen Wertbaustein ausgewählt wird, kann der Wert direkt an LoxEvo übergeben werden. Wichtig ist nur, dass im HTTP-Body am Ende eine Zahl zwischen `0` und `100` steht.

Typisches Beispiel mit einem Loxone-Wert:

```text
Befehl bei EIN:
/lautstaerke

HTTP-Header bei EIN:
leer lassen

HTTP-Methode bei EIN:
POST

HTTP-Body bei EIN:
<v>

Befehl bei AUS:
leer lassen
```

`<v>` ist der von Loxone eingesetzte aktuelle Wert des Ausgangsbefehls. Wenn der vorgeschaltete Baustein also `10`, `40`, `70` oder `100` liefert, setzt LoxEvo genau diese Alexa-Lautstärke. Die Schreibweise des Pfads ist unkritisch: `/Lautstaerke` und `/lautstaerke` werden gleich behandelt.

Für Radiotasten empfiehlt sich, direkt Prozentwerte als Ausgabewerte zu verwenden:

```text
Taste 1 -> 10
Taste 2 -> 20
Taste 3 -> 30
Taste 4 -> 40
Taste 5 -> 50
Taste 6 -> 70
Taste 7 -> 100
```

### Zielgeräte in LoxEvo

Die Echo-Zielgeräte werden nicht in Loxone gepflegt, sondern in LoxEvo:

```text
Konfiguration -> TTS-Geräte -> Alexa-Geräte suchen
```

Dort können Geräte per Checkbox zugeordnet werden:

- `Standard`: normale TTS-Meldungen
- `Alle`: Lautstärke-Aufrufe oder gemeinsame Gruppen
- `Alarm`: Alarmmeldungen mit Alarm-Lautstärke

Dadurch bleiben Loxone-Ausgänge einfach: Loxone sendet nur Pfad und Text, LoxEvo entscheidet anhand der Konfiguration, welche Echo-Geräte sprechen.

## Alexa2Lox-kompatibler TTS-Aufruf

Zusätzlich gibt es einen Alexa2Lox-ähnlichen Einstieg für Systeme, die TTS lieber mit Query-Parametern auslösen:

```text
GET http://<loxberry>:8080/admin/plugins/alexa2lox/tts.php?device=ALL&text=Hallo&vol=50
GET http://<loxberry>:8080/admin/plugins/alexa2lox/tts.php?d=ALL&t=Hallo&vol=50
```

Unterstützt:

- `device`, `devices` oder `d`
- `text` oder `t`
- `vol`
- `device=ALL`
- Text `0` wird standardmässig ignoriert
- `ss` und `Grad` werden für bessere Aussprache normalisiert

Hinweis: Auch dieser kompatible Einstieg nutzt die TTS-Gerätelisten aus der Web-UI. Mit `device=ALL` werden die `Alle-Geräte` genutzt, sonst die `Standard-Geräte`.

## Lizenz

LoxEvo ist source-available veröffentlicht: Der Code darf auf GitHub gelesen und geprüft werden, ist aber ohne separate schriftliche Erlaubnis nicht zur Nutzung, Weitergabe, Veröffentlichung, zum Betrieb in eigenen Installationen oder zur Erstellung abgeleiteter Versionen freigegeben. Details stehen in [LICENSE](LICENSE).
