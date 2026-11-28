# Changelog

Alle nennenswerten Änderungen an LoxEvo werden in dieser Datei gesammelt.

## 1.0.33 - 2026-11-28

- Globale Kartenansagen haben nur noch zwei Zustände: **Ein** verwendet die Auswahl pro Karte, **Aus** unterbindet alle Kartenansagen. Ein bestehendes globales Aus bleibt beim Update erhalten. Normale TTS-Meldungen, Alarme und Alexas eigene Antwort sind unabhängig davon.
- Beim Update werden erkannte Lichtkarten einmalig auf **Keine zusätzliche Ansage** gestellt, ohne Text, Ziel oder Alexa-Zuordnung zu löschen. Jede Lichtkarte lässt sich wieder aktivieren. Bei anderen Befehlen bleiben bisher stumme OK-Texte stumm.
- **Ausgabe auf** in der Befehlskarte zeigt standardmässig nur benannte Echos, konfigurierte Gruppen und das gespeicherte Ziel. Weitere Geräte lassen sich pro Karte einblenden; bestehende Zuordnungen bleiben auch ohne Geräteinventar erhalten.

## 1.0.32 - 2026-11-27

- Pro Schaltbefehl wahlweise eigener Text oder Alexa-Bestätigungsphrase auf einem gewählten Echo oder den Standardzielen. Die Phrase ersetzt die Textausgabe, ohne den gespeicherten Text zu löschen. Ohne expliziten globalen Modus bleibt ein einfacher OK-Text stumm. Bei zeitnahen gleichgerichteten Aufträgen wird die generische Bestätigung pro erkanntem Echo nur einmal angefordert, auch wenn eine Gruppe und ein enthaltenes Einzelgerät als Ziele gewählt sind. Alexas eigene Antwort, explizite TTS-Meldungen und Alarme bleiben unabhängig.
- Reguläre Loxone-Befehle ohne gültige Erfolgsantwort gelten als unbestätigt. Das RAM-Protokoll verbindet Schalten, Zeitmessung, Rückmeldeentscheidung und TTS-Ergebnis. Raw-Aufrufe behalten freie Antwortformate.
- Bei unbekannter vorheriger Lautstärke wird der Alarm ohne erfundene Wiederherstellung ausgeführt. Fehlende Einzelziele werden getrennt von der Alexa-Anmeldung und vom Inventarstatus angezeigt.
- Konfigurationsänderungen aus veralteten Browserfenstern werden abgelehnt, ohne Entwürfe zu verwerfen. Formular und JSON nutzen denselben Speicherablauf, mit sofortiger Rückmeldung vor den Statusabfragen. Bei einem Schreibfehler werden bereits ersetzte Importdateien zurückgenommen.
- Unveränderte Helper-Installationen erfordern keinen Neustart; bei geänderter Datei wird der Dienst neu gestartet. Die Systemprüfung zeigt den aktiven Port und, sofern verfügbar, Build- und Helper-Stand.
- Einzelne Hue-Geräte werden über ihre bestehende ID nachgeschlagen, ohne pro Anfrage alle Geräte zu sortieren. Das Protokoll trennt Wartezeit und Loxone-Aufruf von der optionalen TTS-Anfrage. Doppelte Zielkennungen und sich überschneidende native Alexa-Gruppen werden vor der Ausgabe aufgelöst.
- Der Discovery-Helper muss eine gültige Statusantwort liefern. Abhängigkeiten der HTTP-Komponenten aktualisiert, ohne die getestete AlexaRemote-Version zu ändern. [Prüfung und Grenzen](docs/validation-confirmations.md).

## 1.0.31 - 2026-11-09

