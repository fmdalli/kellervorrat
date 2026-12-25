# Kellervorrat

Offline-fähige Vorrats-App (PWA) für den Keller: Barcode-Scanner mit Open Food Facts,
MHD-Ampel, FIFO-Sortierung, Mindestbestand mit Einkaufsliste, Lagerorte, Dark Mode,
JSON/CSV-Backup. Reines HTML/CSS/JavaScript ohne Build-Schritt, alle Daten bleiben
lokal im Browser (IndexedDB).

## Projektstruktur

```
kellervorrat/
├── index.html              App-Gerüst: Brief-Kopf, Brief, ganzer Vorrat, Dialoge
├── manifest.webmanifest    PWA-Manifest (installierbar auf dem Homescreen)
├── sw.js                   Service Worker: speichert alle App-Dateien für den Offline-Betrieb
├── css/
│   └── styles.css          Mobile-First-Design, große Touch-Flächen, Hell/Dunkel
├── js/
│   ├── app.js              Einstieg: Zustand, Ereignisse, Scan-Ablauf, Menü, Import/Export
│   ├── db.js               IndexedDB-Zugriff (Fallback: LocalStorage)
│   ├── items.js            Fachlogik: Kategorien, Einheiten, MHD-Ampel, Sortierung, Filter, Einkaufsliste
│   ├── ui.js               Rendern von Dashboard, Liste, Einkaufsliste, Toasts, Bestätigungen
│   ├── form.js             Eingabemaske Anlegen/Bearbeiten
│   ├── scanner.js          Kamera-Scanner: Hauptkamera, Autofokus, BarcodeDetector, sonst ZXing, Prüfziffer
│   ├── openfoodfacts.js    Produktabruf über Open Food Facts + lokaler Barcode-Speicher
│   ├── backup.js           Export/Import als JSON und CSV (Excel-freundlich, Semikolon)
│   ├── autobackup.js       Automatische Sicherung (täglich, 14 Tage, Spiegel-Kopie)
│   ├── theme.js            Farbauswahl: Vorschläge + eigene Farbe, Kontrast wird automatisch gesichert
│   ├── speech.js           Vorlesen: Sätze bauen und sprechen (natürliche Stimme, sonst die des Handys)
│   ├── voice.js            Natürliche Stimme: einmal laden, dann ohne Internet auf dem Handy berechnen
│   ├── brief.js            Startseite als „Guten-Tag-Brief“: Begrüßung, ein Satz, die nächsten Sachen
│   ├── reminders.js        MHD-Erinnerungen: Einstellungen, Berechtigung, Prüfung anstoßen
│   ├── sample-data.js      Beispieldaten für den ersten Start
│   └── utils.js            Hilfsfunktionen (Datum, Zahlen, Escaping, Download)
├── vendor/
│   ├── stimme/             Vorlese-Stimme „Thorsten“ (rund 35 MB, siehe LIZENZEN.md)
│   └── zxing.min.js        ZXing 0.21.3 als Ersatz-Erkennung (lokal, damit sie offline geht; Apache-2.0)
└── icons/                  App-Icons (SVG + PNG, inkl. maskable)
```

## Starten

Die App braucht einen kleinen Webserver (ES-Module und Service Worker funktionieren nicht per `file://`).

```bash
cd kellervorrat
npx serve .            # oder: python3 -m http.server 8080
```

Dann `http://localhost:3000` (bzw. `:8080`) im Browser öffnen.

### Auf dem Handy nutzen

Kamera und Offline-Modus brauchen **HTTPS** (Ausnahme: `localhost`). Am einfachsten:

1. Ordner auf einen kostenlosen statischen Hoster legen, z. B. GitHub Pages, Netlify oder Cloudflare Pages.
2. Die HTTPS-Adresse in Chrome auf dem Android-Handy öffnen.
3. Menü ⋮ → **„Zum Startbildschirm hinzufügen" / „App installieren"**.
4. Einmal online öffnen, danach läuft alles auch im Keller ohne Netz.

## Bedienung (für ältere Nutzerinnen und Nutzer optimiert)

- Große Schrift und große Knöpfe sind Standard, kräftige Kontraste. **Schriftgröße** (Mehr → Darstellung) frei einstellbar: Kleiner/Größer-Knöpfe, Schieber (15–34 px) und feste Stufen Normal/Groß/Extra groß; Knöpfe wachsen mit.
- **Eins weg im Brief:** Jede Zeile im Guten-Tag-Brief hat einen eigenen Knopf „Eins weg“ (mit Rückgängig).
- **Erinnerungen beim ersten Start:** Die App fragt einmal mit einer Karte, ob sie vor dem MHD Bescheid geben soll; „Ja, bitte“ holt die Erlaubnis fürs Handy.
- Startseite ist ein kurzer Brief: Datum, „Guten Morgen/Tag/Abend!“, ein Satz („Im Keller sind 9 Sachen. 2 davon sollten Sie sich bald ansehen.“), ein Knopf **Vorlesen** und darunter nur die Sachen, die als Nächstes aufgebraucht werden sollten. **Ganzen Vorrat zeigen** klappt Suche und die ganze Liste mit „Eins dazu/weg“ auf. Unten immer zwei große Knöpfe: **Scannen** und **Ohne Code**.
- Filter, Einkaufsliste, Erinnerungen, Darstellung und Sicherung liegen im Menü **Mehr**.
- Wörter statt Symbole: „Eins dazu“, „Eins weg“, „Ändern“; der Haltbarkeits-Status steht als Wort neben der Farbe.
- Nach jeder Änderung erscheint unten ein großer Knopf **Rückgängig** (10 Sekunden).
- Hinzufügen: scannen, Anzahl prüfen, Datum mit drei großen Auswahlfeldern (Tag optional), **Fertig**. Alles Weitere ist eingeklappt.
- Automatische Sicherung: jeden Tag ein Stand (14 Tage) zum Zurückholen, eine zweite Kopie für den Notfall,
  und der Browser wird gebeten, die Daten dauerhaft zu behalten. Gegen Verlust des Handys: „Sicherung verschicken“.

