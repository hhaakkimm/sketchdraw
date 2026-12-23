// Interface translations, keyed by the English text. Anything missing falls back to English.
export const LANGUAGES = { en: "English", de: "Deutsch", es: "Español", fr: "Français" };

// Each row: English | Deutsch | Español | Français
const ROWS = `
Open|Öffnen|Abrir|Ouvrir
Save to...|Speichern unter...|Guardar en...|Enregistrer sous...
Export image...|Bild exportieren...|Exportar imagen...|Exporter l'image...
Live collaboration...|Live-Zusammenarbeit...|Colaboración en vivo...|Collaboration en direct...
Command palette|Befehlspalette|Paleta de comandos|Palette de commandes
Find on canvas|Auf der Leinwand suchen|Buscar en el lienzo|Rechercher sur le canevas
Help|Hilfe|Ayuda|Aide
You|Du|Tú|Toi
Reset the canvas|Leinwand zurücksetzen|Reiniciar el lienzo|Réinitialiser le canevas
Source code|Quellcode|Código fuente|Code source
Follow us|Folge uns|Síguenos|Suivez-nous
Community chat|Community-Chat|Chat de la comunidad|Chat de la communauté
Preferences|Einstellungen|Preferencias|Préférences
Theme|Design|Tema|Thème
Canvas background|Leinwandhintergrund|Fondo del lienzo|Fond du canevas
Share|Teilen|Compartir|Partager
Your drawings are saved in your browser's storage.|Deine Zeichnungen werden im Browser gespeichert.|Tus dibujos se guardan en tu navegador.|Vos dessins sont enregistrés dans votre navigateur.
Browser storage can be cleared unexpectedly.|Der Browserspeicher kann unerwartet gelöscht werden.|El navegador puede borrarlos sin avisar.|Le navigateur peut les effacer sans prévenir.
Save your work to a file regularly to avoid losing it.|Speichere deine Arbeit regelmäßig in einer Datei.|Guarda tu trabajo en un archivo con frecuencia.|Enregistrez régulièrement votre travail dans un fichier.
Export, preferences, languages, ...|Export, Einstellungen, Sprachen, ...|Exportar, preferencias, idiomas, ...|Export, préférences, langues, ...
Pick a tool & Start drawing!|Werkzeug wählen & loszeichnen!|¡Elige una herramienta y dibuja!|Choisissez un outil et dessinez !
Shortcuts & help|Kurzbefehle & Hilfe|Atajos y ayuda|Raccourcis et aide
Selection|Auswahl|Selección|Sélection
Hand (panning tool)|Hand (Verschieben)|Mano (desplazar)|Main (déplacer)
Rectangle|Rechteck|Rectángulo|Rectangle
Diamond|Raute|Rombo|Losange
Ellipse|Ellipse|Elipse|Ellipse
Arrow|Pfeil|Flecha|Flèche
Line|Linie|Línea|Ligne
Draw|Zeichnen|Dibujar|Dessiner
Text|Text|Texto|Texte
Sticky note|Haftnotiz|Nota adhesiva|Note autocollante
Eraser|Radierer|Borrador|Gomme
More tools|Weitere Werkzeuge|Más herramientas|Plus d'outils
Insert image|Bild einfügen|Insertar imagen|Insérer une image
Frame tool|Rahmenwerkzeug|Marco|Cadre
Web Embed|Web-Einbettung|Incrustar web|Intégration web
Draw to shape|Zeichnung zu Form|Dibujo a forma|Dessin en forme
Laser pointer|Laserpointer|Puntero láser|Pointeur laser
Bucket fill|Farbeimer|Bote de pintura|Pot de peinture
Lasso selection|Lasso-Auswahl|Selección de lazo|Sélection au lasso
Generate|Generieren|Generar|Générer
Text to diagram|Text zu Diagramm|Texto a diagrama|Texte en diagramme
Mermaid to drawing|Mermaid zu Zeichnung|Mermaid a dibujo|Mermaid en dessin
Wireframe to code|Wireframe zu Code|Boceto a código|Maquette en code
Stroke|Strich|Trazo|Trait
Text color|Textfarbe|Color del texto|Couleur du texte
Background|Hintergrund|Fondo|Arrière-plan
Fill|Füllung|Relleno|Remplissage
Stroke width|Strichstärke|Grosor del trazo|Épaisseur du trait
Stroke style|Strichstil|Estilo del trazo|Style du trait
Sloppiness|Sauberkeit|Informalidad|Style de tracé
Edges|Kanten|Bordes|Angles
Arrow type|Pfeiltyp|Tipo de flecha|Type de flèche
Arrowheads|Pfeilspitzen|Puntas de flecha|Pointes de flèche
Pressure|Druck|Presión|Pression
Font family|Schriftart|Tipo de letra|Police
Font size|Schriftgröße|Tamaño de letra|Taille de police
Text align|Textausrichtung|Alineación|Alignement
Opacity|Deckkraft|Opacidad|Opacité
Layers|Ebenen|Capas|Calques
Actions|Aktionen|Acciones|Actions
Align|Ausrichten|Alinear|Aligner
Zoom in|Vergrößern|Acercar|Zoom avant
Zoom out|Verkleinern|Alejar|Zoom arrière
Zoom to fit|Alles einpassen|Ajustar a la vista|Tout afficher
Zoom to selection|Auf Auswahl zoomen|Ajustar a la selección|Zoom sur la sélection
Reset zoom|Zoom zurücksetzen|Restablecer zoom|Réinitialiser le zoom
Undo|Rückgängig|Deshacer|Annuler
Redo|Wiederholen|Rehacer|Rétablir
Library|Bibliothek|Biblioteca|Bibliothèque
Cut|Ausschneiden|Cortar|Couper
Copy|Kopieren|Copiar|Copier
Paste|Einfügen|Pegar|Coller
Delete|Löschen|Eliminar|Supprimer
Duplicate|Duplizieren|Duplicar|Dupliquer
Cancel|Abbrechen|Cancelar|Annuler
`;

const CODES = ["en", "de", "es", "fr"];
const table = Object.fromEntries(CODES.map((c) => [c, {}]));
for (const row of ROWS.trim().split("\n")) {
  const cells = row.split("|");
  cells.forEach((cell, i) => (table[CODES[i]][cells[0]] = cell));
}

let current = "en";
export const setLanguage = (code) => {
  current = table[code] ? code : "en";
  document.documentElement.lang = current;
};
export const t = (key) => table[current][key] || key;
