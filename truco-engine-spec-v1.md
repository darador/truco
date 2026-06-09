# truco-engine-spec-v1: Truco Argentino AI Advisor Technical Specification (Actualizado)

Este documento define la arquitectura, estructuras de datos, algoritmos, flujo y modelos probabilísticos para el motor de recomendación matemática de Truco Argentino 1 vs 1.

---

## 1. Arquitectura del Sistema

El sistema se compone de los siguientes módulos independientes y desacoplados:

```mermaid
graph TD
    UserCommand[Consola / Historial] --> Parser
    Parser --> GameState
    GameState --> Advisor
    Advisor --> OpponentInferenceEngine
    Advisor --> MonteCarloSimulator
    MonteCarloSimulator --> RulesEngine
    MonteCarloSimulator --> ExpectedValueEngine
    OpponentInferenceEngine --> MonteCarloSimulator
    ExpectedValueEngine --> Advisor
```

1. **Parser**: Lee la entrada de consola, valida la sintaxis y traduce los tokens en acciones, cartas y comandos de estado (como actualizar puntaje).
2. **GameState**: Mantiene el estado inmutable de la mano y la partida. Se puede reconstruir deterministicamente desde la secuencia de acciones históricas.
3. **RulesEngine**: Ejecuta la lógica y validación de reglas de Truco Argentino (jerarquías, turnos, quién es mano/pie, cálculo de tantos de envido, resolución de bazas y cantos).
4. **OpponentInferenceEngine**: Calcula y actualiza las distribuciones de probabilidad de las posibles cartas y el perfil de juego del rival (usando inferencia bayesiana).
5. **ProfileLearner**: Módulo preparado para observar patrones históricos del rival y ajustar dinámicamente los parámetros de su perfil (conservador, normal, agresivo).
6. **MonteCarloSimulator**: Simula rollouts completos desde el estado actual usando políticas de juego heurísticas para estimar el valor esperado de las acciones.
7. **ExpectedValueEngine (EV Engine)**: Evalúa el Valor Esperado ($EV$) de cada acción disponible para el jugador basándose en los resultados de la simulación.
8. **Advisor**: Orquesta la llamada a los motores, recopila los $EV$ y retorna la acción recomendada.

---

## 2. Estructuras de Datos

### 2.1 Representación de Cartas
Cada carta se representa mediante un entero único del 0 al 39, o un objeto estructurado:
- **Palo (Suit)**: `ESPADA` (e), `BASTO` (b), `ORO` (o), `COPA` (c).
- **Valor Nominal (Nominal Value)**: `1` al `12` (excluyendo `8` y `9`).
- **Valor de Truco (Truco Weight)**: Jerarquía de poder (de mayor a menor):
  1. Ancho de Espadas (1e) - Peso 14
  2. Ancho de Bastos (1b) - Peso 13
  3. Siete de Espadas (7e) - Peso 12
  4. Siete de Oros (7o) - Peso 11
  5. Treses (3e, 3b, 3o, 3c) - Peso 10
  6. Doses (2e, 2b, 2o, 2c) - Peso 9
  7. Anchos falsos (1o, 1c) - Peso 8
  8. Doce (12e, 12b, 12o, 12c) - Peso 7
  9. Onces (11e, 11b, 11o, 11c) - Peso 6
  10. Dieces (10e, 10b, 10o, 10c) - Peso 5
  11. Sietes falsos (7b, 7c) - Peso 4
  12. Seises (6e, 6b, 6o, 6c) - Peso 3
  13. Cincos (5e, 5b, 5o, 5c) - Peso 2
  14. Cuatros (4e, 4b, 4o, 4c) - Peso 1

- **Valor de Envido (Envido Weight)**:
  - Cartas del 1 al 7: su valor nominal.
  - Cartas del 10 al 12: valor 0.

### 2.2 Estado del Juego (`GameState`)
El estado registra la historia completa de la ronda. Dado que no hay prefijo para las acciones del rival, el sistema infiere el autor de cada carta o canto a partir de la propiedad `turn` (quién tiene el turno de hablar o jugar).

```typescript
interface GameState {
  // Configuración de la Mano
  myHand: Card[];                // Cartas del jugador (1 a 3)
  position: 'mano' | 'pie';      // Posición del jugador en la mano actual
  
  // Acciones y cartas jugadas
  playedCardsPlayer: Card[];     // Cartas que jugó el usuario
  playedCardsOpponent: Card[];   // Cartas que jugó el rival
  
  // Progreso de Bazas
  tricks: {
    winner: 'player' | 'opponent' | 'tie' | null;
    playerCard: Card | null;
    opponentCard: Card | null;
  }[]; // Longitud 3
  
  // Estado del Envido
  envidoState: {
    history: EnvidoAction[];     // Historial de cantos (e, re, fe, q, wq)
    active: boolean;
    resolved: boolean;
    pointsWon: number;
    winner: 'player' | 'opponent' | null;
    playerPoints: number | null;
    opponentPoints: number | null;
  };

  // Estado del Truco
  trucoState: {
    history: TrucoAction[];      // Historial de cantos (t, rt, v4, q, wq)
    currentValue: number;        // Puntos en juego (1, 2, 3 o 4)
    turnOwner: 'player' | 'opponent' | 'any'; // Quién tiene el derecho a revirar
    resolved: boolean;
    winner: 'player' | 'opponent' | null;
  };
  
  // Puntos globales de la partida
  scorePlayer: number;
  scoreOpponent: number;
  
  // Turno actual del motor de reglas
  currentTurn: 'player' | 'opponent';
  
  // Registro completo secuencial
  actionHistory: Action[];
}
```

