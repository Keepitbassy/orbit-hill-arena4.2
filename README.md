# Orbit Hill · Arena 4 (v1.1.0)

Combate espacial en navegador para **hasta cuatro pilotos**. La presentación
incluye arte original, un hangar y una interfaz adaptada a pantallas táctiles
y gamepad. Las arenas completas se pueden jugar en vertical y horizontal.

**Partida rápida** arranca directamente en Rey de la colina. Enfrenta a tres
bots de dificultad Fácil y gana dos rondas. **Entrenamiento** enseña a volar,
disparar, esquivar y capturar una colina. Guarda tu mejor tiempo en el navegador.
**Multijugador** permite configurar otros modos e invitar a pilotos.

## Arrancar

Node.js 22 o posterior.

```bash
npm install
npm start          # solo esta computadora → http://localhost:8800
npm run start:lan  # también celulares y otras computadoras de tu Wi-Fi
npm test           # física, modos, entrenamiento y red
```

Con `start:lan` la terminal muestra la dirección para la misma Wi-Fi, y el botón
**QR** de la sala la usa para que los celulares entren directo. Este modo sirve
la arena y el entrenamiento. La biblioteca, las pistas de audio, el editor y
sus respaldos quedan en la sesión local de `npm start`.
Para abrir el estudio en otra sesión mientras la arena usa el puerto 8800,
ejecuta `HOST=127.0.0.1 PORT=8801 npm start` y abre `http://localhost:8801/estudio/`.

En Render: `render.yaml` incluido (Blueprint). Con la variable `PORT` el servidor
escucha en `0.0.0.0` solo.

## Multijugador

1. Abre **Multijugador** y elige **Crear sala**. Si tienes una invitación,
   abre el enlace, escanea el QR o introduce el código en **Unirse**.
2. El anfitrión elige el modo y el mapa. **Más opciones** contiene las rondas,
   el formato y la dificultad de los bots.
3. Para sumar pilotos en la misma pantalla, pulsa **A / ✕** en cada mando extra
   dentro de la sala. **LB / RB** cambia su nave, **B / ○** lo retira y
   **X / □** cambia de equipo en 2 vs 2.

Los lugares libres pueden llenarse con bots. Desde localhost, usa
**Multijugador → Crear sala de estudio** para jugar los modos musicales. El
enlace **Estudio musical** de la portada abre el visor y el editor de canciones.

## Controles

| Acción | Mando | Táctil | Teclado y ratón |
|---|---|---|---|
| Mover | Stick izquierdo | Palanca flotante en la mitad izquierda | WASD |
| Apuntar | Stick derecho | Palanca flotante en la mitad derecha | Ratón |
| Disparar | Inclinar el stick derecho o **RT / R2** | Inclinar la palanca derecha | Clic |
| Esquivar | **LB / RB** o **L1 / R1** | **Esquiva** | Espacio |
| Menú | **Start / Options** | **Pausa** | Esc |

En los menús, usa la cruceta o el stick, **A / ✕** para elegir y **B / ○** para
volver. Selecciona el campo de código con **A / ✕** para abrir su teclado en
pantalla. **Start / Options** inicia una partida en la portada o en la sala.

La esquiva dura 0,16 s, atraviesa balas y se recarga en 1,5 s. En **Controles**
puedes ajustar el sonido y la vibración. El navegador y el mando determinan si
la vibración está disponible.

## Modos (todos por rondas)

Cada ronda empieza con 3 s de presentación. Si se acaba el tiempo llega la
**muerte súbita**: una zona roja se cierra hacia el centro (o hacia la colina).

| Modo | Gana la ronda | Tiempo |
|---|---|---|
| **Último en pie** | El último piloto o equipo vivo (una vida, 5 impactos) | 45 s |
| **Knockout** | El último en pie. Sin vida: cada impacto suma 14 % de carga y te lanza más lejos; estrellarte contra un muro (o una roca) a ≥600 px/s te saca. Un aro rojo avisa cuando el siguiente golpe ya es mortal | 50 s |
| **Rey de la colina** | 8 puntos (1 por segundo solo en la colina). Reapareces a los 2 s; la colina se mueve cada 12 s | 60 s |
| **Caos relámpago** | 5 bajas. Lluvia de cápsulas (doradas = doble), reaparición en 1 s | 45 s |
| **Bomba caliente** | El último vivo. La bomba se pasa tocando a un rival; los disparos solo empujan y aturden. La mecha se acorta: 11 → 9 → 7 s | — |

