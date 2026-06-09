import { 
  generateInitialHypotheses, 
  filterHypothesesByVisibleCards, 
  filterByDeclaredEnvido, 
  filterByLessThanEnvido,
  applyBayesianUpdate, 
  getAggregatedDistribution,
  getTrucoStrength,
  getPrecalculatedCombinations,
  printInferenceDebug
} from '../src/inference';
import { Card } from '../src/types';
import { calculateEnvidoPoints } from '../src/rules';

describe('OpponentInferenceEngine Module', () => {
  const myHand: Card[] = [
    { suit: 'e', value: 1 }, // ae
    { suit: 'o', value: 7 }, // 7o
    { suit: 'b', value: 3 }  // 3b
  ];

  test('should precalculate catalog of exactly 9880 combinations', () => {
    const combos = getPrecalculatedCombinations();
    expect(combos.length).toBe(9880);
  });

  test('should generate exactly 7770 initial compatible hypotheses', () => {
    const hypotheses = generateInitialHypotheses(myHand);
    expect(hypotheses.length).toBe(7770);
    
    // Check that sum of initial probabilities is approximately 1.0
    const sum = hypotheses.reduce((acc, h) => acc + h.probability, 0);
    expect(sum).toBeCloseTo(1.0, 5);

    // Make sure none of the generated hands contain my cards
    for (const h of hypotheses) {
      const containsMyCard = h.cards.some(hc => 
        myHand.some(mc => mc.suit === hc.suit && mc.value === hc.value)
      );
      expect(containsMyCard).toBe(false);
    }
  });

  test('should reduce hypotheses when opponent plays visible cards', () => {
    const hypotheses = generateInitialHypotheses(myHand);
    
    // Opponent plays '1b' (ab)
    const playedOpponent: Card[] = [{ suit: 'b', value: 1 }];
    const filtered = filterHypothesesByVisibleCards(hypotheses, playedOpponent);

    // Count non-zero hypotheses
    const nonZero = filtered.filter(h => h.probability > 0);
    
    // We expect the number of combinations to be:
    // Out of 36 cards remaining (37 - 1played), we choose 2.
    // 36 * 35 / 2 = 630 combinations.
    expect(nonZero.length).toBe(630);

    const sum = filtered.reduce((acc, h) => acc + h.probability, 0);
    expect(sum).toBeCloseTo(1.0, 5);

    // Make sure all active hypotheses actually contain the played card '1b'
    for (const h of nonZero) {
      expect(h.cards.some(c => c.suit === 'b' && c.value === 1)).toBe(true);
    }
  });

  test('should filter hypotheses by declared envido points', () => {
    const hypotheses = generateInitialHypotheses(myHand);

    // Opponent declares 33 of envido (highest possible envido point)
    const filtered = filterByDeclaredEnvido(hypotheses, 33);
    const nonZero = filtered.filter(h => h.probability > 0);

    expect(nonZero.length).toBeGreaterThan(0);
    expect(nonZero.length).toBeLessThan(7770);

    const sum = filtered.reduce((acc, h) => acc + h.probability, 0);
    expect(sum).toBeCloseTo(1.0, 5);

    // Every active hypothesis must compute to exactly 33 envido points
    for (const h of nonZero) {
      expect(calculateEnvidoPoints(h.cards)).toBe(33);
    }
  });

  test('should filter hypotheses by envido points less than threshold (buenas)', () => {
    const hypotheses = generateInitialHypotheses(myHand);

    // Opponent declares "buenas" when we have 28 points
    const filtered = filterByLessThanEnvido(hypotheses, 28);
    const nonZero = filtered.filter(h => h.probability > 0);

    expect(nonZero.length).toBeGreaterThan(0);
    expect(nonZero.length).toBeLessThan(7770);

    const sum = filtered.reduce((acc, h) => acc + h.probability, 0);
    expect(sum).toBeCloseTo(1.0, 5);

    // Every active hypothesis must compute to strictly less than 28 envido points
    for (const h of nonZero) {
      expect(calculateEnvidoPoints(h.cards)).toBeLessThan(28);
    }
  });

  test('should reweight probabilities correctly for Envido based on profile', () => {
    const hypotheses = generateInitialHypotheses(myHand);

    // Opponent cants 'envido' (e)
    const updatedConservador = applyBayesianUpdate(hypotheses, 'envido', 'e', 'conservador');
    const updatedAgresivo = applyBayesianUpdate(hypotheses, 'envido', 'e', 'agresivo');

    const distConservador = getAggregatedDistribution(updatedConservador);
    const distAgresivo = getAggregatedDistribution(updatedAgresivo);

    // For a conservative player who cants envido, the probability of them having high envido points (26-33) 
    // should be significantly higher than for an aggressive player who bluffs more often.
    const highPointsConservador = distConservador.envidoRanges['26-30'] + distConservador.envidoRanges['31-33'];
    const highPointsAgresivo = distAgresivo.envidoRanges['26-30'] + distAgresivo.envidoRanges['31-33'];

    expect(highPointsConservador).toBeGreaterThan(highPointsAgresivo);
  });

  test('should reweight probabilities correctly for Truco based on profile', () => {
    const hypotheses = generateInitialHypotheses(myHand);

    // Opponent cants 'truco' (t)
    const updatedConservador = applyBayesianUpdate(hypotheses, 'truco', 't', 'conservador');
    const updatedAgresivo = applyBayesianUpdate(hypotheses, 'truco', 't', 'agresivo');

    const distConservador = getAggregatedDistribution(updatedConservador);
    const distAgresivo = getAggregatedDistribution(updatedAgresivo);

    // For a conservative player who cants truco, the probability of them having strong cards (28-39 strength)
    // should be higher than for an aggressive player.
    const strongConservador = distConservador.trucoRanges['28-39'];
    const strongAgresivo = distAgresivo.trucoRanges['28-39'];

    expect(strongConservador).toBeGreaterThan(strongAgresivo);
  });

  test('should print inference debug report in correct format', () => {
    const hypotheses = generateInitialHypotheses(myHand);
    const report = printInferenceDebug(hypotheses);

    expect(report).toContain('--- MODO DEBUG INFERENCIA ---');
    expect(report).toContain('Hipótesis activas: 7770');
    expect(report).toContain('Hipótesis descartadas: 0');
    expect(report).toContain('Distribución de Tantos de Envido:');
    expect(report).toContain('Distribución de Fuerza de Truco:');
  });
});