- Loxone-Auswahlassistent: Dimmer sowie direkte Switch-/Dimmer-Unterelemente einer LightControllerV2 können als Ein/Aus-Entwurf übernommen werden. Dimmer schalten auf ihre letzte Helligkeit ein. Zusammengesetzte Steuerungsadressen einschließlich Groß-/Kleinschreibung des Eingangszusatzes bleiben als vollständige Raw-Ein-/Aus-Pfade erhalten; bestehende UUID-Verarbeitung und gespeicherte Befehle bleiben unverändert.
- Geschützte oder eingeschränkte übergeordnete Bausteine sperren auch ihre Unterelemente. Fremde, mehrdeutige und nicht geprüfte Steuerungsadressen werden nicht automatisch übernommen. Farb- und Zentralsteuerungen erhalten keine pauschalen Schaltprofile.
- Bausteine sind nach Raum und übergeordnetem Baustein gruppiert. Die Auswahl zeigt den vollständigen Kontext; nicht unterstützte Einträge haben eine begründete Sperre, ein deaktiviertes Aktionsfeld und einen erkennbar deaktivierten Hinzufügen-Button. Leere technische Vorschauen und veraltete Eingabewerte nach Filterwechsel entfallen.
- Dublettenprüfung vergleicht den tatsächlichen Aufruf, auch zwischen Raw- und Direct-/changeTo-Befehlen. Einzelne Lichtkreise werden nicht mehr als Zuordnung der gesamten Lichtsteuerung gezählt.
- Tests für Adressen, Rechtevererbung, Entwürfe, Speicherung, Ein/Aus-Aufrufe, Filter und mobile Darstellung ergänzt. Prüfstatus und verbleibende Hardwaregrenzen: [Prüfbericht 1.0.31](docs/validation-1.0.31.md).

## 1.0.30 - 2026-11-06

- Neun Auditbefunde korrigiert: Dry-Run-Speicherstand, Cookie-Zuständigkeit fehlgeschlagener TTS-Kandidaten, native Lautstärkeabfrage, veraltete Inventarantworten, Bereitschaft nach endgültigem 401/403, Speichern während Hintergrundabfragen, doppelte Namen in inaktiven/internen Entwürfen, ältere Befehlsschlüssel und Gerätekennungen im passiven Langzeittest.
- Loxone-Auswahlassistent mit begrenztem, rein lesendem Strukturabruf, Raum-/Namenssuche und technischer Vorschau. Geprüfte Profile für Switch, Pushbutton, LightControllerV2 und Jalousie; gesicherte, eingeschränkte, unbekannte und untergeordnete Controls werden nicht automatisch übernommen. Neue Befehle bleiben inaktiv, bestehende Zuordnungen unverändert.
- Befehle als neue inaktive Entwürfe duplizieren, Rubrik-/Raumvorschläge, einfache/erweiterte Felder, kompakte mobile Navigation und Hinweis vor identitätsändernden Schlüsseländerungen.
- Backup-Import zeigt neue, geänderte und entfernte Befehle sowie Cookie-Präsenz vor dem vollständigen Ersetzen. Speichern sperrt den Editor nur während des Schreibens; spätere Eingaben bleiben ungespeichert erkennbar.
- TTS-Zielvorschau nutzt die vorhandene native Gruppenauflösung ohne Amazon-Aufruf. Explizite Testziele, Alarmbestätigung, bleibende Aktionsergebnisse und Inventarzeitpunkt; keine Gleichsetzung von API-Bestätigung und physischem Gerätezustand.
- Nur explizites Aktualisieren lädt das Echo-Inventar neu. RAM-Protokoll, manuelle/Raw-Befehle, bestehende Alexa-IDs und AlexaRemote-Version 8.1.1 bleiben erhalten. Prüfungen und verbleibende Praxisgrenzen: [Prüfbericht](docs/validation-1.0.30.md).

## 1.0.29 - 2026-09-13

Stabilitätsstand für `develop`. Prüfstatus, Migration und noch erforderliche Praxisnachweise sind in [Stabilitätsprüfung](docs/stability-validation.md) dokumentiert.