Cápsulas: Triple, Rápido, Escudo (bloquea un golpe), Rebote (3 rebotes), Láser
(4 rayos que atraviesan), Nova (explosión alrededor) y Reparar.

## Mapas (arena 1280×800, sin Ciudadela)

- **Órbita abierta** — rocas a la deriva que rebotan en los muros y se parten.
- **Arena de rebote** — pilares de neón que despiden naves y desvían balas.
- **Vórtice central** — pozo gravitatorio; el núcleo quema (en Knockout y Bomba elimina).
- **Campo a la deriva** — los muros cambian de sitio cada 15 s, con 2 s de aviso.
- **Arena que se encoge** — la zona segura se cierra desde el inicio de cada ronda.

Con **Rotar cada ronda** (por defecto) cada ronda se juega en un mapa distinto.

## Código

```
shared/constants.js   reglas, modos, cápsulas, tiempos
shared/maps.js        los 5 mapas (datos puros)
shared/physics.js     física compartida servidor/cliente (sin envolver bordes)
server/game.js        simulación autoritativa de la partida y las rondas
server/bots.js        bots (mismo doble stick que un jugador)
server/room.js        salas de hasta 4 pilotos, bots de relleno, revancha
server/server.js      HTTP + WebSocket
public/js/main.js     menús, sala, red, predicción de tu nave y HUD
public/js/input.js    mandos, palancas táctiles y controles de escritorio
public/js/render.js   dibujo de la arena
public/js/training.js recorrido y objetivos de entrenamiento local
```

El servidor simula a 60 Hz y manda 30 snapshots por segundo. Tu nave y tus
balas se predicen en el cliente con la misma física y se reconcilian con el
servidor; las demás naves se interpolan 100 ms.

### Arte original

La portada y el piso se generaron con la herramienta integrada de ImageGen y
se sirven como WebP desde `public/assets/`. [Portada](public/assets/portada-orbital.webp) · [Piso de la arena](public/assets/piso-orbital.webp)

<details>
<summary>Prompts de generación</summary>

**Portada**

```text
Create original AAA-quality splash key art for the main menu of an arcade twin-stick space arena game. Wide 3:2 landscape artwork, cinematic photorealistic hard-surface sci-fi concept art. On the right side, an original compact forward-swept twin-engine combat spacecraft is shown from an elevated rear three-quarter view, going diagonally up-right into a colossal torus orbital station above a shadowed planet. The single main spacecraft spans x=52% to 89%, y=41% to 74%, with strong beautiful design, a clearly readable pale graphite/ivory hull, brushed panels, subtle fluorescent yellow-green navigational strips and two intense acid chartreuse engine trails swept down and back. A huge intricate steel ring with docking spokes and small amber lights curves in from x=54% at the top up to far right and recedes dramatically; a luminous narrow pale emerald planet rim across the middle background creates scale. Fine stars, faint debris and subtle haze, exceptionally rich textures and restrained film grain, in near-black blue-green, muted emerald, cold stone and bright chartreuse accents. Lower-right and center-right are allowed luminous detail, but the leftmost 38% from top to bottom should be very dark green-black negative space with sparse stars for white live menu typography overlaid later. Keep the ship readable slightly to the right of center so a responsive vertical crop can still show it. A premium realistic game-cinematic still, not retro neon line art or an illustration for children. No words, text, typography, logos, border, UI, watermark, icons, or copy of any existing game ship.
```

**Piso**

