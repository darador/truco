import { Card, Suit, Player } from './types';
import { calculateEnvidoPoints, getTrucoWeight } from './rules';

export interface Hypothesis {
  cards: Card[]; // 3 cards representing starting hand of opponent
  probability: number;
}

export type OpponentProfile = 'conservador' | 'normal' | 'agresivo';

// Map a card to a unique integer ID
export function getCardId(card: Card): number {
  const suits = ['e', 'b', 'o', 'c'];
  return card.value + 13 * suits.indexOf(card.suit);
}

// Check if two cards are identical
export function areCardsEqual(c1: Card, c2: Card): boolean {
  return c1.suit === c2.suit && c1.value === c2.value;
}

// Generate the standard 40-card Truco deck
export function getFullDeck(): Card[] {
  const suits: Suit[] = ['e', 'b', 'o', 'c'];
  const values = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12];
  const deck: Card[] = [];
  for (const suit of suits) {
    for (const value of values) {
      deck.push({ suit, value });
    }
  }
  return deck;
}

// Helper to generate combinations of k elements from a pool
function getCombinations(pool: Card[], k: number): Card[][] {
  const result: Card[][] = [];
  function helper(start: number, combo: Card[]) {
    if (combo.length === k) {
      result.push([...combo]);
      return;
    }
    for (let i = start; i < pool.length; i++) {
      combo.push(pool[i]);
      helper(i + 1, combo);
      combo.pop();
    }
  }
  helper(0, []);
  return result;
}

// Cache for all 9880 possible 3-card combinations from the 40-card deck
let all9880Combinations: Card[][] | null = null;

export function getPrecalculatedCombinations(): Card[][] {
  if (!all9880Combinations) {
    const deck = getFullDeck();
    all9880Combinations = getCombinations(deck, 3).map(combo =>
      [...combo].sort((a, b) => getCardId(a) - getCardId(b))
    );
  }
  return all9880Combinations;
}

// Generate the initial 7770 compatible hands for the opponent using the catalog
export function generateInitialHypotheses(myHand: Card[]): Hypothesis[] {
  const allCombos = getPrecalculatedCombinations();
  
  // Filter combinations that do not overlap with myHand
  const compatible = allCombos.filter(combo =>
    !combo.some(c => myHand.some(mc => areCardsEqual(c, mc)))
  );

  const initialProb = 1 / compatible.length; // 1 / 7770

  return compatible.map(cards => ({
    cards,
    probability: initialProb
  }));
}

// Filter hypotheses to keep only those containing the cards played by the opponent
export function filterHypothesesByVisibleCards(hypotheses: Hypothesis[], playedCardsOpponent: Card[]): Hypothesis[] {
  if (playedCardsOpponent.length === 0) return hypotheses;

  const filtered = hypotheses.map(h => {
    const containsAll = playedCardsOpponent.every(playedCard =>
      h.cards.some(hc => areCardsEqual(hc, playedCard))
    );
    return {
      ...h,
      probability: containsAll ? h.probability : 0
    };
  });

  return renormalize(filtered);
}

// Filter hypotheses to keep only those that have exactly the declared Envido points
export function filterByDeclaredEnvido(hypotheses: Hypothesis[], declaredPoints: number): Hypothesis[] {
  const filtered = hypotheses.map(h => {
    const points = calculateEnvidoPoints(h.cards);
    return {
      ...h,
      probability: points === declaredPoints ? h.probability : 0
    };
  });

  return renormalize(filtered);
}

// Filter hypotheses to keep only those with envido points less than a threshold (when opponent says "buenas")
export function filterByLessThanEnvido(hypotheses: Hypothesis[], threshold: number): Hypothesis[] {
  const filtered = hypotheses.map(h => {
    const points = calculateEnvidoPoints(h.cards);
    return {
      ...h,
      probability: points < threshold ? h.probability : 0
    };
  });

  return renormalize(filtered);
}

// Renormalize probabilities to sum to 1.0.
function renormalize(hypotheses: Hypothesis[]): Hypothesis[] {
  const sum = hypotheses.reduce((acc, h) => acc + h.probability, 0);
  if (sum === 0) {
    const count = hypotheses.length;
    return hypotheses.map(h => ({ ...h, probability: 1 / count }));
  }
  return hypotheses.map(h => ({
    ...h,
    probability: h.probability / sum
  }));
}

// Get the total truco strength of a hand
export function getTrucoStrength(cards: Card[]): number {
  return cards.reduce((sum, c) => sum + getTrucoWeight(c), 0);
}

