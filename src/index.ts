import * as readline from 'readline';
import { getRecommendation } from './advisor';
import { rebuildState } from './state';
import { parseLine, cardToString } from './parser';
import { OpponentProfile } from './inference';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

let history: string[] = [];
let profile: OpponentProfile = 'normal';
let debugMode = false;
const NUM_SIMULATIONS = 1000;

console.log("=============================================");
console.log("       TRUCO ARGENTINO AI ADVISOR CLI        ");
console.log("=============================================");
console.log("Comandos especiales:");
console.log("  reset / clear   - Reiniciar el historial de la partida");
console.log("  debug           - Activar/desactivar modo debug");
console.log("  conservador     - Cambiar perfil de oponente a conservador");
console.log("  normal          - Cambiar perfil de oponente a normal");
console.log("  agresivo        - Cambiar perfil de oponente a agresivo");
console.log("  exit / quit     - Salir");
console.log("---------------------------------------------");
console.log("Ejemplo de inicio de mano: ae 7o 3b (si eres mano) o ae 7o 3b p (si eres pie)");
console.log("=============================================\n");

function promptUser() {
  const profileIndicator = `[Perfil: ${profile}]${debugMode ? ' [DEBUG ON]' : ''}`;
  rl.question(`${profileIndicator} > `, (input) => {
    const clean = input.trim().toLowerCase();
    
    if (clean === 'exit' || clean === 'quit') {
      rl.close();
      return;
    }

    if (clean === 'reset' || clean === 'clear') {
      history = [];
      console.log("Historial reiniciado.");
      promptUser();
      return;
    }

    if (clean === 'debug') {
      debugMode = !debugMode;
      console.log(`Modo debug: ${debugMode ? 'ACTIVADO' : 'DESACTIVADO'}`);
      promptUser();
      return;
    }

    if (clean === 'conservador' || clean === 'normal' || clean === 'agresivo') {
      profile = clean as OpponentProfile;
      console.log(`Perfil del oponente configurado a: ${profile}`);
      promptUser();
      return;
    }

    if (!clean || clean.startsWith('#')) {
      promptUser();
      return;
    }

    // Validate syntax before pushing to history
    const parsed = parseLine(clean);
    if (parsed.type === 'invalid') {
      console.log(`Error: Entrada inválida (${parsed.reason})`);
      promptUser();
      return;
    }

    // Add to history
    history.push(clean);

    try {
      let state = rebuildState(history);

      while (true) {
        if (state.handEnded) {
          console.log(`\nFin de la mano. Ganador: ${state.handWinner === 'player' ? 'Nosotros' : 'Rival'} (+${state.handPointsWon} pts)`);
          console.log(`Marcador Global: Nosotros ${state.scorePlayer} - Rival ${state.scoreOpponent}\n`);
          break;
        }

        if (state.currentTurn === 'opponent') {
          console.log("< esperando rival");
          break;
        }

        // Pause autoplay if Envido was accepted (q) but opponent points are not declared yet
        const envidoHistory = state.envidoState.history.map(h => h.action);
        const envidoAccepted = envidoHistory.includes('q');
        if (envidoAccepted && state.envidoState.opponentPoints === null) {
          console.log("< esperando tantos del rival (escribe sus tantos, ej: 31, o escribe 'b' o 'buenas')");
          break;
        }

        // It's player's turn to play/speak: generate recommendation
        const rec = getRecommendation(history, profile, NUM_SIMULATIONS, debugMode);
        
        let recActionStr = '';
        if (rec.bestAction.type === 'play' && rec.bestAction.card) {
          recActionStr = cardToString(rec.bestAction.card);
        } else if (rec.bestAction.bid) {
          recActionStr = rec.bestAction.bid;
        }

        if (debugMode) {
          console.log(`\n${rec.debugText}`);
        }
        
        console.log("\n********************** TU TURNO EN LA MESA **********************");
        console.log(` RECOMENDACIÓN: ${recActionStr.toUpperCase()} [Confianza: ${rec.confidence}%] (EV: ${rec.ev.toFixed(2)})`);
        console.log("*****************************************************************\n");
        
        // Auto-play the recommendation
        console.log(`[Autoplay]: Juegas ${recActionStr}`);
        history.push(recActionStr);
        state = rebuildState(history);
      }
    } catch (err: any) {
      console.log(`Error de ejecución del motor: ${err.message}`);
      // Remove last command on failure to keep history clean
      history.pop();
    }

    promptUser();
  });
}

promptUser();