```text
Produce an original top-down 2D game environment texture for Orbit Hill, a very dark industrial orbital docking platform. Orthographic view exactly straight down, flat lighting, completely rectangular play floor filling the entire image edge to edge, landscape 3:2. The dark graphite and subtly petrol-green floor is constructed of broad metal deck panels and coolant grilles, with precision-machined low-contrast material details and a wide circular concentric docking mechanism indicated as extremely subtle embossed lines at the center, as if under transparent armor. Slightly more mechanical detail along the four edges than at the center. The entire middle 80 percent is mostly very dark, near uniform in value, composed of detailed but flat, level and unobstructed flight space. Color close to black, cooled steel and slate olive. A few tiny dim amber practical lights at corners only. Game readability: no bright objects or strokes, no deep perspective, no props, no rocks, no ships, no visible text, no labels, no symbols, no higher contrast in the center, no logos, no UI. Photorealistic PBR-style hard-surface texture, serious cinematic production design, grayscale-dominant, all four corners visible.
```

</details>

## Estudio de canciones (`/estudio/`)

Con el servidor corriendo, abre `http://localhost:8800/estudio/` para repasar
**Pasaporte** (Havana D'Primera): audio sincronizado con sección, progresión,
acorde actual y siguiente, cuenta regresiva a cortes y cambios, letra por compás
y el bajo en partitura (2 compases que siguen la canción). Tiene repetir
sección, solo bajo y velocidad 70–100 %. Espacio = reproducir, ← → = sección.

Las anotaciones están en `public/estudio/canciones/pasaporte/study.json`
(compás + tiempo, numeración de la partitura de Moises). Es la base para la
franja de estudio dentro del juego.

## Estudiar mientras juegas

En la sala, el anfitrión elige **Canción de estudio → 🎵 Pasaporte**. Al empezar:

- La canción suena de corrido durante toda la partida (no se reinicia en cada
  ronda) y vuelve a empezar al terminar. Cada dispositivo la reproduce
  sincronizada con el servidor.
- Abajo aparece la **franja de estudio**: sección y progresión, acorde actual →
  siguiente, cuenta regresiva al próximo aviso, letra y bajo en partitura (en el
  celular, versión compacta de una línea).
- Los avisos de tipo *corte* y *atención* son **golpes**: la arena se congela
  0,35 s justo en el golpe. Si **esquivas a tiempo** (±0,15 s de lo que oyes)
  ganas 2,5 s de escudo. Los resultados muestran cuántos golpes clavó cada uno.
- En el menú (❚❚) puedes silenciar la canción solo en tu dispositivo.

Para agregar otra canción: crea `public/estudio/canciones/<id>/` con
`study.json`, el audio y (opcional) el MusicXML del bajo. Aparece sola en la sala.

## Editar una canción (`/estudio/editor.html`)

Desde el visor, botón **✎ Editar** (o `http://localhost:8800/estudio/editor.html?cancion=pasaporte`).

- **Las anotaciones se guardan en segundos del audio** y quedan pegadas a la
  música. Los compases y tiempos son solo una cuadrícula para nombrarlas.
- **Sincronía con anclas:** mientras suena, pulsa el número del tiempo que
  estás oyendo (`1`–`4`). Para una anacrusa, pulsa `4` en la nota que entra en
  el 4: queda como tiempo 4 del compás 1 y el compás empieza antes del audio.
  Un segundo ancla más adelante ajusta también el tempo. **▶ Con cuenta**
  (`Enter`) cuenta un compás con el metrónomo y arranca: desde el inicio oyes
  1-2-3 y el bajo entra en el 4. ÷2 / ×2 cambian entre medio y doble tiempo.
- **Marcar en vivo:** `G` golpe, `K` corte, `S` sección, `C` acorde, `L` letra,
  `F` figura de bajo. «Compensar reacción» (80 ms) descuenta tu retraso al
  pulsar y «Ajuste» redondea al tiempo / medio tiempo / dieciseisavo.
- **Precisión fuera de la cuadrícula:** «Ajuste: Libre» marca y mueve al
  milisegundo; «Ajuste: Ataque (onda)» pega golpes y notas al ataque más
  cercano de la onda (elige «Onda: Bajo» para los golpes del bajo; los ataques
  se ven como marcas blancas abajo de la onda). `⌥` mientras arrastras = sin
  ajuste. `,` / `.` empujan lo seleccionado 5 ms (con `⌥`, 1 ms).
- **Corregir:** arrastra los marcadores (los bordes de una sección cambian su
  inicio o su final), doble clic en un carril crea uno, `Supr` borra,
  `Ctrl/⌘+Z` deshace. El inspector tiene «Aquí», ±1 tiempo y ±10 ms.
- **Figuras de bajo:** cuadrícula de 1/16 o 1/32 (1, 2 o 4 compases). En el
  dibujo de la figura cada nota se arrastra libremente (con su desfase en ms),
  y mientras suena la tecla `N` pone la nota elegida justo donde la oyes. Se
  pueden importar de la partitura y luego limpiar, o escribir nota por nota
  (F#2, C#3…). En el visor y en el juego se ven en lugar de la partitura
  mientras suenan.
- **Guardar** (`Ctrl/⌘+S`) escribe el `study.json` y deja un respaldo
  (`study.respaldo-…json`, se guardan los 10 últimos). Solo funciona abriendo
  el editor en esta computadora (localhost). Los cortes del juego se actualizan
  al guardar, sin reiniciar el servidor.

## Modo Relax · estudio

En la sala elige el modo **♪ Relax · estudio** y una canción de estudio.

- Cooperativo (de 1 a 4 pilotos, sin bots) y **sin daño**: nadie muere. La
  partida **dura lo que dura la canción** y empieza justo con el «¡YA!».
- **Mapa grande (Cosmos)**, cuatro veces una arena: la cámara sigue a tu nave
  (y se aleja si hay varios pilotos en la misma pantalla), con fondo de
  estrellas en capas (parallax) y minimapa abajo a la izquierda.
- **Notas que caen (estilo Guitar Hero)**, por defecto: dentro de la arena, a
  la derecha, una pista en perspectiva donde las notas del bajo bajan hacia la
  línea de toque (izquierda = grave, derecha = agudo; la cola es la duración;
  los golpes son barras de lado a lado). Sección, acorde → siguiente, aviso con
  cuenta regresiva y letra van flotando sobre la arena. En pausa, el botón
  «🎸 Notas» cambia entre cuatro estilos:
  - **pista a la derecha** (la de arriba);
  - **fondo**: la misma pista, gigante y tenue, detrás de naves y asteroides;
  - **órbita**: las notas vuelan hacia tu nave y se tocan cuando tocan el
    anillo que la rodea (izquierda = grave, arriba = medio, derecha = agudo;
    si la nave está muy arriba, llegan desde abajo). Los golpes son anillos
    que se cierran sobre la nave;
  - **panel arriba**.
- **Panel de estudio arriba** (opcional), en orden de lectura: sección y progresión ·
  acorde → siguiente · próximo aviso con cuenta regresiva; debajo la **pista
  del bajo** (las notas de la partitura y de las figuras del editor llegan a la
  línea blanca) y al final la letra. **Toca ♪** cuando cruzan: con canción de
  estudio, **RT o LT** (también X / Y / B); se dispara solo inclinando el stick
  derecho. En el táctil, botón ♪. Nota = 100 puntos,
  golpe = 500 y además una onda que revienta las rocas cercanas. «Perfecto»
  (±50 ms) da ×1,5 y cada 8 aciertos seguidos el combo sube el multiplicador
  (hasta ×4). Un toque fuera de tiempo reinicia el combo.
- Las rocas dan puntos (50 / 75 / 100 según el tamaño) y siempre hay.
- El acorde que suena se ve gigante de fondo. Abajo queda la partitura (en la
  computadora). Al final: puntos, % de notas y de golpes y mejor combo.
- **La arena reacciona a la música** en todos los modos con canción: el borde
  toma el color de la sección y late con el pulso, y el piso brilla con cada
  nota del bajo (cada nota tiene su color, siguiendo el círculo de quintas).
- En los modos de pelea, tocar las notas del bajo también premia un poco
  (+3 de casco, o −2 % de carga en Knockout) y los golpes dan escudo. La pista
  del bajo se puede mostrar en la arena desde el menú (❚❚).

## Modo Ritmo · minijuegos

Tocar a tiempo **es** el juego (cooperativo, de 1 a 4, necesita canción de
estudio). No se dispara con el stick: **cada nota del bajo que tocas a tiempo
(RT / LT o ♪) dispara** una nota que busca sola al blanco más cercano
(perfecto = tres disparos), y **cada golpe** revienta todo alrededor con una
nova. Nadie muere: si algo te pega, pierdes el combo y 150 puntos.

Cada sección de la canción (según su tipo en el editor) trae un minijuego:

| Sección | Minijuego | Qué pasa |
|---|---|---|
| Intro, interludio, pregón, corte | ◌ **Escucha** | Tranquilo: cada acierto vale doble. |
| Cuerpo, estribillo | ☄ **Lluvia de asteroides** | Asteroides cazadores (borde rojo) vienen hacia ti; tus notas los revientan. |
| Coro, bloque, bomba, final | ✪ **Jefe** | Un jefe flota encima: cada nota le quita 1, cada golpe 8 (12 si es perfecto). Lanza anillos de balas que esquivas. Si lo tumbas, todos ganan un bono y llega otro más fuerte. Si la sección termina, se escapa. |

**Láser del golpe (contra el jefe):** al acertar un golpe mientras hay jefe,
sale un láser que arrasa todo hasta el jefe (rocas y balas incluidas). Dura lo
que la nota del bajo que cae con el golpe (si no hay nota escrita ahí, hasta la
siguiente nota), **siempre que mantengas apretado** el botón con el que
tocaste. Si lo sostienes completo: «¡SOSTENIDO!» y +400. Si sueltas antes, se
apaga.

**Botones con canción de estudio:** tocan ♪ los 4 botones frontales (A, B, X,
Y) —más precisos— y los gatillos RT / LT —se sienten más a disparar—; todos
sirven para mantener. La esquiva queda en LB / RB (y L3). Los gatillos
responden desde un 35 % de recorrido.

Al final: puntos, % de notas y golpes, mejor combo, jefes derribados, láseres
sostenidos completos y golpes recibidos.

Para probar una parte sin esperar, arranca el servidor con
`ORBIT_SONG_START=120 npm start` (la canción empieza en el segundo 120).

## Tocar con tu bajo (`/estudio/bajo.html`)

Conecta el bajo a una interfaz de audio (o un adaptador USB tipo iRig) y el
juego escucha lo que tocas: cada ataque es un toque, juzgado en el instante en
que sonó, y si quieres también se revisa que sea **la nota correcta** (por
nombre, en cualquier octava: la partitura de bajo se escribe una octava arriba
de como suena).

1. Abre **Configurar mi bajo** (desde la pausa o `/estudio/bajo.html`), elige
   la entrada, toca y revisa que la nota que aparece sea la tuya (también es
   afinador).
2. Ajusta la sensibilidad si cuenta ruidos o se le escapan notas.
3. **Calibra el retraso**: toca con 12 clics del metrónomo; queda guardado.
4. En el juego, con canción de estudio, pausa → **«🎸 Tocar con mi bajo»**.
   «🎯 Con el bajo cuenta» elige entre nota y tiempo, o solo tiempo.

- Mientras la nota suena cuenta como «mantener» (el láser del golpe dura lo que
  sostienes la nota).
- Las notas que tocas donde no hay nada escrito (fantasmas, apagados) **no
  castigan**; una nota equivocada sí corta el combo y te dice cuál era.
- Usa audífonos o el monitoreo directo de la interfaz: si la entrada oye las
  bocinas, detecta el bajo de la canción.
- Los botones del mando siguen funcionando a la vez.

Cómo detecta: un AudioWorklet (`public/js/bass-worklet.js`) busca ataques por
subida de nivel (resolución ≈ 3 ms) y mide la altura con YIN 50–90 ms después
del ataque (mediana de tres lecturas), entre 38 y 420 Hz (bajo de 4 cuerdas;
el Si grave de un bajo de 5 todavía no).