- Konfigurationen, Cookies und Admin-Dateien werden serialisiert und atomar mit privaten Dateirechten geschrieben. Ungültige Konfigurationsstrukturen und doppelte Befehlsschlüssel werden vor dem Speichern abgefangen; eine beschädigte Admin-Datei schaltet den Schutz nicht mehr ab.
- Formular-Verwerfen, JSON-Speichern und Backup-Import verwenden den übernommenen Datenstand statt alter Kartenwerte. Zusätzliche Befehlsfelder einschließlich `offUuid` bleiben erhalten. Raw-Platzhalter, Nullwerte und unbenutzte Aus-Befehle werden konsistent geprüft.
- TTS besitzt einen expliziten Lebenszyklus mit begrenzter Initialisierung, vollständigem Abbau alter Remotes, serialisierter Cookie-Persistenz und Generationsschutz. Cookie-basierter Proxy-Abschluss prüft Authentifizierung und Inventar; konkurrierende Auth-Recoverys bleiben begrenzt.
- Der AlexaRemote-Adapter ist gegen die festgelegte Version `8.1.1` getestet. Veraltete Geräteeinträge werden beim Inventar-Refresh entfernt. Unbekannte Geräte lösen einmal eine Inventarprüfung aus; teilweise oder unbestätigte Ausgaben werden nicht als vollständiger Erfolg gemeldet.
- Gebündelte Pakete haben Vorrang vor veränderlichen Installationen im Datenordner. Gezielte Overrides für `cookie` 0.7.2 und `qs` 6.16.0 schließen die beim Dependency-Audit gefundenen transitiven Schwachstellen; kein erzwungenes Downgrade von AlexaRemote.
- Bestehende Alexa-Geräte-IDs werden einmalig mit dem bisherigen Algorithmus übernommen und anschließend in `alexa-device-ids.json` reserviert. Backup-Exporte enthalten diese Zuordnung; kollidierende Importe ersetzen keine bestehenden Geräte.
- Loxone-Aufrufe haben ein Zeitlimit, senden Zugangsdaten nur an den konfigurierten Ursprung und prüfen auch `LL.Code` in HTTP-200-Antworten. Alexa-Ein/Aus-Folgen werden pro Gerät geordnet und erst nach erfolgreicher Ausführung als Zustand bestätigt.
- Die Discovery-Hilfe erhält idempotente, serialisierte Suchsessions und behält Wiederherstellungsdaten bei Fehlern. Berechtigungsfehler werden nicht mehr als erwartete Portbelegung behandelt.
- Diagnose-Routing, Secret-/URL-Bereinigung und Fehlerfilter korrigiert. Der flüchtige RAM-Puffer bleibt auf 300 Ereignisse begrenzt und begrenzt zusätzlich die Einzelgröße. HTTP-Fehler erhalten eine Korrelationskennung.
- Mobile Überbreiten und Dialogfokus korrigiert; geöffnete Karten bleiben beim Ansichtswechsel erhalten. Suche und Dirty-Prüfung werden verzögert; unabhängige Statusabfragen blockieren den Editor nicht mehr.
- Node 24, Paket-Lockfile, HTTP-/Browser-/Helper-Tests sowie CI-Builds und Healthchecks für amd64 und arm64 ergänzt. Der [CI-Lauf des Code-Commits](https://github.com/herdan75/loxevo/actions/runs/34753456353) hat diese Prüfungen einschließlich geordnetem Herunterfahren bestanden; ARM64 wurde unter QEMU geprüft. Der passive Langzeittest zeichnet Zustandsänderungen auf, ohne TTS oder Reconnect auszulösen. Der Nachweis auf dem eigenen LoxBerry mit echten Echo-Geräten bleibt vor Produktionsfreigabe erforderlich.

## 1.0.28 - 2026-08-19

- Wiederholte Alexa-TTS-Fehler mit `401 Unauthorized` lösen nach dem erfolglosen In-Place-Refresh jetzt ausdrücklich den Aufbau einer neuen `AlexaRemote`-Instanz aus, statt dieselbe abgelehnte Verbindung nochmals scheinbar erfolgreich zu aktualisieren.
- Vor diesem Verbindungswechsel werden die gespeicherten Cookie-Daten nochmals bestmöglich erneuert; die bisherige Remote bleibt bis zur erfolgreichen Initialisierung des Ersatzes erhalten.
- Der Regressionstest bildet den vollständigen Ablauf mit zwei `401`-Antworten, echtem Remote-Austausch und erfolgreichem abschliessendem TTS-Versuch ab.

## 1.0.27 - 2026-08-13

- Alexa-TTS synchronisiert nach einem Cookie-/Token-Refresh nun auch die internen `alexa-remote2` Options- und Header-Strukturen, damit aktualisierte Cookies und CSRF-Daten beim nächsten Speak-Aufruf wirklich verwendet werden.
- Wenn ein Speak-Aufruf nach einem erfolgreichen bestehenden Remote-Refresh weiterhin mit `401 Unauthorized` fehlschlägt, versucht LoxEvo einmal einen vollständigen Auth-Refresh und wiederholt den Befehl danach erneut.
- Tests für den Options-/Header-Sync und den Fallback nach wiederholtem `401 Unauthorized` ergänzt.

## 1.0.26 - 2026-07-02

- Alexa-TTS versucht beim Kaltstart jetzt vor dem ersten AlexaRemote-Init einen gespeicherten Cookie-/Token-Refresh, wenn strukturierte CookieData vorhanden ist.
- Wenn der erste Startversuch trotzdem einen Amazon-Login verlangt, wird einmalig ein weiterer gespeicherter Refresh mit anschliessendem Init-Retry versucht, bevor WAIT_PROXY geöffnet wird.
- Tests für Kaltstart-Refresh, LoginRequired-Retry und unverändertes WAIT_PROXY-Verhalten bei fehlgeschlagenem Startup-Refresh ergänzt.

## 1.0.25 - 2026-06-27

- Alexa-TTS erneuert gespeicherte CookieData robuster: vor einem neuen Verbindungs-Candidate wird zuerst ein Refresh über vorhandene Cookie-/Token-Daten versucht.
- Wenn der Token-Refresh nicht verfügbar ist, nutzt LoxEvo als Fallback die bestehende Alexa-Websession, ohne Cookie-, Token- oder CSRF-Werte ins Protokoll zu schreiben.
- Bestehende bereite TTS-Verbindungen bleiben während Login-Wartephasen und fehlgeschlagenen Candidate-Versuchen aktiv; TTS-Befehle werden nach erfolgreicher Auth-Erneuerung einmal wiederholt.

## 1.0.24 - 2026-06-22

- Das interne Protokoll nutzt weiterhin nur einen flüchtigen RAM-Ringpuffer, hält nun aber bis zu 300 Ereignisse für bessere Fehleranalysen vor.
- Der Protokoll-Tab bietet einen direkten JSON-Export aller aktuell gespeicherten, bereinigten RAM-Protokolleinträge; Docker-Logs werden dabei nicht exportiert.
- Die Protokolltexte, Leerzustände und Filter wurden verständlicher formuliert; Systemereignisse sind nun unter dem Filter `System` zusammengefasst.

## 1.0.23 - 2026-06-21

- Alexa-TTS WAIT_PROXY ist robuster: LoxEvo kann eine laufende Amazon-Login-Proxy-Session jetzt auch über neue CookieData derselben Proxy-Remote abschliessen, falls `alexa-remote2` keinen finalen Callback liefert.
- Bestehende TTS-Verbindungen bleiben während einer empfohlenen Neuanmeldung weiter aktiv; der geplante Auth-Refresh der alten Verbindung wird nicht unnötig gestoppt und nach einem Refresh wieder geplant.
- Tests für WAIT_PROXY-Abschluss ohne finalen Callback, ruhige Timer-Prüfungen und Auth-Refresh während einer Login-Wartephase ergänzt.

## 1.0.22 - 2026-06-20

- Sensible lokale Dateien werden beim Schreiben best-effort auf private Dateirechte gesetzt: Alexa-Cookie, LoxEvo-Konfiguration und Admin-Token nutzen `0600`, wenn das Dateisystem dies zulässt.
- Die Systemprüfung zeigt bei der Alexa-Cookie-Datei jetzt die Dateirechte an und warnt, wenn sie für Gruppe oder andere Benutzer lesbar ist.
- README um Hinweise zu `data/Node.txt`, `data/config.json`, Backup mit Cookie und empfohlenen Docker/LoxBerry-Rechten ergänzt.

## 1.0.21 - 2026-06-20

- Alexa-TTS Reconnect und Auth-Refresh sind jetzt nicht-destruktiv: eine neue AlexaRemote-Verbindung wird zuerst als Candidate aufgebaut und ersetzt die bestehende Verbindung nur bei erfolgreicher Initialisierung.
- Wenn ein manueller Reconnect im bereits bereiten Zustand fehlschlägt oder einen neuen Amazon-Login verlangt, bleibt die bestehende TTS-Verbindung aktiv; die Web-UI meldet diesen Zwischenzustand entsprechend ruhiger.
- Tests für die Candidate-Reconnect-Logik ergänzt.

## 1.0.20 - 2026-06-20

- Alexa-TTS Auto-Reconnect prüft nach Amazon-Login zusätzlich vorhandene `remote.cookieData`, persistiert sie und versucht danach die Neuverbindung.
- Der manuelle TTS-Reconnect liefert bei noch offenem Amazon-Login einen normalen Zwischenstatus statt eines technischen Serverfehlers; die Web-UI zeigt den Status entsprechend ruhiger an.
- Kleine Tests für Alexa-Cookie-Parsing und TTS-Config-Normalisierung ergänzt.

## 1.0.19 - 2026-06-20

- Alexa-TTS verbindet sich nach einem Amazon-Login über den Login-Proxy automatisch oder per Button `Alexa TTS neu verbinden` neu, ohne dass LoxEvo komplett neu gestartet werden muss.
- TTS nutzt standardmässig keine Alexa-PushConnection mehr und plant stattdessen einen eigenen Auth-Refresh; `alexa-remote2 >= 8.0.4` wird für stabile Authentifizierung empfohlen.
- Cookie-Diagnose und Systemprüfung unterscheiden Roh-Cookies und vollständige JSON-CookieData deutlicher und warnen bei fehlenden Auth-Feldern ohne Cookie- oder Token-Inhalte offenzulegen.

## 1.0.18 - 2026-06-14

- Alexa-TTS nutzt für normale Sprachausgaben jetzt automatisch `defaultDevices`, danach `allDevices` und zuletzt `alarmDevices`; damit fallen normale Meldungen nicht aus, wenn nur Fallback-Geräte gepflegt sind.
- Alexa-CookieData wird vollständiger an `alexa-remote2` übergeben und bei echten Cookie-Updates gespeichert; alte Cookie-Dateien werden nicht mehr nur durch ein neues Datum scheinbar aktualisiert.
- Bei erkannten Alexa-Auth-Fehlern versucht TTS einmal eine Reinitialisierung mit gespeicherten CookieData und wiederholt den Befehl; Diagnose und Protokoll zeigen nur nicht-sensitive Auth-Metadaten.

## 1.0.17 - 2026-06-13

- SSDP/UDP-Port-1900-Hinweis wird bei belegtem Port nur noch einmal pro Prozesslauf protokolliert; der erwartbare LoxBerry-Fall löst keinen 30-Sekunden-Retry mehr aus.
- Alexa-Cookie-Persistenz speichert Cookie-Updates robuster, übernimmt vorhandene JSON-Felder weiter und verlangt nicht mehr alle Registrierungsfelder gleichzeitig.

## 1.0.16 - 2026-05-31

- UUID-Validierung akzeptiert jetzt Loxone UUIDs im Format `8-4-4-16`, im Standardformat `8-4-4-4-12` sowie als 32 Hex-Zeichen ohne Bindestriche.
- Bestehende fehlerhafte Befehle blockieren den Start der Web-UI nicht mehr; sie werden in der UI markiert und beim Speichern abgefangen.

## 1.0.15 - 2026-05-31

- Loxone UUIDs werden jetzt in der Web-UI live und serverseitig beim Speichern validiert.
- Ungültige UUIDs werden direkt am Feld markiert und als `UUID ungültig` in den Befehls-Badges angezeigt.
- README um das erwartete Loxone-UUID-Format ergänzt.

## 1.0.14 - 2026-05-31

- Konfigurationsansicht weiter verdichtet: offene Befehlskarten nutzen geringere Abstände und bleiben dadurch auf kleinen Bildschirmen besser bedienbar.
- Neue Befehle erscheinen direkt unterhalb der Befehlsleiste, werden nach dem Anlegen automatisch geöffnet und nach dem Speichern wieder in die passende Rubrik einsortiert.
- Praxisbeispiele für Licht, Lüftung, Rollladen und einzelne Ausführungsbefehle mit Bildmustern in der README gebündelt.

## 1.0.10 - 2026-05-30

- Alexa-Bridge-Debug-Schalter in das Register `Protokoll` verschoben und mit einem Info-Button erklärt, damit die Diagnose direkt dort steuerbar ist, wo die Einträge erscheinen.

## 1.0.9 - 2026-05-30

- Alexa-Bridge-HTTP-Diagnose ist jetzt optional: Detailabfragen werden nur noch protokolliert, wenn im Register `Protokoll` das Debug-Protokoll aktiviert ist.

## 1.0.8 - 2026-05-30

- Web-UI um eine Aktion zum Erzeugen einer neuen Alexa-Bridge-ID erweitert, damit Alexa alte gelöschte Hue-/LoxEvo-Geräte nicht wieder aus der bisherigen Bridge-Historie hochzieht.
- Hinweise zur Alexa-Gerätesuche präzisiert: Nur aktive Befehle mit `Als Alexa-Gerät anbieten` werden als virtuelle Alexa-Geräte angeboten.

## 1.0.7 - 2026-05-30

- Alexa-Gerätenamen priorisieren jetzt den gepflegten Sprachnamen und Anzeigenamen, damit automatisch zusammengesetzte Doppelungen wie `Reinigung Bad Bad` vermieden werden.
- Infotext zu `Befehl verwenden` präzisiert: deaktivierte Befehle werden nicht ausgeführt und erscheinen auch dann nicht in der Alexa-Gerätesuche, wenn `Als Alexa-Gerät anbieten` gesetzt ist.
- README-Status auf den getesteten Stand aktualisiert und die Beschreibung für virtuelle Alexa-Geräte an `Als Alexa-Gerät anbieten` angepasst.

## 1.0.5 - 2026-05-29

- MIT-Lizenz durch eine eingeschränkte Source-Available-Lizenz ersetzt, damit der Code sichtbar bleibt, aber nicht automatisch frei genutzt oder weiterverbreitet werden darf.
- Konfigurationsbefehle um Suche, Rubrikfilter, Prüfung unvollständiger Befehle und kompakte Zusatzinfos in eingeklappten Zeilen ergänzt.
- Ungespeicherte Konfigurationsänderungen werden deutlicher mit Speichern- und Verwerfen-Aktion angezeigt.
- Register `Aufrufe & Geräte` klarer als Test-/Kopieransicht gegliedert; TTS-Vorlagen zeigen den HTTP-Body explizit als Beispiel.

## 1.0.4 - 2026-05-29

- Leere Befehlsrubriken verschwinden direkt nach dem Entfernen des letzten Befehls aus der Konfigurationsansicht.
- Register `Befehle & Geräte` in `Aufrufe & Geräte` umbenannt und TTS-Beispiele klar als Muster/Testaufrufe beschrieben.

## 1.0.3 - 2026-05-28

- Doppelten Alexa-Gerätesuche-Hinweis unterhalb des Live-/Testmodus entfernt; der SSDP-Hinweis bleibt im Modusbereich sichtbar.
- Zielnavigation aus der Statuskontrolle klarer hervorgehoben und Zielbereiche mittiger ins Bild gescrollt.
- Statuskontrolle verlinkt die Wartungsbereiche für Admin-Schutz, Backup und Systemprüfung genauer und scrollt den Zielbereich sichtbar mit Abstand ein.
- Wartung/Systemprüfung zeigt nur noch technische Zusatzprüfungen, damit eigene Statuszeilen wie Backup, Loxone, Alexa TTS oder Gerätesuche nicht nochmals als widersprüchliche Fehler erscheinen.

## 1.0.2 - 2026-05-28

- Register `Übersicht` in `Statuskontrolle` umbenannt und Register-Reihenfolge angepasst.
- Register für angelegte Befehle, virtuelle Geräte und fertige URLs in `Befehle & Geräte` umbenannt.
- Einrichtungsdetails im Register `Testen` als aufklappbaren Detailbereich dargestellt.
- Sichtbare Admin-Schutz-Texte von Admin-Token auf Admin-Passwort umgestellt; technische Header bleiben unverändert.
- Backup-Status dauerhaft im Datenordner gespeichert und mit Hash-Vergleich backup-relevanter Konfigurationsbereiche ergänzt.
- Statuskontrolle zeigt betroffene Backup-Bereiche an und ignoriert reine Betriebszustände wie Dry-Run/Live-Modus.
- Systemprüfung ruhiger dargestellt: Bereiche mit Fehlern oder Hinweisen öffnen automatisch, reine OK-/Info-Bereiche bleiben geschlossen.
- Protokollansicht fasst direkt wiederholte gleichartige Meldungen kompakt zusammen.
- Wartungsbereich und Backup-/Admin-Karten optisch vereinheitlicht.
- Statuskontrolle hebt optionale offene Punkte wie deaktivierten Admin-Schutz, fehlendes Backup oder deaktivierte Alexa-Funktionen sichtbar hervor.
- Statuskontrolle priorisiert offene Punkte, macht Statuszeilen klickbar und führt direkt in den passenden Konfigurations- oder Wartungsbereich.
- Optionale Statuspunkte werden neutral grau dargestellt und nicht mehr wie Warnungen hervorgehoben.
- Statuskontrolle vermeidet doppelte Hinweise: Backup, Loxone, Alexa TTS und Gerätesuche werden je in ihrer eigenen Statuszeile bewertet; die Systemprüfung zeigt nur zusätzliche technische Detailprobleme.
- Alexa-Gerätesuche-Hinweis in den Live-/Testmodus-Bereich integriert, damit kein zusätzlicher Hinweisblock Platz belegt.
- Wartungsbereich zeigt bei gleicher installierter und gewählter Paketversion `Up to date`; ältere Auswahl wird als Downgrade, neuere als Update beschriftet.
- Konfiguration zeigt ungespeicherte Änderungen sichtbar an und bestätigt Speichern mit einer kurzen Zusammenfassung.
- Statuszeilen heben den angesprungenen Zielbereich kurz hervor.
- `Befehle & Geräte` trennt Loxone-Befehle, TTS-Aufrufe und virtuelle Alexa-Geräte klarer.
- Wartung hebt nach Paketinstallation den empfohlenen Neustart deutlicher hervor.
- TTS-Geräteauswahl zeigt standardmässig Echo-Geräte und blendet weitere Alexa-Gerätetypen optional ein.
- Konfigurationsspeichern zeigt vor dem Schreiben eine kurze Zusammenfassung der wichtigsten Einstellungen.
- Alexa-Gerätesuche-Start/Stopp wird bei aktivem Admin-Schutz ebenfalls geschützt.
- Web-UI-Start entlastet: Versionsprüfung für `alexa-remote2` läuft erst im Register `Wartung`; Formularänderungen werden beim Tippen gebündelt aktualisiert.
- README um einen kurzen Schnellstart ergänzt.
- README und INSTALL auf Backup-Status, Systemprüfung und Protokollverdichtung nachgezogen.

## 1.0.1 - 2026-05-28

- Startregister `Übersicht` mit kompakter Statuskontrolle für Loxone, Alexa TTS, virtuelle Alexa-Geräte, Gerätesuche, Backup, Admin-Schutz und Systemprüfung ergänzt.
- Statuskontrolle optisch verdichtet und mit Info-Buttons pro Statuszeile ergänzt.
- Protokoll um Filter, Suche und Leeren-Funktion ergänzt.
- Diagnoseexport im Register `Wartung` ergänzt; sensible Werte werden dabei zusammengefasst oder maskiert.
- Konfigurationsspeichern prüft wichtige Eingaben wie Loxone-URL, Zugangsdaten, Alexa/Hue-Port und TTS-Cookie-Pfad vor dem Schreiben.
- Backup-Hinweis nach Konfigurationsänderungen ergänzt.
- Überspringbaren Einrichtungsassistenten ergänzt, inklusive optionaler Alexa-Gerätesuche mit SSDP/UDP-1900-Hinweis.
- Protokoll-Leeren unter Admin-Schutz gestellt und Dry-Run-Speichern ohne Loxone-Zugangsdaten erlaubt.
- Deutsche Texte auf Schweizer Schreibweise ohne scharfes s vereinheitlicht.
- Einrichtungsassistent dauerhaft über die Statuskontrolle erreichbar gemacht.
- Admin-Token-Abfrage durch ein verdecktes Web-UI-Passwortfenster ersetzt; bei falschem Token bleibt die Eingabe offen.

## 1.0.0 - 2026-05-27

- Erste versionierte, lauffähige LoxEvo-Version.
- GitHub Actions CI für Node-Syntaxcheck und Docker-Build ergänzt.
- README-Badges für CI, Docker und Lizenz ergänzt.
- Backup-Export und -Import für LoxEvo-Einstellungen ergänzt.
- Hinweise zur sauberen Deinstallation und zum Erhalt des Datenordners ergänzt.
- Optionalen Host-Helper für die Alexa-Gerätesuche per Web-UI-Button ergänzt.
- Lokale Systemprüfung im Register `Wartung` ergänzt.
- Globale Hinweisleiste für TTS- und Alexa-Gerätesuche-Probleme ergänzt.
- LAN-IP-Fallback und Port-80-Hinweise für die Alexa-Gerätesuche ergänzt.
- Doku und UI-Hinweise für den aktuellen Discovery-/TTS-Stand nachgezogen.

## 0.1.0

- Lauffähige Docker/LoxBerry-Basis mit Web-UI.
- Frei definierbare Loxone-Befehle für unterschiedliche Funktionen, Räume und Rubriken.
- Virtuelle Alexa-Geräte über lokalen Hue-kompatiblen Bridge-Eingang.
- Lokaler SSDP-Helper für die Alexa-Gerätesuche.
- Alexa-TTS über `alexa-remote2` mit Gerätesuche, Standard-, Alle- und Alarm-Geräten.
- Schnelle native TTS-Sequenzen für normale Sprachausgabe und Alarm.
- Loxone-Kurzpfade für TTS, Alarm und Lautstärke.
- Wartungsbereich für `alexa-remote2`-Versionen und Updates.
