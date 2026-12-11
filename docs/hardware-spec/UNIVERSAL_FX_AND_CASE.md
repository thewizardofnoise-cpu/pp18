# Arquitectura CASE, Motor Universal de Efectos y Fidelidad Comparativa (CATE 144 / CATSAM 244)

Documento técnico consolidado de la **Fase 2 de C.A.S.E. v1.0 (Classic Analog Studio Emulator)**.

## 1. Contenedor Principal `CASE` (`src/case/PortastudioCase.ts`)

`PortastudioCase` actúa como host único de portaestudios virtuales dentro de la aplicación, garantizando:

- **Alcance exclusivo V1**: únicamente los dos modelos con DSP completo (`full-dsp`) están activos para el usuario:
  - **CATE 144 (1979)** (`teac-144`, modelo inicial directo)
  - **CATSAM 244 (1982)** (`tascam-244`)
- **Aislamiento total por modelo (`CaseMachineWorkspace`)**: cada máquina conserva de forma independiente su `hardwareConfig`, sesión, casete, medio magnético (`SparseTapeMedium`), estado del transporte, niveles auxiliares (`auxReturnGain`, `auxLoopback`, `phonesLevel`), entradas físicas, fuente externa y activos fuente inmutables.
- **Cambio limpio sin contaminación**: al alternar entre **CATE 144** y **CATSAM 244** (`AudioEngine.selectMachine`), el contenedor guarda el workspace saliente y restaura o inicializa el workspace del modelo entrante limpiando buffers, grabaciones activas y telemetría.
- **Extensibilidad sin reconstruir CASE**: `PortastudioCase.registerFutureMachine` y `MachineRegistry` permiten incorporar futuros modelos en orden cronológico sin acoplamientos entre emulaciones.
- **Estándar de audio preservado**: `AudioWorklet` como motor primario (`tascam244Worklet.ts` + `WorkletProcessorCore`), `ScriptProcessorNode` como fallback aislado, DSP en `float32` con bloques dinámicos, cero asignaciones por bloque y grabación/exportación PCM sin compresión a **48 kHz / 24 bits** (con remuestreo windowed-sinc continuo en carga de sesiones heredadas).

---

## 2. Motor Universal y Biblioteca de 51 Procesadores (`src/dsp/effects/`, `src/routing/`)

El motor universal separa por completo los procesadores creativos de estudio respecto a las limitaciones históricas del circuito de cinta. Todos los canales (`CH 1–4`), puntos de inserción multi-slot (`IN` pre-EQ / `POST EQ 1` / `POST EQ 2` y ranuras adicionales), buses paralelos compartidos **FX A / FX B** (`Pre-Fader` con tomas `PRE FX`, `POST FX1` y `POST FX2`), retornos independientes y el bus **Master L/R** permiten insertar, reordenar, hacer bypass individual o de cadena y ajustar parámetros en tiempo real con **51 procesadores catalogados** (`50 procesadores DSP activos + bypass`, más `15` descriptores heredados compatibles, cero stubs y cero asignaciones en `processStereo`):

- **Ecualizadores y Filtros**: `hpf-80hz`, `warm-tilt`, `parametric-bus-eq`, `console-3band-eq`, `svf-filter`, `boss-ft2` (Dynamic Filter), `ehx-qtron`, `maudio-eq`, etc.
- **Dinámica**: `simple-compressor`, `studio-compressor`, `opto-compressor`, `boss-cs3`, `dbx-160x`, `soft-limiter`, `brickwall-limiter`, `noise-gate`, `dynamic-expander`.
- **Saturación, Overdrive, Distorsión y Fuzz**: `tape-saturator` (moldeado asimétrico monótono con DC blocker), `tube-overdrive`, `analog-distortion`, `vintage-fuzz`, `proco-rat`, `boss-sd1`, `boss-ds2`, `boss-hm2`, `zvex-fuzz-factory`, `marshall-shredmaster`, `zvex-woolly-mammoth`.
- **Modulación, Pitch y Síntesis**: `stereo-chorus`, `analog-flanger`, `optical-phaser`, `tremolo-vibrato`, `boss-ch1`, `boss-bf3`, `boss-ph3`, `boss-vb2`, `boss-pn2`, `boss-oc2`, `boss-ps5`, `ring-modulator`, `ehx-pog`.
- **Delays, Reverberaciones y Espacial**: `bbd-delay`, `digital-pingpong-delay`, `reverse-delay`, `spring-reverb`, `studio-plate-reverb`, `reverse-reverb`, `boss-dm2`, `boss-dd3`, `boss-rv3`, `line6-dl4`, `yamaha-spx90`, `lexicon-pcm70`, `stereo-imager`, `haas-spatializer`.

Además, `RoutingEngineOutputConfig` controla con paridad en tiempo real y offline (`OfflineRenderer` / `renderStereoMixdown`):
- `printReturnsToMixdown`: incluye o excluye los retornos FX A/B en Master/Mixdown manteniendo audible el monitoreo `AUX`.
- `printMasterInsertsToMixdown`: imprime o omite la cadena Master L/R en la salida final.
- `printChannelInsertsToRecord`: graba en cinta con inserts de canal impresos o señal limpia mientras los inserts permanecen audibles en monitoreo `REMIX`.

---

## 3. Comparativa Calibrada: CATE 144 vs CATSAM 244

| Subsistema | CATE 144 (1979) | CATSAM 244 (1982) | Certeza |
| :--- | :--- | :--- | :--- |
| Velocidad nominal de cinta | **3¾ ips** (`0,09525 m/s`, C-60 = 15 min) | **3¾ ips** (`0,09525 m/s`, C-60 = 15 min) | `VERIFIED` |
| Pitch / Vari-speed | ±15 % | ±15 % | `VERIFIED` |
| Transporte y retorno | Mecánico de teclas piano (sin Zero Return) | 3 motores + Zero Return (`000`) | `VERIFIED` / `APPROXIMATION` |
| Reducción de ruido (NR) | **Dolby B NR** fijo (`2 enc / 4 dec`) | **DBX Type II** conmutable (`4 enc / 4 dec`) | `VERIFIED` (arquitectura) / `PENDING` (curva banco) |
| Ecualizador de canal | **Baxandall Shelving** fijo (`100 Hz / 10 kHz`, `±10 dB`) | **Paramétrico 2 bandas** (`62–1,5k` / `1k–8k`, `±15 dB`) | `VERIFIED` |
| Preamplificador / Overload | Trim `45 dB`, techo `2,5 V` (`+8 dBV`), sin LED OL | Trim `50 dB`, techo `5,6 V` (`+15 dBV`), LED OL `+22 dB` | `VERIFIED` (techo/trim) / `APPROXIMATION` (armónicos) |
| Modos de grabación | `SYNC` únicamente (máx. 2 pistas; playback 4 pistas) | `SYNC` (máx. 2 pistas) y `4 CH REC` (1–4) | `VERIFIED` |
| AUX y TAPE CUE | AUX mono, monitor Cue mono | AUX estéreo (`LVL + PAN`), Cue estéreo | `VERIFIED` |
| Cintas seleccionables (7) | 4× Type II (`70 µs`) + 3× Type I (`120 µs` en deck `70 µs`) | 4× Type II (`70 µs`) + 3× Type I (`120 µs` en deck `70 µs`) | `APPROXIMATION` / `PENDING` (medición banco) |
| Cabezal / Bias / Diafonía | Diafonía `-65 dB`, histéresis e IM modelados | Diafonía `< -70 dB` (`~ -73 dB`), SOL/MOL `3¾ ips` | `APPROXIMATION` / `PENDING` |

