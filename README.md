# Nautical Chart Studio · PWA

Versión web instalable (PWA) de Nautical Chart Studio, pensada para usarla en el iPhone sin servidor ni Mac. Es una web estática: se publica en GitHub Pages y se instala desde Safari.

Es una copia independiente de `../nautical-chart-studio`, la versión Node, que sigue intacta. Diferencias:

- **Descarga del IHM directa desde el navegador.** El WMS del IHM permite CORS, así que no hay proxy, túnel ni `server.js`.
- **Funciona sin conexión.** Un service worker guarda la aplicación en el dispositivo y cada capa descargada del IHM se guarda en el almacenamiento del navegador. El panel **Carta activa** muestra cuántas hay y permite borrarlas.
- **Solo GPS del dispositivo.** Las fuentes NMEA, gpsd y simulador necesitan el servidor Node y no existen aquí.
- **Resolución máxima de 4.096 px en iPhone/iPad**, por el límite del canvas de Safari. En escritorio sigue disponible 8.192 px.

El resto es igual que la versión Node: herramientas, proyectos `.ncs.json`, embarcación, pantalla encendida y sesión guardada.

## Publicar en GitHub Pages

1. Crea un repositorio en GitHub (puede ser privado si tu plan permite Pages en privados; si no, público). Las cartas del IHM no se suben: solo el código.
2. Sube el proyecto:
   ```bash
   cd nautical-chart-studio-pwa
   git init -b main
   git add .
   git commit -m "PWA inicial"
   git remote add origin https://github.com/<usuario>/<repositorio>.git
   git push -u origin main
   ```
3. En GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. El workflow `.github/workflows/pages.yml` pasa las pruebas y publica la carpeta `app/` en cada push a `main`. La URL será `https://<usuario>.github.io/<repositorio>/`.

## Instalar en el iPhone

1. Abre la URL en **Safari** (en iPhone, Chrome usa el mismo motor, pero Safari es el camino mejor soportado para instalar).
2. **Compartir → Añadir a pantalla de inicio**.
3. Ábrela desde el icono. A partir de aquí funciona sin conexión.
4. En el panel **Embarcación**, elige **GPS de este dispositivo** y acepta el permiso de ubicación.

### Antes de salir al mar

- **Descarga con cobertura las zonas que vayas a necesitar.** Sin conexión solo se reabren las cartas ya descargadas con **la misma zona, capas y resolución**. Guarda un proyecto `.ncs.json` de cada zona para repetirla exactamente.
- Usa **P4 + P5**: P5 sola deja huecos blancos fuera de su cobertura de detalle.
- Abre la app una vez con conexión tras cada actualización publicada: el service worker descarga la versión nueva en segundo plano y la usa en la siguiente apertura.

### Limitaciones de iOS

- **Pantalla bloqueada:** Safari suspende la web y deja de leer el GPS. Mantén activada **Mantener pantalla encendida**. Al volver, el seguimiento se reanuda y la estela muestra un hueco.
- **Almacenamiento:** Safari puede borrar los datos de una web no usada en unos 7 días, pero no los de una app añadida a la pantalla de inicio. La app pide almacenamiento persistente al guardar la primera carta.
- **Memoria:** con cartas grandes, iOS puede descartar la app en segundo plano. La sesión se restaura al volver, y la carta sale del almacenamiento si está guardada.

## Desarrollo local

Requiere Node.js 20 o superior, sin dependencias.

```bash
npm start          # http://127.0.0.1:4000
npm test
npm run icons      # regenera app/icons/
```

El service worker y la ubicación solo funcionan en HTTPS o `localhost`. Si cambias archivos de `app/`, sube `VERSION` en `app/sw.js` para que los dispositivos instalados descarguen la versión nueva; si añades un módulo JS, añádelo a `SHELL` (las pruebas lo comprueban).

## Aviso

La cartografía es `© Instituto Hidrográfico de la Marina`, exclusivamente informativa y **no válida para la navegación**. La reutilización comercial está sujeta a las condiciones del IHM. No uses esta app como único medio de navegación.
