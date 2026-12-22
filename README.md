# Ika-Scripts

User scripts for the browser game [Ikariam](https://ikariam.gameforge.com).
*Deutsche Fassung [weiter unten](#deutsch).*

| Script | What it does | Install |
| --- | --- | --- |
| **Ikariam Companion** | Quality-of-life add-on: city bar, island and world map info, resource helper, data export, mobile view | [Install](https://raw.githubusercontent.com/dtvmedia/ika-scripts/master/src/ikariam-companion.user.js) |
| **Ikariam Pirate Runner** | Automatically starts the next raid in your pirate fortress | [Install](https://raw.githubusercontent.com/dtvmedia/ika-scripts/master/src/ikariam-pirate-runner.user.js) |

> Both scripts are still in development (0.x). Expect rough edges and report them in the [issues](https://github.com/dtvmedia/ika-scripts/issues).

## Screenshots

| Desktop | Mobile |
| --- | --- |
| ![City view with the city bar](docs/screenshots/desktop-city.jpg) | ![Mobile view of a city](docs/screenshots/mobile-city.jpg) |
| ![Island view with player info](docs/screenshots/desktop-island.jpg) | ![Building window on a phone](docs/screenshots/mobile-building.jpg) |

## Installation

1. Install a user script manager, for example [Tampermonkey](https://www.tampermonkey.net/) (Chrome, Firefox, Edge, Safari) or, on Android, Firefox with Tampermonkey.
2. Click an **Install** link in the table above. The script manager opens and asks you to confirm.
3. Reload Ikariam. Updates are installed automatically by the script manager.

## Ikariam Companion

Every feature is a module that you can switch on or off in the settings (⚙ in the city bar).

- **City bar:** All your cities at the bottom left, with storage levels, wine supply including trade routes and running upgrades. Switch cities with ← / →.
- **Island view:** Level, player, alliance, highscore, recent combats and treaties at a glance.
- **World map:** Highlights your own and allied islands, dims empty ones and shows travel times.
- **Resource helper:** Shows what is missing for an upgrade or for wine and opens a transport or trade route from another city, already filled in. You always send it yourself.
- **Combat history:** Remembers your combat reports and shows the latest fights in the city popup of the target.
- **Combat report export:** An *Export* button in every combat report reads the summary and every round of the detailed report (positions, hit points, ammunition, morale, events) and offers it as JSON to copy or download.
- **Data export:** Collects the buildings, islands and game windows you have opened and copies a summary you can paste into an AI assistant for advice.
- **Mobile view:** A touch-friendly interface for phones: header with resources, navigation at the bottom, a building list and full-screen windows. *Mehr → Problem melden* (More → Report a problem) copies a diagnostic report if something looks wrong.

All data stays in your browser (`localStorage`). The script sends nothing to any server.

## Ikariam Pirate Runner

- Starts the next raid as soon as your crew is back, as long as the pirate fortress window is open.
- Plays a sound when a captcha needs your input and reminds you while it is open. With 2Captcha enabled it stays silent unless solving fails.
- Shows a status box in the pirate fortress with on/off switches for the automation and the sound.

> **Note:** The Pirate Runner also contains an optional integration with the third-party service 2Captcha. It only becomes active once you enter your own API key; the requests then go to 2Captcha and are billed to your account there. Automating the game and answering its captchas automatically may violate the Ikariam terms of service. Use it at your own risk.

## Development

The scripts live in `src/`. Bump `@version` with every change so the script manager picks up the update.

---

<a id="deutsch"></a>
## Deutsch

User-Scripts für das Browserspiel Ikariam.

| Script | Was es tut | Installieren |
| --- | --- | --- |
| **Ikariam Companion** | Komfort-Erweiterung: Städteleiste, Infos auf Insel und Weltkarte, Rohstoff-Helfer, Datenexport, Handy-Ansicht | [Installieren](https://raw.githubusercontent.com/dtvmedia/ika-scripts/master/src/ikariam-companion.user.js) |
| **Ikariam Pirate Runner** | Startet in der Piratenfestung automatisch die nächste Kaperfahrt | [Installieren](https://raw.githubusercontent.com/dtvmedia/ika-scripts/master/src/ikariam-pirate-runner.user.js) |

Beide Scripts sind noch in Entwicklung (0.x). Fehler und Wünsche gern als [Issue](https://github.com/dtvmedia/ika-scripts/issues) melden.

**Installation:** Einen Script-Manager wie [Tampermonkey](https://www.tampermonkey.net/) installieren, auf einen Installieren-Link klicken, bestätigen und Ikariam neu laden. Updates kommen danach automatisch.

**Ikariam Companion** – jede Funktion ist ein Modul und lässt sich in den Einstellungen (⚙ in der Städteleiste) einzeln abschalten:

- **Städteleiste:** alle Städte unten links mit Lagerständen, Weinvorrat samt Handelsrouten und laufenden Ausbauten; Wechsel mit ← / →.
- **Inselansicht:** Stufe, Spieler, Allianz, Highscore, letzte Kämpfe und Verträge auf einen Blick.
- **Weltkarte:** eigene und verbündete Inseln hervorgehoben, leere abgeblendet, Reisezeiten.
- **Rohstoff-Helfer:** zeigt, was für einen Ausbau oder Wein fehlt, und öffnet Transport oder Handelsroute aus einer anderen Stadt vorausgefüllt. Abschicken tust du selbst.
- **Kampfhistorie:** merkt sich Kampfberichte und zeigt die letzten Kämpfe im Stadt-Popup.
- **Kampfbericht-Export:** Der Knopf *Exportieren* im Kampfbericht liest die Zusammenfassung und alle Runden der Detailansicht (Aufstellung, Trefferpunkte, Munition, Moral, Ereignisse) und gibt sie als JSON zum Kopieren oder Speichern aus.
- **Datenexport:** sammelt geöffnete Gebäude, Inseln und Spielfenster und kopiert eine Zusammenfassung, die du einem KI-Assistenten geben kannst.
- **Handy-Ansicht:** eigene Touch-Oberfläche mit Rohstoffen oben, Navigation unten, Gebäudeliste und bildschirmfüllenden Fenstern. *Mehr → Problem melden* kopiert einen Bericht, wenn etwas schief aussieht.

Alle Daten bleiben im Browser (`localStorage`), das Script schickt nichts an fremde Server.

**Ikariam Pirate Runner** – startet die nächste Kaperfahrt, sobald die Crew zurück ist und das Fenster der Piratenfestung offen ist, meldet mit Ton, wenn du ein Captcha selbst eingeben musst (mit 2Captcha also nur, wenn das Lösen scheitert), und zeigt einen Statuskasten mit Schaltern für Automatik und Ton.

> **Hinweis:** Der Pirate Runner enthält außerdem eine optionale Anbindung an den Fremddienst 2Captcha. Sie wird erst aktiv, wenn du einen eigenen API-Key einträgst; die Anfragen gehen dann an 2Captcha und werden dort über dein Konto abgerechnet. Das Automatisieren des Spiels und das automatische Beantworten von Captchas kann gegen die Nutzungsbedingungen von Ikariam verstoßen. Nutzung auf eigenes Risiko.