- **Farbe** (Mehr → Darstellung): 7 Vorschläge oder eigene Farbe; Helligkeit wird so angepasst, dass Schrift immer mind. 5:1 (hell) bzw. 7:1 (dunkel) Kontrast hat.
- **Vorlesen** an jeder Karte und „Vorlesen, was bald abläuft“ im Menü. Die natürliche Stimme wird einmal
  geladen (nicht über Mobilfunk, wenn der Browser das erkennt) und geht danach ohne Internet. Bis dahin spricht die Stimme des Handys.
- **Scanner:** Das Kamerabild ist immer zuerst zu sehen, dann wird gescannt. Im Dunkeln geht das Licht von selbst an.
- **Ohne Internet scannen:** Strichcode wird gemerkt („Gescannte Packung“), Name wird automatisch nachgetragen, sobald wieder Internet da ist.
- **Produkt-Gedächtnis:** Einmal gespeicherte Produkte (Name, Art, Einheit, Ort) werden beim nächsten Scan sofort ohne Internet ausgefüllt.

## Funktionen im Überblick

- **Schnell erfassen:** „+" unten rechts öffnet die Maske; Schnellwahl fürs MHD (+1 Monat … +2 Jahre).
- **Scannen:** Barcode-Button über dem „+". Gefundene Produkte werden vorausgefüllt.
  Ist der Barcode schon im Vorrat, kannst du direkt +1/−1 buchen oder eine neue Charge (anderes MHD) anlegen.
  Ohne Netz: manuell ausfüllen, der Barcode wird gemerkt und beim nächsten Scan erkannt.
- **+1 / −1** direkt in der Liste. Bei 0 bleibt der Artikel (blass) stehen, damit der Mindestbestand greift.
- **MHD-Ampel:** Rot = abgelaufen oder < 7 Tage, Gelb = < 30 Tage, Grün = länger. Standard-Sortierung FIFO.
- **Dashboard:** Antippen der Kacheln filtert die Liste („Bald ablaufend", „Nachkaufen nötig").
- **Einkaufsliste** (Wagen-Symbol): Artikel unter Mindestbestand; „Gekauft" füllt auf, „Liste teilen" schickt sie z. B. per WhatsApp.
- **Backup** (Menü ⋮): JSON (vollständig) oder CSV (für Excel). Import wahlweise zusammenführen oder ersetzen.
- **MHD-Erinnerungen** (Menü ⋮): Benachrichtigung X Tage vor Ablauf (3/7/14/30) und noch einmal bei Ablauf,
  pro Artikel nur einmal je Stufe, mehrere Artikel gebündelt. Antippen öffnet „Bald ablaufend".
- **Dark Mode:** automatisch nach System oder fest im Menü.

## Grenzen der Erinnerungen (ohne Server)

Die App hat keinen Server, deshalb gibt es keine echten Push-Nachrichten. Geprüft wird:

1. **Immer beim Öffnen** der App und bei jeder Rückkehr in die App.
2. **Im Hintergrund** über *Periodic Background Sync*, nur in Chrome/Android und nur, wenn die App
   installiert ist („Zum Startbildschirm hinzufügen"). Chrome entscheidet selbst, wie oft, meist etwa
   einmal am Tag und nur mit Netz. Selten genutzte Apps bekommen weniger oder gar keine Hintergrund-Prüfungen.
   Firefox und Safari/iOS unterstützen das nicht.

Wer zuverlässige tägliche Pushes braucht, bräuchte einen kleinen Server (Web Push), der die MHD-Daten kennt.

## Anpassen

- Kategorien, Einheiten, Standard-Lagerorte: `js/items.js` (`CATEGORIES`, `UNITS`, `DEFAULT_LOCATIONS`)
- Ampel-Grenzen: `EXPIRY_RED_DAYS`, `EXPIRY_YELLOW_DAYS` in `js/items.js`
- Nach Code-Änderungen `VERSION` in `sw.js` erhöhen, damit installierte Apps die neuen Dateien laden.
- Jede neue Datei (z. B. ein neues JS-Modul) in die Liste `ASSETS` in `sw.js` eintragen, sonst startet die App ohne Internet nicht.