// Likelihood function P(Action | Hand, Profile)
export function getActionLikelihood(
  cards: Card[],
  actionType: 'envido' | 'truco',
  bid: string,
  profile: OpponentProfile
): number {
  const envidoPoints = calculateEnvidoPoints(cards);
  const trucoStrength = getTrucoStrength(cards);

  if (actionType === 'envido') {
    const isChallenger = ['e', 're', 'fe'].includes(bid);
    const isQuiero = bid === 'q';
    const isNoQuiero = bid === 'wq';

    if (isChallenger) {
      if (profile === 'conservador') {
        if (envidoPoints >= 29) return 0.90;
        if (envidoPoints >= 26) return 0.40;
        return 0.02;
      } else if (profile === 'normal') {
        if (envidoPoints >= 27) return 0.85;
        if (envidoPoints >= 24) return 0.45;
        return 0.08;
      } else {
        if (envidoPoints >= 25) return 0.80;
        if (envidoPoints >= 20) return 0.50;
        return 0.20;
      }
    }

    if (isQuiero) {
      if (profile === 'conservador') {
        if (envidoPoints >= 28) return 0.95;
        if (envidoPoints >= 25) return 0.50;
        return 0.01;
      } else if (profile === 'normal') {
        if (envidoPoints >= 26) return 0.90;
        if (envidoPoints >= 22) return 0.60;
        return 0.05;
      } else {
        if (envidoPoints >= 24) return 0.85;
        if (envidoPoints >= 20) return 0.65;
        return 0.15;
      }
    }

    if (isNoQuiero) {
      const qLikelihood = getActionLikelihood(cards, 'envido', 'q', profile);
      return 1 - qLikelihood;
    }
  }

  if (actionType === 'truco') {
    const isChallenger = ['t', 'rt', 'v4'].includes(bid);
    const isQuiero = bid === 'q';
    const isNoQuiero = bid === 'wq';

    if (isChallenger) {
      if (profile === 'conservador') {
        if (trucoStrength >= 28) return 0.90;
        if (trucoStrength >= 22) return 0.35;
        return 0.02;
      } else if (profile === 'normal') {
        if (trucoStrength >= 25) return 0.85;
        if (trucoStrength >= 20) return 0.40;
        return 0.10;
      } else {
        if (trucoStrength >= 22) return 0.80;
        if (trucoStrength >= 17) return 0.50;
        return 0.25;
      }
    }

    if (isQuiero) {
      if (profile === 'conservador') {
        if (trucoStrength >= 23) return 0.90;
        if (trucoStrength >= 17) return 0.40;
        return 0.05;
      } else if (profile === 'normal') {
        if (trucoStrength >= 20) return 0.85;
        if (trucoStrength >= 15) return 0.45;
        return 0.15;
      } else {
        if (trucoStrength >= 17) return 0.80;
        if (trucoStrength >= 12) return 0.50;
        return 0.25;
      }
    }

    if (isNoQuiero) {
      const qLikelihood = getActionLikelihood(cards, 'truco', 'q', profile);
      return 1 - qLikelihood;
    }
  }

  return 0.5;
}

// Apply Bayesian update based on an action
export function applyBayesianUpdate(
  hypotheses: Hypothesis[],
  actionType: 'envido' | 'truco',
  bid: string,
  profile: OpponentProfile
): Hypothesis[] {
  const updated = hypotheses.map(h => {
    if (h.probability === 0) return h;
    const likelihood = getActionLikelihood(h.cards, actionType, bid, profile);
    return {
      ...h,
      probability: h.probability * likelihood
    };
  });

  return renormalize(updated);
}

// Expose aggregated probability distributions for debugging
export interface AggregatedDistribution {
  envidoRanges: { [range: string]: number };
  trucoRanges: { [range: string]: number };
}

export function getAggregatedDistribution(hypotheses: Hypothesis[]): AggregatedDistribution {
  const envidoRanges = {
    '0-10': 0,
    '11-20': 0,
    '21-25': 0,
    '26-30': 0,
    '31-33': 0
  };

  const trucoRanges = {
    '3-10': 0,
    '11-20': 0,
    '21-27': 0,
    '28-39': 0
  };

  for (const h of hypotheses) {
    if (h.probability === 0) continue;
    
    // Envido
    const ep = calculateEnvidoPoints(h.cards);
    if (ep <= 10) envidoRanges['0-10'] += h.probability;
    else if (ep <= 20) envidoRanges['11-20'] += h.probability;
    else if (ep <= 25) envidoRanges['21-25'] += h.probability;
    else if (ep <= 30) envidoRanges['26-30'] += h.probability;
    else envidoRanges['31-33'] += h.probability;

    // Truco
    const ts = getTrucoStrength(h.cards);
    if (ts <= 10) trucoRanges['3-10'] += h.probability;
    else if (ts <= 20) trucoRanges['11-20'] += h.probability;
    else if (ts <= 27) trucoRanges['21-27'] += h.probability;
    else trucoRanges['28-39'] += h.probability;
  }

  return { envidoRanges, trucoRanges };
}

// Debug output generator
export function printInferenceDebug(hypotheses: Hypothesis[]): string {
  const active = hypotheses.filter(h => h.probability > 0.000001); // threshold to handle floating precision
  const discardedCount = hypotheses.length - active.length;
  const dist = getAggregatedDistribution(hypotheses);
  
  let output = `--- MODO DEBUG INFERENCIA ---\n`;
  output += `Hipótesis activas: ${active.length}\n`;
  output += `Hipótesis descartadas: ${discardedCount}\n`;
  
  output += `Distribución de Tantos de Envido:\n`;
  for (const [range, prob] of Object.entries(dist.envidoRanges)) {
    output += `  - ${range}: ${(prob * 100).toFixed(2)}%\n`;
  }
  
  output += `Distribución de Fuerza de Truco:\n`;
  for (const [range, prob] of Object.entries(dist.trucoRanges)) {
    output += `  - ${range}: ${(prob * 100).toFixed(2)}%\n`;
  }
  return output;
}

// Placeholder for Future ProfileLearner Module
export interface ProfileLearner {
  learnProfile(history: any[]): OpponentProfile;
}
