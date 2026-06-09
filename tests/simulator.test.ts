import { rebuildState } from '../src/state';
import { generateInitialHypotheses } from '../src/inference';
import { getRecommendation } from '../src/advisor';
import { simulateActionEV } from '../src/simulator';
import { Card } from '../src/types';
import { performance } from 'perf_hooks';

describe('MonteCarloSimulator and ExpectedValueEngine', () => {
  test('should run 1000 simulations fast (under 100ms)', () => {
    const history = [
      'ae 7o 3b', // mano
      '3b',      // player played 3b
      '1c'       // opponent played 1c
    ];

    const state = rebuildState(history);
    const hypotheses = generateInitialHypotheses(state.myHand);

    const start = performance.now();
    const result = simulateActionEV(
      state, 
      { player: 'player', type: 'play', card: { suit: 'o', value: 7 } }, 
      hypotheses, 
      'normal', 
      1000
    );
    const end = performance.now();
    const elapsed = end - start;

    console.log(`Time for 1000 simulations: ${elapsed.toFixed(2)} ms`);
    expect(elapsed).toBeLessThan(100);
    expect(result.winRate).toBeGreaterThanOrEqual(0);
    expect(result.winRate).toBeLessThanOrEqual(1);
  });

  test('should recommend folding (wq) with three 4s (worst hand) against Truco challenge', () => {
    const history = [
      '4e 4b 4o p', // player hand (pie)
      'e', 'wq',    // envido resolved
      't'          // opponent (mano) cants Truco
    ];

    const rec = getRecommendation(history, 'normal', 1000, true);

    console.log("=== WEAK HAND REPORT ===");
    console.log(rec.debugText);

    // Best action must be No Quiero (wq) since accepting Truco with three 4s is a guaranteed loss
    expect(rec.bestAction.bid).toBe('wq');
    expect(rec.bestAction.type).toBe('truco');
  });

  test('should recommend wanting (q) or revirando with Ancho de Espada, Ancho de Basto, and 7 de Espada (best cards)', () => {
    const history = [
      'ae ab 7e p', // best possible hand (pie)
      'e', 'wq',    // envido resolved
      't'          // opponent (mano) cants Truco
    ];

    const rec = getRecommendation(history, 'normal', 1000, true);

    console.log("=== STRONG HAND REPORT ===");
    console.log(rec.debugText);

    // Best action should NOT be folding (wq). It should be accepting (q) or counter-challenging (rt).
    expect(rec.bestAction.bid).not.toBe('wq');
  });

  test('should compute a highly negative EV for Falta Envido (fe) when player has only 5 points', () => {
    const history = [
      '10c 12e 5b' // 5 points of envido, player is mano
    ];

    const rec = getRecommendation(history, 'normal', 1000, true);
    
    // Find Falta Envido EV
    const feResult = rec.allActions.find(a => a.action.type === 'envido' && a.action.bid === 'fe');
    expect(feResult).toBeDefined();
    console.log(`EV of Falta Envido with 5 points: ${feResult!.ev}`);
    
    // EV of Falta Envido with 5 points should be negative, because opponent will want it when they have 24+ points
    // and easily win the game.
    expect(feResult!.ev).toBeLessThan(0);
  });

  test('should not allow Envido shouts if Truco has already been accepted', () => {
    const history = [
      '5e 3o 1e p',
      '10o', // opponent plays card
      't',   // player cants Truco (which is recommended/done)
      'q'    // opponent accepts Truco
    ];

    const rec = getRecommendation(history, 'normal', 1000, true);
    
    // Check that no envido action is in allActions
    const hasEnvido = rec.allActions.some(a => a.action.type === 'envido');
    expect(hasEnvido).toBe(false);
  });
});