---

## 3. Modelo de Estados y Transiciones

### 3.1 Flujo del Envido
El Envido solo se puede cantar en la primera baza del juego, antes de que el jugador que canta juegue su primera carta. Las transiciones válidas son:
- `e` -> `re` / `fe` / `q` / `wq`
- `re` -> `fe` / `q` / `wq`
- `fe` -> `q` / `wq`

### 3.2 Flujo del Truco
El Truco puede ser cantado por el jugador que tiene el turno de juego o de respuesta.
- `t` -> `rt` / `q` / `wq`
- `rt` -> `v4` / `q` / `wq`
- `v4` -> `q` / `wq`

---

## 4. Inferencia y Perfiles de Oponente

### 4.1 Inferencia Bayesiana
Actualizamos la probabilidad de cada mano rival $H_i$ tras cada acción $A$:
$$P(H_i | A) = \frac{P(A | H_i) \cdot P(H_i)}{\sum_{j} P(A | H_j) \cdot P(H_j)}$$

### 4.2 Perfiles y Aprendizaje (ProfileLearner)
Mantenemos soporte para tres perfiles de oponente (`conservador`, `normal`, `agresivo`). Se expone una interfaz `ProfileLearner` que en futuras versiones podrá analizar el historial de partidas guardadas para clasificar al rival o ajustar sus probabilidades de farol.

---

## 5. Simulación de Monte Carlo y Política de Rollout

Durante cada iteración de la simulación de Monte Carlo, los agentes simulados (Jugador y Oponente) no juegan de forma aleatoria pura. En su lugar, utilizan una **política heurística probabilística basada en reglas simplificadas de Truco** para simular un comportamiento más realista y racional:

### 5.1 Política de Juego de Cartas
Cuando un agente simulado debe jugar una carta:
1. **Si puede ganar la baza**:
   - Con probabilidad $1 - \epsilon$ (e.g., $90\%$), juega la **carta más baja posible que supere** a la carta jugada por el rival (para conservar cartas altas).
   - Con probabilidad $\epsilon$ (e.g., $10\%$), juega su carta más alta o hace una jugada subóptima.
2. **Si no puede ganar la baza** (o va primero):
   - Si va primero en la baza: Juega su carta de valor intermedio o según la estrategia de la baza (por ejemplo, "matar la primera" si tiene una carta muy alta).
   - Si va segundo y no puede superar la carta del rival: Juega su **carta más baja** para descartarla sin desperdiciar recursos.

### 5.2 Política de Cantos (Envido / Truco) y Respuestas
1. **Envido**:
   - Si tiene $\ge 29$ tantos de envido: Canta o acepta Envido con probabilidad alta ($85\% - 95\%$ según perfil).
   - Si tiene $< 23$ tantos: Rechaza o no canta, salvo un pequeño porcentaje de bluff.
2. **Truco**:
   - Canta/Acepta Truco si la fuerza promedio de sus cartas restantes supera un umbral dinámico (dependiendo de las bazas jugadas y ganadas).
   - Si tiene cartas muy débiles y la probabilidad de ganar la mano es baja, foldea (`wq`) con alta probabilidad ante un Truco/Retruco.

---

## 6. Protocolo de Mensajes e Interfaz

La interfaz es minimalista y lee acciones de forma secuencial sin prefijo para el rival. El sistema deduce de quién es la acción basándose en el estado de turnos actual.

### 6.1 Parser de Entrada (Gramática)
- **Establecer Marcador (opcional)**: `s:<puntos_propios>-<puntos_rival>`
  - Ejemplo: `s:24-20` (Actualiza el marcador a 24 para el jugador y 20 para el rival).
- **Nueva Mano**: `<carta1> <carta2> <carta3> [p]`
  - Ejemplo: `ae 7o 3b` (El jugador es mano y sus cartas son 1e, 7o, 3b)
  - Ejemplo: `ab 7o 3b p` (El jugador es pie)
- **Entradas Secuenciales**: Cada línea ingresada representa una acción en el juego. Dado el estado, el parser sabe si la realiza el jugador o el oponente.
  - Ejemplo de flujo de consola:
    ```
    ae 7o 3b
    e
    q
    3b
    1c
    t
    rt
    q
    7o
    ```

---

## 7. Plan de Trabajo: Fase 1

En la Fase 1, implementaremos los siguientes componentes fundamentales:
1. **Parser**: Procesamiento de líneas de comando, mapeo de alias de cartas (e.g. `ae` a `1e`), comandos de puntaje (`s:24-20`) y validación sintáctica básica.
2. **GameState**: Estructura de datos inmutable que almacena cartas, bazas, cantos de envido/truco, marcador y turnos.
3. **RulesEngine**: Validador de jugadas y turnos legales, cálculo de ganadores de baza y cálculo del puntaje de envido.
